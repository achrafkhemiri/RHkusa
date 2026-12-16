import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from './auth.types';

/** Données nécessaires pour calculer les droits d'un utilisateur : les permissions de ses rôles. */
export const userAccessInclude = {
  roles: {
    include: {
      role: {
        include: {
          permissions: { include: { permission: true } },
        },
      },
    },
  },
} satisfies Prisma.UserInclude;

export type UserWithAccess = Prisma.UserGetPayload<{
  include: typeof userAccessInclude;
}>;

/**
 * Le « poste » d'un employé est son rôle (créé dans Rôles et permissions) :
 * ses droits sont donc ceux de ce rôle.
 */
export function toAuthenticatedUser(
  user: Pick<UserWithAccess, 'id' | 'email' | 'roles' | 'mustChangePassword'>,
): AuthenticatedUser {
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
    roleNames: user.roles.map(({ role }) => role.name),
    permissions: [...permissions],
    mustChangePassword: user.mustChangePassword,
  };
}
