import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from './auth.types';

/** Données nécessaires pour calculer les droits d'un utilisateur : les permissions de ses rôles. */
export const userAccessInclude = {
  employee: { select: { status: true } },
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
 * Libre-service de tout employé actif, quel que soit son rôle :
 * consulter ses congés et soldes, demander un congé ou une attestation, suivre ses projets et ses tâches, recevoir ses notifications.
 * La demande suit ensuite le circuit de validation (Configuration › Workflows : RH / admin…).
 */
export const EMPLOYEE_SELF_SERVICE_PERMISSIONS = [
  'leave.read',
  'leave.request',
  'certificate.request',
  'project.self',
  'notification.read',
] as const;

/**
 * Le « poste » d'un employé est son rôle (créé dans Rôles et permissions) :
 * ses droits sont ceux de ce rôle, plus le libre-service s'il a une fiche employé active.
 */
export function toAuthenticatedUser(
  user: Pick<
    UserWithAccess,
    'id' | 'email' | 'roles' | 'mustChangePassword'
  > & {
    employee?: { status: string } | null;
  },
): AuthenticatedUser {
  const permissions = new Set<string>();
  const hasEmployee = user.employee?.status === 'ACTIVE';
  if (hasEmployee) {
    EMPLOYEE_SELF_SERVICE_PERMISSIONS.forEach((code) => permissions.add(code));
  }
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
    hasEmployee,
    mustChangePassword: user.mustChangePassword,
  };
}
