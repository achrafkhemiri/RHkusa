import { AccessGrantLevel, AccessUnitType, DataScope } from '@prisma/client';
import { canActOnStep } from '../workflows/approval-flow';
import {
  buildUserAccess,
  employeeInScope,
  employeeScopeWhere,
  keepVisible,
  placementInScope,
  projectScopeWhere,
  scopeFor,
  ScopeAnchor,
  visibleUnits,
} from './data-scope';
import { toAuthenticatedUser } from './user-access';

/** Organigramme fictif : une entreprise, deux branches, trois départements, deux équipes. */
const ORG = {
  company: 'company-1',
  tunis: 'branch-tunis',
  sfax: 'branch-sfax',
  it: 'dep-it',
  finance: 'dep-finance',
  sales: 'dep-sales',
  backend: 'team-backend',
  frontend: 'team-frontend',
};

const person = (
  userId: string,
  place: {
    branchId?: string;
    departmentId?: string;
    teamId?: string;
  },
) => ({
  userId,
  companyId: ORG.company,
  branchId: place.branchId ?? null,
  departmentId: place.departmentId ?? null,
  teamId: place.teamId ?? null,
  department: place.departmentId
    ? { branchId: place.departmentId === ORG.sales ? ORG.sfax : ORG.tunis }
    : null,
  team: place.teamId
    ? { departmentId: ORG.it, department: { branchId: ORG.tunis } }
    : null,
});

// IT et Finance dans la branche de Tunis, Ventes à Sfax ; Backend et Frontend dans IT.
const backendDev = person('u-back', {
  departmentId: ORG.it,
  teamId: ORG.backend,
});
const frontendDev = person('u-front', {
  departmentId: ORG.it,
  teamId: ORG.frontend,
});
const itAnalyst = person('u-analyst', { departmentId: ORG.it });
const accountant = person('u-finance', { departmentId: ORG.finance });
const seller = person('u-sales', { departmentId: ORG.sales });
const headquarters = person('u-hq', {});

const role = (
  code: string,
  dataScope: DataScope,
  permissions: string[],
  anchors: ScopeAnchor[],
) => ({ code, dataScope, permissions, anchors });

const anchor = (
  minLevel: DataScope,
  place: Partial<Omit<ScopeAnchor, 'minLevel'>>,
): ScopeAnchor => ({
  companyId: ORG.company,
  branchId: null,
  departmentId: null,
  teamId: null,
  ...place,
  minLevel,
});

const userWith = (
  access: ReturnType<typeof buildUserAccess>,
  permissions: string[],
) => ({
  id: 'actor',
  roles: Object.keys(access.byRole),
  permissions,
  access,
});

