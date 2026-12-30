import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  AccessGrantLevel,
  AccessUnitType,
  DataScope,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import {
  PERMISSION_CATALOG,
  SELF_SERVICE_CODES,
} from '../roles/permission-catalog';
import type { AuthenticatedUser } from './auth.types';

/**
 * Contrôle d'accès selon l'organigramme (Entreprise › Branche › Département › Équipe).
 *
 * Les permissions disent CE QUE l'utilisateur peut faire ; le périmètre dit SUR QUI :
 * - chaque rôle a un niveau de visibilité (DataScope), calculé à partir de la place de l'employé
 *   dans l'organigramme, ou des unités qu'il dirige pour un rôle de responsabilité ;
 * - des accès supplémentaires (AccessGrant) ajoutent des unités précises, en lecture seule
 *   ou en lecture et gestion, sans ajouter de permission ;
 * - l'utilisateur voit toujours ses propres données (libre-service).
 */

/** Du plus étroit au plus large. */
export const DATA_SCOPE_ORDER: readonly DataScope[] = [
  DataScope.OWN,
  DataScope.TEAM,
  DataScope.DEPARTMENT,
  DataScope.BRANCH,
  DataScope.COMPANY,
  DataScope.ALL,
];

/** Niveau par défaut des rôles de responsabilité : l'unité qu'ils dirigent. */
export const LEADERSHIP_DATA_SCOPES: Readonly<Record<string, DataScope>> = {
  TEAM_LEAD: DataScope.TEAM,
  DEPARTMENT_HEAD: DataScope.DEPARTMENT,
  BRANCH_DIRECTOR: DataScope.BRANCH,
  COMPANY_DIRECTOR: DataScope.COMPANY,
};

/** Unités couvertes par une permission (ou un rôle) ; `all` = toute l'organisation. */
export interface UnitScope {
  all: boolean;
  companyIds: string[];
  branchIds: string[];
  departmentIds: string[];
  teamIds: string[];
}

export interface UserAccess {
  /** Fiche employé de l'utilisateur, s'il en a une. */
  employeeId: string | null;
  /** Périmètre de chaque permission détenue (union des rôles qui la donnent + accès supplémentaires). */
  byPermission: Record<string, UnitScope>;
  /** Périmètre de chaque rôle détenu (étapes « rôle » des circuits de validation). */
  byRole: Record<string, UnitScope>;
}

/** Place d'un employé (ou d'une unité) dans l'organigramme, parents complétés. */
export interface Placement {
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
}

/** Point de départ d'un rôle : la place de l'employé, ou une unité qu'il dirige. */
export interface ScopeAnchor extends Placement {
  /** Niveau minimal : un chef de département voit au moins tout son département. */
  minLevel: DataScope;
}

export interface ScopeRoleInput {
  code: string;
  dataScope: DataScope | null;
  /** Permissions du rôle, lecture incluse dans la gestion. */
  permissions: Iterable<string>;
  /** Points de départ : unités dirigées (responsabilité) ou place de l'employé. */
  anchors: ScopeAnchor[];
}

export interface ScopeGrantInput {
  unitType: AccessUnitType;
  unitId: string;
  level: AccessGrantLevel;
  expiresAt?: Date | null;
}

const READ_LEVEL_CODES = new Set(
  PERMISSION_CATALOG.filter((entry) => entry.level === 'read').map(
    (entry) => entry.code,
  ),
);
const SELF_CODES = new Set(SELF_SERVICE_CODES);

export function emptyScope(): UnitScope {
  return {
    all: false,
    companyIds: [],
    branchIds: [],
    departmentIds: [],
    teamIds: [],
  };
}

export const FULL_SCOPE: Readonly<UnitScope> = Object.freeze({
  ...emptyScope(),
  all: true,
});

function addUnique(list: string[], values: (string | null | undefined)[]) {
  for (const value of values) {
    if (value && !list.includes(value)) list.push(value);
  }
}

/** Ajoute `extra` à `target` (union). */
export function mergeInto(target: UnitScope, extra: UnitScope): UnitScope {
  target.all ||= extra.all;
  addUnique(target.companyIds, extra.companyIds);
  addUnique(target.branchIds, extra.branchIds);
  addUnique(target.departmentIds, extra.departmentIds);
  addUnique(target.teamIds, extra.teamIds);
  return target;
}

