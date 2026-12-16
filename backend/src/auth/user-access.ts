import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from './auth.types';

/**
 * Données nécessaires pour calculer les droits d'un utilisateur :
 * les permissions de ses rôles + celles du poste de sa fiche employé (si elle est active).
 */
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
  employee: {
    select: {
      status: true,
      position: {
        select: {
          id: true,
          title: true,
          permissions: { select: { permission: { select: { code: true } } } },
        },
      },
    },
  },
} satisfies Prisma.UserInclude;

export type UserWithAccess = Prisma.UserGetPayload<{
  include: typeof userAccessInclude;
}>;

export function toAuthenticatedUser(
  user: Pick<UserWithAccess, 'id' | 'email' | 'roles' | 'employee'>,
): AuthenticatedUser {
  const permissions = new Set<string>();
  const roles = user.roles.map(({ role }) => {
    role.permissions.forEach(({ permission }) =>
      permissions.add(permission.code),
    );
    return role.code;
  });

  // Un employé inactif ne garde que les droits de son rôle.
  const position =
    user.employee?.status === 'ACTIVE'
      ? (user.employee.position ?? null)
      : null;
  position?.permissions.forEach(({ permission }) =>
    permissions.add(permission.code),
  );

  return {
    id: user.id,
    email: user.email,
    roles,
    permissions: [...permissions],
    position: position ? { id: position.id, title: position.title } : null,
  };
}
