import { SetMetadata } from '@nestjs/common';

export const REQUIRED_PERMISSIONS = 'required_permissions';
export const ANY_PERMISSIONS = 'any_permissions';

/** L'utilisateur doit avoir toutes ces permissions. */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** L'utilisateur doit avoir au moins une de ces permissions. */
export const RequireAnyPermission = (...permissions: string[]) =>
  SetMetadata(ANY_PERMISSIONS, permissions);