function levelIndex(level: DataScope): number {
  return DATA_SCOPE_ORDER.indexOf(level);
}

/** Unités vues depuis un point de départ, au niveau demandé (jamais plus étroit que l'unité dirigée). */
export function scopeFromAnchor(
  anchor: ScopeAnchor,
  requested: DataScope,
): UnitScope {
  const level =
    levelIndex(requested) < levelIndex(anchor.minLevel)
      ? anchor.minLevel
      : requested;
  const scope = emptyScope();
  switch (level) {
    case DataScope.ALL:
      scope.all = true;
      break;
    case DataScope.COMPANY:
      addUnique(scope.companyIds, [anchor.companyId]);
      break;
    case DataScope.BRANCH:
      addUnique(scope.branchIds, [anchor.branchId]);
      break;
    case DataScope.DEPARTMENT:
      addUnique(scope.departmentIds, [anchor.departmentId]);
      break;
    case DataScope.TEAM:
      addUnique(scope.teamIds, [anchor.teamId]);
      break;
    case DataScope.OWN:
      break;
  }
  return scope;
}

function grantScope(grant: ScopeGrantInput): UnitScope {
  const scope = emptyScope();
  const key = {
    [AccessUnitType.COMPANY]: 'companyIds',
    [AccessUnitType.BRANCH]: 'branchIds',
    [AccessUnitType.DEPARTMENT]: 'departmentIds',
    [AccessUnitType.TEAM]: 'teamIds',
  }[grant.unitType] as keyof Omit<UnitScope, 'all'>;
  scope[key].push(grant.unitId);
  return scope;
}

/**
 * Périmètre de chaque permission et de chaque rôle de l'utilisateur.
 * Le libre-service ne porte que sur ses propres données : il n'a pas de périmètre.
 * Un accès supplémentaire « lecture » élargit les permissions de lecture ; « gestion » toutes.
 */
export function buildUserAccess(
  employeeId: string | null,
  roles: ScopeRoleInput[],
  grants: ScopeGrantInput[] = [],
  now = new Date(),
): UserAccess {
  const byPermission: Record<string, UnitScope> = {};
  const byRole: Record<string, UnitScope> = {};
  for (const role of roles) {
    const level = role.dataScope ?? DataScope.ALL;
    const roleScope = emptyScope();
    if (level === DataScope.ALL) roleScope.all = true;
    else
      role.anchors.forEach((anchor) =>
        mergeInto(roleScope, scopeFromAnchor(anchor, level)),
      );
    byRole[role.code] = mergeInto(byRole[role.code] ?? emptyScope(), roleScope);
    for (const code of role.permissions) {
      if (SELF_CODES.has(code)) continue;
      byPermission[code] = mergeInto(
        byPermission[code] ?? emptyScope(),
        roleScope,
      );
    }
  }

  const active = grants.filter(
    (grant) => !grant.expiresAt || grant.expiresAt.getTime() > now.getTime(),
  );
  for (const grant of active) {
    const extra = grantScope(grant);
    for (const [code, scope] of Object.entries(byPermission)) {
      if (grant.level === AccessGrantLevel.MANAGE || READ_LEVEL_CODES.has(code))
        mergeInto(scope, extra);
    }
    if (grant.level === AccessGrantLevel.MANAGE) {
      Object.values(byRole).forEach((scope) => mergeInto(scope, extra));
    }
  }
  return { employeeId, byPermission, byRole };
}

/**
 * Périmètre d'une permission pour cet utilisateur. Sans calcul d'accès (comptes techniques,
 * tests), la permission vaut pour toute l'organisation.
 */
export function scopeFor(
  user: Pick<AuthenticatedUser, 'access' | 'permissions'>,
  permission: string,
): UnitScope {
  if (!user.permissions.includes(permission)) return emptyScope();
  if (!user.access) return { ...FULL_SCOPE };
  return user.access.byPermission[permission] ?? emptyScope();
}

