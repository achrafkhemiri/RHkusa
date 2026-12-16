import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedUser } from './auth.types';
import {
  ANY_PERMISSIONS,
  REQUIRED_PERMISSIONS,
} from './require-permissions.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(
      REQUIRED_PERMISSIONS,
      targets,
    );
    const anyPermissions = this.reflector.getAllAndOverride<string[]>(
      ANY_PERMISSIONS,
      targets,
    );

    if (!requiredPermissions?.length && !anyPermissions?.length) {
      return true;
    }

    const user = context
      .switchToHttp()
      .getRequest<{ user: AuthenticatedUser }>().user;

    const hasAll = (requiredPermissions ?? []).every((permission) =>
      user.permissions.includes(permission),
    );
    const hasOne =
      !anyPermissions?.length ||
      anyPermissions.some((permission) =>
        user.permissions.includes(permission),
      );
    return hasAll && hasOne;
  }
}
