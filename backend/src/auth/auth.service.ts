import { Injectable, UnauthorizedException } from '@nestjs/common';
import jwt from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';
import { createHash, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './auth.types';

const userAccessInclude = {
  roles: {
    include: {
      role: {
        include: {
          permissions: { include: { permission: true } },
        },
      },
    },
  },
} as const;

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  user: AuthenticatedUser;
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async login(email: string, password: string): Promise<AuthTokenPair> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: userAccessInclude,
    });

    if (
      !user ||
      user.status !== 'ACTIVE' ||
      !(await argon2.verify(user.passwordHash, password))
    ) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const pair = this.createTokenPair(user.id);
    await this.storeRefreshToken(user.id, pair.refreshToken, pair.expiresAt);

    return {
      accessToken: pair.accessToken,
      refreshToken: pair.refreshToken,
      user: this.toAuthenticatedUser(user),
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
      user: this.toAuthenticatedUser(storedToken.user),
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

  private toAuthenticatedUser(user: {
    id: string;
    email: string;
    roles: {
      role: {
        code: string;
        permissions: { permission: { code: string } }[];
      };
    }[];
  }): AuthenticatedUser {
    const permissions = new Set<string>();
    const roles = user.roles.map(({ role }) => {
      role.permissions.forEach(({ permission }) =>
        permissions.add(permission.code),
      );
      return role.code;
    });

    return {
      id: user.id,
      email: user.email,
      roles,
      permissions: [...permissions],
    };
  }
}
