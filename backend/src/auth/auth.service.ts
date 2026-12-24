import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';
import { createHash, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { DEFAULT_EMPLOYEE_PASSWORD } from '../common/default-password';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './auth.types';
import {
  loadLeadershipRoles,
  toAuthenticatedUser,
  userAccessInclude,
} from './user-access';

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  /** Connexion par nom d'utilisateur ou par adresse e-mail. */
  async login(identifier: string, password: string): Promise<AuthTokenPair> {
    const normalized = identifier.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: normalized.includes('@')
        ? { email: normalized }
        : { username: normalized },
      include: userAccessInclude,
    });

    if (
      !user ||
      user.status !== 'ACTIVE' ||
      !(await argon2.verify(user.passwordHash, password))
    ) {
      throw new UnauthorizedException('Invalid username, email or password');
    }

    const pair = this.createTokenPair(user.id);
    await this.storeRefreshToken(user.id, pair.refreshToken, pair.expiresAt);

    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      user: toAuthenticatedUser(
        user,
        await loadLeadershipRoles(this.prisma, user),
      ),
    };
  }

  async refresh(refreshToken: string): Promise<AuthTokenPair> {
    let payload: JwtPayload;
    try {
      const verified = jwt.verify(
        refreshToken,
        this.getRequiredEnv('JWT_REFRESH_SECRET'),
        { algorithms: ['HS256'] },
      );
      if (typeof verified === 'string') {
        throw new UnauthorizedException('Invalid refresh token');
      }
      payload = verified;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      if (error instanceof Error) {
        throw new UnauthorizedException('Invalid or expired refresh token');
      }
      throw error;
    }

    if (typeof payload.sub !== 'string' || typeof payload.jti !== 'string') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const tokenHash = this.hashToken(refreshToken);
    const storedToken = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: { include: userAccessInclude } },
    });
    const now = new Date();

    if (
      !storedToken ||
      storedToken.userId !== payload.sub ||
      storedToken.revokedAt ||
      storedToken.expiresAt <= now ||
      storedToken.user.status !== 'ACTIVE'
    ) {
      throw new UnauthorizedException('Refresh token is no longer valid');
    }

    const pair = this.createTokenPair(storedToken.userId);

    await this.prisma.$transaction(async (transaction) => {
      const revoked = await transaction.refreshToken.updateMany({
        where: {
          id: storedToken.id,
          OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
          expiresAt: { gt: now },
        },
        data: { revokedAt: now },
      });

      if (revoked.count !== 1) {
        throw new UnauthorizedException('Refresh token has already been used');
      }

      await transaction.refreshToken.create({
        data: {
          tokenHash: this.hashToken(pair.refreshToken),
          userId: storedToken.userId,
          expiresAt: pair.expiresAt,
        },
      });
    });

    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      user: toAuthenticatedUser(
        storedToken.user,
        await loadLeadershipRoles(this.prisma, storedToken.user),
      ),
    };
  }

  /**
   * Change le mot de passe de l'utilisateur connecté (obligatoire à la première connexion).
   * Les anciennes sessions sont fermées et une nouvelle session est ouverte.
   */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<AuthTokenPair> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: userAccessInclude,
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User is inactive or does not exist');
    }
    if (!(await argon2.verify(user.passwordHash, currentPassword))) {
      throw new BadRequestException('Le mot de passe actuel est incorrect');
    }
    if (newPassword === currentPassword) {
      throw new BadRequestException(
        'Le nouveau mot de passe doit être différent de l’actuel',
      );
    }
    if (newPassword === DEFAULT_EMPLOYEE_PASSWORD) {
      throw new BadRequestException(
        'Choisissez un mot de passe différent du mot de passe initial',
      );
    }

    const passwordHash = await argon2.hash(newPassword);
    const pair = this.createTokenPair(userId);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { passwordHash, mustChangePassword: false },
      });
      await transaction.refreshToken.updateMany({
        where: {
          userId,
          OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
        },
        data: { revokedAt: new Date() },
      });
      await transaction.refreshToken.create({
        data: {
          tokenHash: this.hashToken(pair.refreshToken),
          userId,
          expiresAt: pair.expiresAt,
        },
      });
    });

    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      user: toAuthenticatedUser(
        { ...user, mustChangePassword: false },
        await loadLeadershipRoles(this.prisma, user),
      ),
    };
  }

  async logout(refreshToken?: string): Promise<void> {
    if (!refreshToken) {
      return;
    }

    await this.prisma.refreshToken.updateMany({
      where: {
        tokenHash: this.hashToken(refreshToken),
        OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
      },
      data: { revokedAt: new Date() },
    });
  }

  private createTokenPair(userId: string): {
    accessToken: string;
    refreshToken: string;
    expiresAt: Date;
  } {
    const accessTtl = this.getPositiveInteger('JWT_ACCESS_TTL_SECONDS');
    const refreshTtlDays = this.getPositiveInteger('JWT_REFRESH_TTL_DAYS');
    const refreshTtlSeconds = refreshTtlDays * 24 * 60 * 60;
    const jti = randomUUID();
    const accessToken = jwt.sign(
      { sub: userId },
      this.getRequiredEnv('JWT_ACCESS_SECRET'),
      { expiresIn: accessTtl, algorithm: 'HS256' },
    );
    const refreshToken = jwt.sign(
      { sub: userId, jti },
      this.getRequiredEnv('JWT_REFRESH_SECRET'),
      { expiresIn: refreshTtlSeconds, algorithm: 'HS256' },
    );

    return {
      accessToken,
      refreshToken,
      expiresAt: new Date(Date.now() + refreshTtlSeconds * 1000),
    };
  }

  private async storeRefreshToken(
    userId: string,
    refreshToken: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: this.hashToken(refreshToken),
        userId,
        expiresAt,
      },
    });
  }

  private getPositiveInteger(name: string): number {
    const value = Number(this.getRequiredEnv(name));
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer`);
    }
    return value;
  }

  private getRequiredEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} must be configured`);
    }
    return value;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
