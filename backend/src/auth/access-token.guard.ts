import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import jwt from 'jsonwebtoken';
import type { JwtPayload } from 'jsonwebtoken';
import { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from './auth.types';

type AuthenticatedRequest = Request & { user?: AuthenticatedUser };

@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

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
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException('User is inactive or does not exist');
    }

    const permissions = new Set<string>();
    const roles = user.roles.map(({ role }) => {
      role.permissions.forEach(({ permission }) =>
        permissions.add(permission.code),
      );
      return role.code;
    });

    request.user = {
      id: user.id,
      email: user.email,
      roles,
      permissions: [...permissions],
    };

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