describe('Contrôle d’accès selon l’organigramme', () => {
  it('un chef de département voit son département et ses équipes, pas les autres départements ni branches', () => {
    const access = buildUserAccess('emp-manager', [
      role(
        'DEPARTMENT_HEAD',
        DataScope.DEPARTMENT,
        ['employee.all.read'],
        [
          anchor(DataScope.DEPARTMENT, {
            branchId: ORG.tunis,
            departmentId: ORG.it,
          }),
        ],
      ),
    ]);
    const scope = access.byPermission['employee.all.read'];

    expect(employeeInScope(scope, backendDev)).toBe(true);
    expect(employeeInScope(scope, frontendDev)).toBe(true);
    expect(employeeInScope(scope, itAnalyst)).toBe(true);
    expect(employeeInScope(scope, accountant)).toBe(false);
    expect(employeeInScope(scope, seller)).toBe(false);
    expect(employeeInScope(scope, headquarters)).toBe(false);
  });

  it('un chef d’équipe ne voit que les membres de son équipe', () => {
    const access = buildUserAccess('emp-lead', [
      role(
        'TEAM_LEAD',
        DataScope.TEAM,
        ['employee.all.read'],
        [
          anchor(DataScope.TEAM, {
            branchId: ORG.tunis,
            departmentId: ORG.it,
            teamId: ORG.backend,
          }),
        ],
      ),
    ]);
    const scope = access.byPermission['employee.all.read'];

    expect(employeeInScope(scope, backendDev)).toBe(true);
    expect(employeeInScope(scope, frontendDev)).toBe(false);
    expect(employeeInScope(scope, itAnalyst)).toBe(false);
  });

  it('un RH voit sa branche ou toute son entreprise selon le niveau de son rôle', () => {
    const hrPlace = anchor(DataScope.OWN, {
      branchId: ORG.tunis,
      departmentId: ORG.finance,
    });
    const branchHr = buildUserAccess('emp-hr', [
      role('HR_BRANCH', DataScope.BRANCH, ['employee.all.read'], [hrPlace]),
    ]).byPermission['employee.all.read'];
    const companyHr = buildUserAccess('emp-hr', [
      role('HR_COMPANY', DataScope.COMPANY, ['employee.all.read'], [hrPlace]),
    ]).byPermission['employee.all.read'];

    expect(employeeInScope(branchHr, backendDev)).toBe(true);
    expect(employeeInScope(branchHr, accountant)).toBe(true);
    expect(employeeInScope(branchHr, seller)).toBe(false);
    expect(employeeInScope(companyHr, seller)).toBe(true);
    expect(employeeInScope(companyHr, headquarters)).toBe(true);
  });

  it('un accès supplémentaire ouvre un autre département sans ouvrir toute l’entreprise', () => {
    const access = buildUserAccess(
      'emp-manager',
      [
        role(
          'DEPARTMENT_HEAD',
          DataScope.DEPARTMENT,
          ['employee.all.read', 'employee.manage'],
          [
            anchor(DataScope.DEPARTMENT, {
              branchId: ORG.tunis,
              departmentId: ORG.it,
            }),
          ],
        ),
      ],
      [
        {
          unitType: AccessUnitType.DEPARTMENT,
          unitId: ORG.sales,
          level: AccessGrantLevel.READ,
        },
      ],
    );

    const read = access.byPermission['employee.all.read'];
    const manage = access.byPermission['employee.manage'];
    expect(employeeInScope(read, seller)).toBe(true);
    expect(employeeInScope(read, accountant)).toBe(false);
    // Accès en lecture seule : il ne permet pas de gérer les employés des Ventes.
    expect(employeeInScope(manage, seller)).toBe(false);
    expect(employeeInScope(manage, backendDev)).toBe(true);
  });

  it('un accès en gestion élargit aussi la gestion, et un accès expiré ne donne plus rien', () => {
    const now = new Date('2026-06-01T10:00:00Z');
    const access = buildUserAccess(
      null,
      [
        role(
          'AUDIT',
          DataScope.OWN,
          ['employee.all.read', 'employee.manage'],
          [],
        ),
      ],
      [
        {
          unitType: AccessUnitType.BRANCH,
          unitId: ORG.sfax,
          level: AccessGrantLevel.MANAGE,
        },
        {
          unitType: AccessUnitType.DEPARTMENT,
          unitId: ORG.finance,
          level: AccessGrantLevel.MANAGE,
          expiresAt: new Date('2026-05-31T23:59:59Z'),
        },
      ],
      now,
    );

    expect(
      employeeInScope(access.byPermission['employee.manage'], seller),
    ).toBe(true);
    expect(
      employeeInScope(access.byPermission['employee.all.read'], accountant),
    ).toBe(false);
  });

  it('le libre-service ne porte que sur ses propres données', () => {
    const user = userWith(
      buildUserAccess('emp-1', [
        role('EMPLOYEE', DataScope.ALL, ['employee.read', 'leave.request'], []),
      ]),
      ['employee.read', 'leave.request'],
    );
    const scope = scopeFor(user, 'employee.all.read');

    expect(employeeInScope(scope, seller)).toBe(false);
    expect(
      employeeInScope(scope, { ...seller, userId: 'actor' }, 'actor'),
    ).toBe(true);
    expect(employeeScopeWhere(scope, 'actor')).toEqual({
      OR: [{ userId: 'actor' }],
    });
  });

  it('traduit le périmètre en filtres de base de données (employés et projets)', () => {
    const scope = {
      all: false,
      companyIds: [],
      branchIds: [ORG.sfax],
      departmentIds: [ORG.it],
      teamIds: [],
    };
    expect(employeeScopeWhere(scope)).toEqual({
      OR: [
        { branchId: { in: [ORG.sfax] } },
        { department: { is: { branchId: { in: [ORG.sfax] } } } },
        { departmentId: { in: [ORG.it] } },
        { team: { is: { departmentId: { in: [ORG.it] } } } },
      ],
    });
    expect(
      projectScopeWhere({ ...scope, branchIds: [], departmentIds: [] }),
    ).toEqual({
      id: { in: [] },
    });
    expect(employeeScopeWhere({ ...scope, all: true })).toBeUndefined();
    expect(placementInScope(scope, null)).toBe(false);
  });

  it('une étape « rôle » ne revient qu’aux titulaires dont le périmètre couvre le demandeur', () => {
    const step = {
      role: 'ROLE' as const,
      roleCode: 'HR_BRANCH',
      roleName: 'RH de branche',
      approverUserId: null,
      status: 'PENDING' as const,
      decidedById: null,
      decidedAt: null,
      note: null,
    };
    const hr = userWith(
      buildUserAccess('emp-hr', [
        role(
          'HR_BRANCH',
          DataScope.BRANCH,
          ['leave.manage'],
          [
            anchor(DataScope.OWN, {
              branchId: ORG.tunis,
              departmentId: ORG.finance,
            }),
          ],
        ),
      ]),
      ['leave.manage'],
    );

    expect(canActOnStep(step, hr, 'u-back', 'leave.manage', backendDev)).toBe(
      true,
    );
    expect(canActOnStep(step, hr, 'u-sales', 'leave.manage', seller)).toBe(
      false,
    );
  });

  it('les droits d’un chef de département sont calculés depuis l’organigramme à la connexion', () => {
    const user = toAuthenticatedUser(
      {
        id: 'u-manager',
        email: 'chef@example.test',
        mustChangePassword: false,
        roles: [],
        employee: {
          id: 'emp-manager',
          status: 'ACTIVE',
          managedDepartments: [
            { id: ORG.it, companyId: ORG.company, branchId: ORG.tunis },
          ],
        },
        accessGrants: [],
      },
      [
        {
          id: 'role-head',
          code: 'DEPARTMENT_HEAD',
          name: 'Chef de département',
          dataScope: DataScope.DEPARTMENT,
          permissions: [{ permission: { code: 'employee.all.read' } }],
        } as never,
      ],
    );

    const scope = scopeFor(user, 'employee.all.read');
    expect(scope.departmentIds).toEqual([ORG.it]);
    expect(employeeInScope(scope, frontendDev)).toBe(true);
    expect(employeeInScope(scope, accountant)).toBe(false);
  });
});

