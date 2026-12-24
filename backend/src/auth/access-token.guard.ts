import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './auth.types';
import { ALLOW_PASSWORD_CHANGE_PENDING } from './allow-password-change.decorator';
import {
  loadLeadershipRoles,
  toAuthenticatedUser,
  userAccessInclude,
} from './user-access';

type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : undefined;

    if (!token) {
      throw new UnauthorizedException('Access token required');
    }

    let payload: JwtPayload;
    try {
      const verified = jwt.verify(
        token,
        this.getRequiredEnv('JWT_ACCESS_SECRET'),
        { algorithms: ['HS256'] },
      );
      if (typeof verified === 'string') {
        throw new UnauthorizedException('Invalid access token');
      }
      payload = verified;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      if (error instanceof Error) {
        throw new UnauthorizedException('Invalid or expired access token');
      }
      throw error;
    }

    if (typeof payload.sub !== 'string') {
      throw new UnauthorizedException('Invalid access token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: userAccessInclude,
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User is inactive or does not exist');
    }

    request.user = toAuthenticatedUser(
      user,
      await loadLeadershipRoles(this.prisma, user),
    );

    // Mot de passe initial : seul le changement de mot de passe est autorisé.
    if (user.mustChangePassword) {
      const allowed = this.reflector.getAllAndOverride<boolean>(
        ALLOW_PASSWORD_CHANGE_PENDING,
        [context.getHandler(), context.getClass()],
      );
      if (!allowed) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'PASSWORD_CHANGE_REQUIRED',
          message: 'Vous devez changer votre mot de passe avant de continuer.',
        });
      }
    }

    return true;
  }

  private getRequiredEnv(name: string): string {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} must be configured`);
    }
    return value;
  }
}
