import { DataScope, Prisma, PrismaClient } from '@prisma/client';
import { LeadershipLinks, leadershipCodesOf } from '../roles/leadership-roles';
import {
  PERSONAL_EXTRA_CODES,
  SELF_SERVICE_CODES,
  withImpliedPermissions,
} from '../roles/permission-catalog';
import { ADMIN_ROLE_CODE } from '../configuration/configuration.permissions';
import { AuthenticatedUser } from './auth.types';
import {
  buildUserAccess,
  ScopeAnchor,
  ScopeGrantInput,
  ScopeRoleInput,
  toPlacement,
} from './data-scope';

/**
 * Données nécessaires pour calculer les droits d'un utilisateur : les permissions de ses rôles,
 * et les unités que son employé dirige (rôles de responsabilité).
 */
export const userAccessInclude = {
  employee: {
    select: {
      id: true,
      status: true,
      // Place dans l'organigramme : point de départ du périmètre de ses rôles.
      companyId: true,
      branchId: true,
      departmentId: true,
      teamId: true,
      department: { select: { branchId: true } },
      team: {
        select: {
          departmentId: true,
          department: { select: { branchId: true } },
        },
      },
      // Responsable : permissions du rôle d'origine fusionnées (défaut) ou remplacées.
      leadershipPermissionMode: true,
      // Unités dirigées : rôles de responsabilité et leur périmètre.
      directedCompanies: { select: { id: true } },
      directedBranches: { select: { id: true, companyId: true } },
      managedDepartments: {
        select: { id: true, companyId: true, branchId: true },
      },
      ledTeams: {
        select: {
          id: true,
          departmentId: true,
          department: { select: { companyId: true, branchId: true } },
        },
      },
    },
  },
  accessGrants: {
    select: { unitType: true, unitId: true, level: true, expiresAt: true },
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
    employee?: ({ status: string } & Partial<EmployeeAccess>) | null;
    accessGrants?: ScopeGrantInput[];
  },
  leadershipRoles: RoleWithPermissions[] = [],
): AuthenticatedUser {
  const permissions = new Set<string>();
  const hasEmployee = user.employee?.status === 'ACTIVE';
  if (hasEmployee) {
    EMPLOYEE_SELF_SERVICE_PERMISSIONS.forEach((code) => permissions.add(code));
  }
  // Responsable en mode « Remplacer » : tant qu'il dirige, seuls comptent les rôles du poste
  // (le rôle d'origine reste attribué et reprend effet dès qu'il ne dirige plus rien).
  // Le super administrateur n'est jamais mis de côté.
  const replaceOrigin =
    leadershipRoles.length > 0 &&
    user.employee?.leadershipPermissionMode === 'REPLACE';
  const ownRoles = replaceOrigin
    ? user.roles.filter(({ role }) => role.code === ADMIN_ROLE_CODE)
    : user.roles;
  const allRoles = [
    ...ownRoles.map(({ role }) => role),
    ...leadershipRoles.filter(
      (leadership) => !ownRoles.some(({ role }) => role.id === leadership.id),
    ),
  ];
  // Permissions en plus propres à la personne pour un rôle attribué : elles s'ajoutent à
  // celles du rôle et suivent son périmètre (seules celles du catalogue réglable comptent).
  const extras = new Map(
    ownRoles.map((link) => [
      link.role.id,
      (link.extraPermissions ?? []).filter((code) =>
        PERSONAL_EXTRA_CODES.has(code),
      ),
    ]),
  );
  const codesOf = (role: RoleWithPermissions) => [
    ...role.permissions.map(({ permission }) => permission.code),
    ...(extras.get(role.id) ?? []),
  ];
  const roles = allRoles.map((role) => {
    codesOf(role).forEach((code) => permissions.add(code));
    return role.code;
  });
  const leadershipIds = new Set(leadershipRoles.map((role) => role.id));
  // Périmètre propre à la personne pour un rôle attribué : il remplace celui du rôle.
  const ownScopes = new Map(
    ownRoles
      .filter(({ dataScope }) => !!dataScope)
      .map(({ role, dataScope }) => [role.id, dataScope]),
  );
  const scopeRoles: ScopeRoleInput[] = allRoles.map((role) => ({
    code: role.code,
    dataScope: ownScopes.get(role.id) ?? role.dataScope ?? null,
    permissions: withImpliedPermissions(codesOf(role)),
    anchors: leadershipIds.has(role.id)
      ? leadershipAnchors(role.code, user.employee)
      : employeeAnchors(user.employee),
  }));

  return {
    id: user.id,
    email: user.email,
    roles,
    roleNames: allRoles.map((role) => role.name),
    // La gestion d'une ressource inclut sa lecture seule.
    permissions: [...withImpliedPermissions(permissions)],
    hasEmployee,
    mustChangePassword: user.mustChangePassword,
    access: buildUserAccess(
      hasEmployee ? (user.employee?.id ?? null) : null,
      scopeRoles,
      user.accessGrants ?? [],
    ),
  };
}

type EmployeeAccess = NonNullable<UserWithAccess['employee']>;

/** Place de l'employé actif : point de départ des rôles ordinaires (aucune sans fiche active). */
function employeeAnchors(
  employee: ({ status: string } & Partial<EmployeeAccess>) | null | undefined,
): ScopeAnchor[] {
  if (employee?.status !== 'ACTIVE') return [];
  const placement = toPlacement(employee);
  return placement ? [{ ...placement, minLevel: DataScope.OWN }] : [];
}

/** Unités dirigées : point de départ d'un rôle de responsabilité. */
function leadershipAnchors(
  code: string,
  employee: Partial<EmployeeAccess> | null | undefined,
): ScopeAnchor[] {
  if (!employee) return [];
  switch (code) {
    case 'COMPANY_DIRECTOR':
      return (employee.directedCompanies ?? []).map((company) => ({
        companyId: company.id,
        branchId: null,
        departmentId: null,
        teamId: null,
        minLevel: DataScope.COMPANY,
      }));
    case 'BRANCH_DIRECTOR':
      return (employee.directedBranches ?? []).map((branch) => ({
        companyId: branch.companyId,
        branchId: branch.id,
        departmentId: null,
        teamId: null,
        minLevel: DataScope.BRANCH,
      }));
    case 'DEPARTMENT_HEAD':
      return (employee.managedDepartments ?? []).map((department) => ({
        companyId: department.companyId,
        branchId: department.branchId,
        departmentId: department.id,
        teamId: null,
        minLevel: DataScope.DEPARTMENT,
      }));
    case 'TEAM_LEAD':
      return (employee.ledTeams ?? []).map((team) => ({
        companyId: team.department.companyId,
        branchId: team.department.branchId,
        departmentId: team.departmentId,
        teamId: team.id,
        minLevel: DataScope.TEAM,
      }));
    default:
      return [];
  }
}
