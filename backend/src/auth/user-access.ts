import { Prisma, PrismaClient } from '@prisma/client';
import { LeadershipLinks, leadershipCodesOf } from '../roles/leadership-roles';
import {
  SELF_SERVICE_CODES,
  withImpliedPermissions,
} from '../roles/permission-catalog';
import { AuthenticatedUser } from './auth.types';

/**
 * Données nécessaires pour calculer les droits d'un utilisateur : les permissions de ses rôles,
 * et les unités que son employé dirige (rôles de responsabilité).
 */
export const userAccessInclude = {
  employee: {
    select: {
      status: true,
      directedBranches: { select: { id: true }, take: 1 },
      managedDepartments: { select: { id: true }, take: 1 },
      ledTeams: { select: { id: true }, take: 1 },
    },
  },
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

const roleWithPermissions = {
  permissions: { include: { permission: true } },
} satisfies Prisma.RoleInclude;

export type RoleWithPermissions = Prisma.RoleGetPayload<{
  include: typeof roleWithPermissions;
}>;

/**
 * Rôles de responsabilité (directeur de branche, chef de département, chef d'équipe) que
 * l'employé actif détient d'après l'organigramme. Une seule requête, et seulement pour un chef.
 */
export async function loadLeadershipRoles(
  prisma: Pick<PrismaClient, 'role'>,
  user: { employee?: ({ status: string } & LeadershipLinks) | null },
): Promise<RoleWithPermissions[]> {
  if (user.employee?.status !== 'ACTIVE') return [];
  const codes = leadershipCodesOf(user.employee);
  if (codes.length === 0) return [];
  return prisma.role.findMany({
    where: { code: { in: codes } },
    include: roleWithPermissions,
  });
}

/**
 * Libre-service de tout employé actif, quel que soit son rôle (catalogue des permissions) :
 * sa fiche, ses congés et soldes, ses demandes de congé ou d'attestation, ses projets et tâches,
 * ses formations, ses notifications. Les demandes suivent ensuite le circuit de validation.
 */
export const EMPLOYEE_SELF_SERVICE_PERMISSIONS = SELF_SERVICE_CODES;

/**
 * Le « poste » d'un employé est son rôle (créé dans Rôles et permissions) :
 * ses droits sont ceux de ce rôle, plus le libre-service s'il a une fiche employé active,
 * plus ceux de ses rôles de responsabilité (fusion : il garde tout ce que permet chaque rôle).
 */
export function toAuthenticatedUser(
  user: Pick<
    UserWithAccess,
    'id' | 'email' | 'roles' | 'mustChangePassword'
  > & {
    employee?: { status: string } | null;
  },
  leadershipRoles: RoleWithPermissions[] = [],
): AuthenticatedUser {
  const permissions = new Set<string>();
  const hasEmployee = user.employee?.status === 'ACTIVE';
  if (hasEmployee) {
    EMPLOYEE_SELF_SERVICE_PERMISSIONS.forEach((code) => permissions.add(code));
  }
  const allRoles = [
    ...user.roles.map(({ role }) => role),
    ...leadershipRoles.filter(
      (leadership) => !user.roles.some(({ role }) => role.id === leadership.id),
    ),
  ];
  const roles = allRoles.map((role) => {
    role.permissions.forEach(({ permission }) =>
      permissions.add(permission.code),
    );
    return role.code;
  });

  return {
    id: user.id,
    email: user.email,
    roles,
    roleNames: allRoles.map((role) => role.name),
    // La gestion d'une ressource inclut sa lecture seule.
    permissions: [...withImpliedPermissions(permissions)],
    hasEmployee,
    mustChangePassword: user.mustChangePassword,
  };
}