/** Union des périmètres de plusieurs permissions (ex. leave.all.read ou leave.configure). */
export function scopeForAny(
  user: Pick<AuthenticatedUser, 'access' | 'permissions'>,
  permissions: string[],
): UnitScope {
  return permissions.reduce(
    (scope, permission) => mergeInto(scope, scopeFor(user, permission)),
    emptyScope(),
  );
}

/** Périmètre d'un rôle détenu par l'utilisateur. */
export function scopeForRole(
  user: Pick<AuthenticatedUser, 'access' | 'roles'>,
  roleCode: string,
): UnitScope {
  if (!user.roles.includes(roleCode)) return emptyScope();
  if (!user.access) return { ...FULL_SCOPE };
  return user.access.byRole[roleCode] ?? emptyScope();
}

/** Vrai si le périmètre couvre au moins une unité (en plus de ses propres données). */
export function hasReach(scope: UnitScope): boolean {
  return (
    scope.all ||
    scope.companyIds.length > 0 ||
    scope.branchIds.length > 0 ||
    scope.departmentIds.length > 0 ||
    scope.teamIds.length > 0
  );
}

/** L'unité (ou l'employé) est-elle couverte ? La place doit avoir ses parents complétés. */
export function placementInScope(
  scope: UnitScope,
  placement: Placement | null | undefined,
): boolean {
  if (scope.all) return true;
  if (!placement) return false;
  const has = (list: string[], id: string | null) =>
    id !== null && list.includes(id);
  return (
    has(scope.companyIds, placement.companyId) ||
    has(scope.branchIds, placement.branchId) ||
    has(scope.departmentIds, placement.departmentId) ||
    has(scope.teamIds, placement.teamId)
  );
}

/**
 * Filtre Prisma des employés couverts, plus l'utilisateur lui-même.
 * `undefined` : aucun filtre (toute l'organisation).
 */
export function employeeScopeWhere(
  scope: UnitScope,
  selfUserId?: string,
): Prisma.EmployeeWhereInput | undefined {
  if (scope.all) return undefined;
  const or: Prisma.EmployeeWhereInput[] = [];
  if (selfUserId) or.push({ userId: selfUserId });
  if (scope.companyIds.length) or.push({ companyId: { in: scope.companyIds } });
  if (scope.branchIds.length) {
    or.push({ branchId: { in: scope.branchIds } });
    // Département d'une branche, même si la branche n'est pas recopiée sur la fiche.
    or.push({ department: { is: { branchId: { in: scope.branchIds } } } });
  }
  if (scope.departmentIds.length) {
    or.push({ departmentId: { in: scope.departmentIds } });
    or.push({ team: { is: { departmentId: { in: scope.departmentIds } } } });
  }
  if (scope.teamIds.length) or.push({ teamId: { in: scope.teamIds } });
  // Aucun périmètre : aucun employé (identifiant impossible).
  return or.length ? { OR: or } : { id: { in: [] } };
}

/**
 * Filtre Prisma des comptes dont la fiche employé est couverte, plus l'utilisateur lui-même
 * (formations, données rattachées au compte). `undefined` : aucun filtre.
 */
export function userScopeWhere(
  scope: UnitScope,
  selfUserId?: string,
): Prisma.UserWhereInput | undefined {
  if (scope.all) return undefined;
  const employees = employeeScopeWhere(scope);
  const or: Prisma.UserWhereInput[] = [];
  if (selfUserId) or.push({ id: selfUserId });
  if (employees) or.push({ employee: { is: employees } });
  return { OR: or };
}

/** Filtre Prisma des unités (projets…) qui portent companyId / branchId / departmentId / teamId. */
export function unitScopeWhere(scope: UnitScope): {
  OR: Record<string, { in: string[] }>[];
} | null {
  if (scope.all) return null;
  const or: Record<string, { in: string[] }>[] = [];
  if (scope.companyIds.length) or.push({ companyId: { in: scope.companyIds } });
  if (scope.branchIds.length) or.push({ branchId: { in: scope.branchIds } });
  if (scope.departmentIds.length)
    or.push({ departmentId: { in: scope.departmentIds } });
  if (scope.teamIds.length) or.push({ teamId: { in: scope.teamIds } });
  return { OR: or };
}

