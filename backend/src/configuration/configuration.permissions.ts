import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';

/** Permission de la section Configuration : réservée au rôle Administrateur. */
export const CONFIG_MANAGE = 'config.manage';
export const ADMIN_ROLE_CODE = 'ADMIN';

const NOT_ADMIN =
  'Seul un administrateur peut attribuer ou retirer l’accès à la configuration.';

/** Les rôles qui donnent accès à la configuration. */
async function configRoleIds(prisma: PrismaService): Promise<string[]> {
  const links = await prisma.rolePermission.findMany({
    where: { permission: { is: { code: CONFIG_MANAGE } } },
    select: { roleId: true },
  });
  return links.map((link) => link.roleId);
}

export async function userHasConfigAccess(
  prisma: PrismaService,
  userId: string,
): Promise<boolean> {
  const roleIds = await configRoleIds(prisma);
  if (roleIds.length === 0) return false;
  return (
    (await prisma.userRole.count({
      where: { userId, roleId: { in: roleIds } },
    })) > 0
  );
}

/**
 * Un compte sans accès à la configuration (ex. un responsable RH qui a role.manage)
 * ne peut ni se donner cet accès, ni l'enlever à un administrateur.
 */
export async function assertMayChangeConfigAccess(
  prisma: PrismaService,
  actorId: string,
  change: {
    /** Permissions demandées pour un rôle. */
    permissionIds?: string[];
    /** Rôle modifié (ses permissions actuelles comptent aussi). */
    roleId?: string;
    /** Rôles attribués à un utilisateur. */
    assignedRoleIds?: string[];
    /** Utilisateur dont les rôles changent. */
    targetUserId?: string;
  },
): Promise<void> {
  const configRoles = await configRoleIds(prisma);
  let touchesConfig =
    (change.roleId !== undefined && configRoles.includes(change.roleId)) ||
    (change.assignedRoleIds ?? []).some((id) => configRoles.includes(id));

  if (!touchesConfig && change.permissionIds?.length) {
    touchesConfig =
      (await prisma.permission.count({
        where: { id: { in: change.permissionIds }, code: CONFIG_MANAGE },
      })) > 0;
  }
  if (!touchesConfig && change.targetUserId) {
    touchesConfig = await userHasConfigAccess(prisma, change.targetUserId);
  }
  if (touchesConfig && !(await userHasConfigAccess(prisma, actorId))) {
    throw new ForbiddenException(NOT_ADMIN);
  }
}