describe('Unités visibles de l’organigramme', () => {
  const prisma = {
    branch: {
      findMany: () =>
        Promise.resolve([
          { id: 'b-tunis', companyId: 'c-demo' },
          { id: 'b-sousse', companyId: 'c-kusa' },
        ]),
    },
    department: {
      findMany: () =>
        Promise.resolve([
          { id: 'd-it', companyId: 'c-demo', branchId: 'b-tunis' },
          { id: 'd-rh', companyId: 'c-kusa', branchId: null },
          { id: 'd-ventes', companyId: 'c-kusa', branchId: 'b-sousse' },
        ]),
    },
    team: {
      findMany: () =>
        Promise.resolve([
          { id: 't-front', departmentId: 'd-it' },
          { id: 't-paie', departmentId: 'd-rh' },
        ]),
    },
  };
  const scope = (extra: Partial<Parameters<typeof visibleUnits>[1]>) => ({
    all: false,
    companyIds: [],
    branchIds: [],
    departmentIds: [],
    teamIds: [],
    ...extra,
  });

  it('un RH « Son entreprise » ne voit que son entreprise et ses unités', async () => {
    const visible = await visibleUnits(
      prisma as never,
      scope({ companyIds: ['c-kusa'] }),
    );
    expect([...visible.companies]).toEqual(['c-kusa']);
    expect([...visible.branches]).toEqual(['b-sousse']);
    expect([...visible.departments].sort()).toEqual(['d-rh', 'd-ventes']);
    expect([...visible.teams]).toEqual(['t-paie']);
    expect(
      keepVisible([{ id: 'c-demo' }, { id: 'c-kusa' }], visible, 'companies'),
    ).toEqual([{ id: 'c-kusa' }]);
  });

  it('un chef d’équipe voit son équipe, avec ses parents pour le contexte, sans les unités sœurs', async () => {
    const visible = await visibleUnits(
      prisma as never,
      scope({ teamIds: ['t-front'] }),
    );
    expect([...visible.teams]).toEqual(['t-front']);
    expect([...visible.departments]).toEqual(['d-it']);
    expect([...visible.branches]).toEqual(['b-tunis']);
    expect([...visible.companies]).toEqual(['c-demo']);
    expect([...visible.covered.departments]).toEqual([]);
  });
});