/** Champs à sélectionner sur un employé pour connaître sa place complète. */
export const placementSelect = {
  userId: true,
  companyId: true,
  branchId: true,
  departmentId: true,
  teamId: true,
  department: { select: { branchId: true } },
  team: {
    select: { departmentId: true, department: { select: { branchId: true } } },
  },
} satisfies Prisma.EmployeeSelect;

export type PlacementSource = Prisma.EmployeeGetPayload<{
  select: typeof placementSelect;
}>;

/** Place complète : la branche du département et le département de l'équipe sont recopiés. */
export function toPlacement(
  employee: Partial<PlacementSource> | null | undefined,
): Placement | null {
  if (!employee) return null;
  return {
    companyId: employee.companyId ?? null,
    branchId:
      employee.branchId ??
      employee.department?.branchId ??
      employee.team?.department?.branchId ??
      null,
    departmentId: employee.departmentId ?? employee.team?.departmentId ?? null,
    teamId: employee.teamId ?? null,
  };
}

/** L'employé est-il l'utilisateur lui-même, ou couvert par le périmètre ? */
export function employeeInScope(
  scope: UnitScope,
  employee: Partial<PlacementSource> | null | undefined,
  selfUserId?: string,
): boolean {
  if (scope.all) return true;
  if (!employee) return false;
  if (selfUserId && employee.userId === selfUserId) return true;
  return placementInScope(scope, toPlacement(employee));
}

export const OUT_OF_SCOPE_MESSAGE =
  'Cet employé est hors de votre périmètre d’accès.';

/**
 * Vérifie que l'employé existe et qu'il est couvert par la permission (ou que c'est soi).
 * Hors périmètre : refus, sans révéler ses données.
 */
export async function assertEmployeeInScope(
  prisma: Pick<PrismaClient, 'employee'> | Prisma.TransactionClient,
  user: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
  permission: string | string[],
  employeeId: string,
  options: { allowSelf?: boolean } = {},
): Promise<PlacementSource> {
  const employee = await prisma.employee.findUnique({
    where: { id: employeeId },
    select: placementSelect,
  });
  if (!employee) throw new NotFoundException('Employee not found');
  const scope = scopeForAny(
    user,
    Array.isArray(permission) ? permission : [permission],
  );
  const self = options.allowSelf !== false ? user.id : undefined;
  if (!employeeInScope(scope, employee, self)) {
    throw new ForbiddenException(OUT_OF_SCOPE_MESSAGE);
  }
  return employee;
}

/**
 * Place complète d'une affectation saisie (création ou mutation d'un employé) :
 * la branche du département et le département de l'équipe sont lus en base.
 */
export async function resolvePlacement(
  prisma: Pick<PrismaClient, 'department' | 'team'> | Prisma.TransactionClient,
  raw: Partial<Placement>,
): Promise<Placement> {
  const placement: Placement = {
    companyId: raw.companyId ?? null,
    branchId: raw.branchId ?? null,
    departmentId: raw.departmentId ?? null,
    teamId: raw.teamId ?? null,
  };
  if (placement.teamId && !placement.departmentId) {
    const team = await prisma.team.findUnique({
      where: { id: placement.teamId },
      select: { departmentId: true },
    });
    placement.departmentId = team?.departmentId ?? null;
  }
  if (placement.departmentId && !placement.branchId) {
    const department = await prisma.department.findUnique({
      where: { id: placement.departmentId },
      select: { branchId: true, companyId: true },
    });
    placement.branchId = department?.branchId ?? null;
    placement.companyId ??= department?.companyId ?? null;
  }
  return placement;
}

/** Unités d'un projet (ou de toute ressource rattachée à l'organigramme). */
export interface UnitPlacementSource {
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  department?: { branchId?: string | null } | null;
  team?: { departmentId?: string | null } | null;
}

/** Place complète d'un projet : la branche du département, le département de l'équipe. */
export function unitPlacement(source: UnitPlacementSource): Placement {
  return {
    companyId: source.companyId ?? null,
    branchId: source.branchId ?? source.department?.branchId ?? null,
    departmentId: source.departmentId ?? source.team?.departmentId ?? null,
    teamId: source.teamId ?? null,
  };
}

/**
 * Filtre Prisma des projets rattachés à une unité couverte (y compris les départements
 * d'une branche et les équipes d'un département). `undefined` : aucun filtre.
 */
export function projectScopeWhere(
  scope: UnitScope,
): Prisma.ProjectWhereInput | undefined {
  if (scope.all) return undefined;
  const or: Prisma.ProjectWhereInput[] = [];
  if (scope.companyIds.length) or.push({ companyId: { in: scope.companyIds } });
  if (scope.branchIds.length) {
    or.push({ branchId: { in: scope.branchIds } });
    or.push({ department: { is: { branchId: { in: scope.branchIds } } } });
  }
  if (scope.departmentIds.length) {
    or.push({ departmentId: { in: scope.departmentIds } });
    or.push({ team: { is: { departmentId: { in: scope.departmentIds } } } });
  }
  if (scope.teamIds.length) or.push({ teamId: { in: scope.teamIds } });
  return or.length ? { OR: or } : { id: { in: [] } };
}

/**
 * Unités de l'organigramme visibles pour un périmètre : celles qu'il couvre, plus leurs parents
 * (une équipe s'affiche dans son département, sa branche et son entreprise), jamais les unités
 * sœurs hors périmètre. `all` : toutes les unités.
 */
export interface VisibleUnits {
  all: boolean;
  companies: Set<string>;
  branches: Set<string>;
  departments: Set<string>;
  teams: Set<string>;
  /** Unités couvertes elles-mêmes (sans les parents ajoutés pour le contexte). */
  covered: {
    companies: Set<string>;
    branches: Set<string>;
    departments: Set<string>;
    teams: Set<string>;
  };
}

export async function visibleUnits(
  prisma: Pick<PrismaClient, 'branch' | 'department' | 'team'>,
  scope: UnitScope,
): Promise<VisibleUnits> {
  const empty = () => ({
    companies: new Set<string>(),
    branches: new Set<string>(),
    departments: new Set<string>(),
    teams: new Set<string>(),
  });
  if (scope.all) return { all: true, ...empty(), covered: empty() };
  const [branches, departments, teams] = await Promise.all([
    prisma.branch.findMany({ select: { id: true, companyId: true } }),
    prisma.department.findMany({
      select: { id: true, companyId: true, branchId: true },
    }),
    prisma.team.findMany({ select: { id: true, departmentId: true } }),
  ]);
  const covered = empty();
  const visible = empty();
  scope.companyIds.forEach((id) => {
    covered.companies.add(id);
    visible.companies.add(id);
  });
  for (const branch of branches) {
    const placement = {
      companyId: branch.companyId,
      branchId: branch.id,
      departmentId: null,
      teamId: null,
    };
    if (!placementInScope(scope, placement)) continue;
    covered.branches.add(branch.id);
    visible.branches.add(branch.id);
    visible.companies.add(branch.companyId);
  }
  const departmentById = new Map(departments.map((item) => [item.id, item]));
  for (const department of departments) {
    const placement = {
      companyId: department.companyId,
      branchId: department.branchId,
      departmentId: department.id,
      teamId: null,
    };
    if (!placementInScope(scope, placement)) continue;
    covered.departments.add(department.id);
    visible.departments.add(department.id);
    visible.companies.add(department.companyId);
    if (department.branchId) visible.branches.add(department.branchId);
  }
  for (const team of teams) {
    const department = departmentById.get(team.departmentId);
    const placement = {
      companyId: department?.companyId ?? null,
      branchId: department?.branchId ?? null,
      departmentId: team.departmentId,
      teamId: team.id,
    };
    if (!placementInScope(scope, placement)) continue;
    covered.teams.add(team.id);
    visible.teams.add(team.id);
    visible.departments.add(team.departmentId);
    if (department) {
      visible.companies.add(department.companyId);
      if (department.branchId) visible.branches.add(department.branchId);
    }
  }
  return { all: false, ...visible, covered };
}

/** Garde les unités visibles d'une liste (toutes si le périmètre est complet). */
export function keepVisible<T extends { id: string }>(
  items: T[],
  visible: VisibleUnits,
  kind: 'companies' | 'branches' | 'departments' | 'teams',
): T[] {
  return visible.all
    ? items
    : items.filter((item) => visible[kind].has(item.id));
}
