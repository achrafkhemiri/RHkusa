import {
  loadLeadershipRoles,
  RoleWithPermissions,
  toAuthenticatedUser,
  UserWithAccess,
} from './user-access';

type AccessUser = Pick<
  UserWithAccess,
  'id' | 'email' | 'roles' | 'mustChangePassword'
>;

const permission = (code: string) => ({ permission: { code } });

function userWithRole(
  roleName: string,
  codes: string[],
  mustChangePassword = false,
): AccessUser {
  return {
    id: 'user-1',
    email: 'employe@example.test',
    mustChangePassword,
    roles: [
      {
        role: {
          code: roleName.toUpperCase().replace(/\s+/g, '_'),
          name: roleName,
          permissions: codes.map(permission),
        },
      },
    ] as unknown as AccessUser['roles'],
  };
}

describe('toAuthenticatedUser — périmètre propre à une personne', () => {
  // Deux RH du même rôle (périmètre : sa branche), placés dans la même équipe.
  const hr = (dataScope: string | null) =>
    toAuthenticatedUser({
      id: 'user-hr',
      email: 'rh@example.test',
      mustChangePassword: false,
      roles: [
        {
          dataScope,
          role: {
            id: 'role-hr',
            code: 'HR_MANAGER',
            name: 'Responsable RH',
            dataScope: 'BRANCH',
            permissions: [permission('employee.manage')],
          },
        },
      ] as unknown as AccessUser['roles'],
      employee: {
        id: 'emp-hr',
        status: 'ACTIVE',
        companyId: 'company',
        branchId: 'branch',
        departmentId: 'department',
        teamId: 'team',
      },
    });

  it('garde le périmètre du rôle sans réglage propre', () => {
    const scope = hr(null).access!.byPermission['employee.manage'];
    expect(scope.branchIds).toEqual(['branch']);
  });

  it('remplace pour cette personne le périmètre du rôle : son équipe, ou son département', () => {
    const team = hr('TEAM').access!.byPermission['employee.manage'];
    expect(team.branchIds).toEqual([]);
    expect(team.departmentIds).toEqual([]);
    expect(team.teamIds).toEqual(['team']);

    const department = hr('DEPARTMENT').access!.byPermission['employee.manage'];
    expect(department.branchIds).toEqual([]);
    expect(department.departmentIds).toEqual(['department']);
  });
});

describe('toAuthenticatedUser — permissions en plus pour une personne', () => {
  const dev = (
    extraPermissions: string[] | undefined,
    dataScope: string | null = null,
  ) =>
    toAuthenticatedUser({
      id: 'user-dev',
      email: 'dev@example.test',
      mustChangePassword: false,
      roles: [
        {
          dataScope,
          extraPermissions,
          role: {
            id: 'role-dev',
            code: 'DEV',
            name: 'Développeur',
            dataScope: 'DEPARTMENT',
            permissions: [permission('project.all.read')],
          },
        },
      ] as unknown as AccessUser['roles'],
      employee: {
        id: 'emp-dev',
        status: 'ACTIVE',
        companyId: 'company',
        branchId: 'branch',
        departmentId: 'department',
        teamId: 'team',
      },
    });

  it('ajoute ses permissions en plus (et la lecture de ce qu’il gère) à celles du rôle', () => {
    const user = dev(['leave.manage']);
    expect(user.permissions).toEqual(
      expect.arrayContaining([
        'project.all.read',
        'leave.manage',
        'leave.all.read',
      ]),
    );
  });

  it('elles suivent le périmètre du rôle, ou celui propre à la personne', () => {
    const byRole = dev(['leave.manage']).access!.byPermission['leave.manage'];
    expect(byRole.departmentIds).toEqual(['department']);
    const own = dev(['leave.manage'], 'TEAM').access!.byPermission[
      'leave.manage'
    ];
    expect(own.departmentIds).toEqual([]);
    expect(own.teamIds).toEqual(['team']);
  });

  it('ignore une permission réservée à un rôle (configuration, rôles) ou absente', () => {
    expect(dev(['config.manage', 'role.manage']).permissions).not.toEqual(
      expect.arrayContaining(['config.manage']),
    );
    expect(dev(['config.manage', 'role.manage']).permissions).not.toContain(
      'role.manage',
    );
    expect(dev(undefined).permissions).not.toContain('leave.manage');
  });
});

describe('toAuthenticatedUser', () => {
  it('donne à chaque employé les droits de son poste (son rôle)', () => {
    const director = toAuthenticatedUser(
      userWithRole('Directeur technique', ['leave.manage', 'employee.read']),
    );
    const developer = toAuthenticatedUser(
      userWithRole('Développeur', ['leave.request', 'leave.read']),
    );

    // La gestion inclut la lecture seule de la même ressource.
    expect(director.permissions.sort()).toEqual([
      'employee.read',
      'leave.all.read',
      'leave.manage',
    ]);
    expect(director.roleNames).toEqual(['Directeur technique']);
    expect(developer.permissions).not.toContain('leave.manage');
  });

  it('un employé actif peut toujours demander un congé, même avec un rôle sans permission', () => {
    const lead = toAuthenticatedUser({
      ...userWithRole('Chef d’équipe', []),
      employee: { status: 'ACTIVE' },
    });
    expect(lead.permissions.sort()).toEqual([
      'certificate.request',
      'employee.read',
      'jobsheet.self',
      'leave.read',
      'leave.request',
      'notification.read',
      'project.read',
      'project.self',
      'resignation.request',
      'training.read',
    ]);
    expect(lead.permissions).not.toContain('leave.manage');
  });

  it('pas de libre-service sans fiche employé active', () => {
    const noEmployee = toAuthenticatedUser(userWithRole('Externe', []));
    const former = toAuthenticatedUser({
      ...userWithRole('Externe', []),
      employee: { status: 'INACTIVE' },
    });
    expect(noEmployee.permissions).toEqual([]);
    expect(former.permissions).toEqual([]);
    expect(noEmployee.hasEmployee).toBe(false);
    expect(former.hasEmployee).toBe(false);
  });

  it('transmet l’obligation de changer le mot de passe initial', () => {
    expect(
      toAuthenticatedUser(userWithRole('Développeur', [], true))
        .mustChangePassword,
    ).toBe(true);
    expect(
      toAuthenticatedUser(userWithRole('Développeur', [])).mustChangePassword,
    ).toBe(false);
  });

  it('cumule les droits de plusieurs rôles sans doublon', () => {
    const user = userWithRole('A', ['leave.read']);
    user.roles.push(...userWithRole('B', ['leave.read', 'payroll.read']).roles);

    expect(toAuthenticatedUser(user).permissions.sort()).toEqual([
      'leave.read',
      'payroll.read',
    ]);
  });
});

const leadershipRole = (
  code: string,
  name: string,
  codes: string[],
): RoleWithPermissions =>
  ({
    id: `role-${code}`,
    code,
    name,
    permissions: codes.map(permission),
  }) as unknown as RoleWithPermissions;

describe('fusion poste + responsabilité', () => {
  it('un développeur devenu chef d’équipe garde ses droits et reçoit ceux du chef', () => {
    const user = toAuthenticatedUser(
      {
        ...userWithRole('Développeur', ['project.read', 'task.update']),
        employee: { status: 'ACTIVE' },
      },
      [
        leadershipRole('TEAM_LEAD', 'Chef d’équipe', [
          'leave.approve',
          'project.read',
        ]),
      ],
    );

    expect(user.roles).toEqual(['DÉVELOPPEUR', 'TEAM_LEAD']);
    expect(user.roleNames).toEqual(['Développeur', 'Chef d’équipe']);
    expect(user.permissions).toEqual(
      expect.arrayContaining(['project.read', 'task.update', 'leave.approve']),
    );
    expect(
      user.permissions.filter((code) => code === 'project.read'),
    ).toHaveLength(1);
  });

  it('ne compte pas deux fois un rôle déjà détenu', () => {
    const base = userWithRole('Chef d’équipe', ['leave.approve']);
    (base.roles[0].role as { id: string }).id = 'role-TEAM_LEAD';
    const user = toAuthenticatedUser(base, [
      leadershipRole('TEAM_LEAD', 'Chef d’équipe', ['leave.approve']),
    ]);
    expect(user.roleNames).toEqual(['Chef d’équipe']);
  });
});

describe('mode « Remplacer » des permissions du responsable', () => {
  const developer = (mode: 'MERGE' | 'REPLACE' | null) => ({
    ...userWithRole('Développeur', ['project.read', 'task.update']),
    employee: { status: 'ACTIVE' as const, leadershipPermissionMode: mode },
  });
  const lead = [
    leadershipRole('TEAM_LEAD', 'Chef d’équipe', ['leave.approve']),
  ];

  it('tant qu’il dirige, seules comptent les permissions du poste', () => {
    const user = toAuthenticatedUser(developer('REPLACE'), lead);
    expect(user.roleNames).toEqual(['Chef d’équipe']);
    expect(user.permissions).toContain('leave.approve');
    expect(user.permissions).not.toContain('task.update');
  });

  it('sans mode choisi, les permissions sont fusionnées', () => {
    const user = toAuthenticatedUser(developer(null), lead);
    expect(user.permissions).toEqual(
      expect.arrayContaining(['task.update', 'leave.approve']),
    );
  });

  it('dès qu’il ne dirige plus, son rôle d’origine reprend effet', () => {
    const user = toAuthenticatedUser(developer('REPLACE'), []);
    expect(user.roleNames).toEqual(['Développeur']);
    expect(user.permissions).toContain('task.update');
  });

  it('garde toujours le rôle super administrateur', () => {
    const admin = {
      ...userWithRole('Admin', ['config.manage']),
      employee: {
        status: 'ACTIVE' as const,
        leadershipPermissionMode: 'REPLACE' as const,
      },
    };
    const user = toAuthenticatedUser(admin, lead);
    expect(user.roleNames).toEqual(['Admin', 'Chef d’équipe']);
    expect(user.permissions).toContain('config.manage');
  });
});

describe('loadLeadershipRoles', () => {
  const prisma = () => ({
    role: { findMany: jest.fn().mockResolvedValue([]) },
  });

  it('charge les rôles des unités dirigées par un employé actif', async () => {
    const client = prisma();
    await loadLeadershipRoles(client as never, {
      employee: {
        status: 'ACTIVE',
        directedBranches: [{ id: 'b1' }],
        managedDepartments: [],
        ledTeams: [{ id: 't1' }],
      },
    });
    expect(client.role.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { code: { in: ['BRANCH_DIRECTOR', 'TEAM_LEAD'] } },
      }),
    );
  });

  it('aucune requête pour un non-chef ou un employé inactif', async () => {
    const client = prisma();
    expect(
      await loadLeadershipRoles(client as never, {
        employee: { status: 'ACTIVE', ledTeams: [] },
      }),
    ).toEqual([]);
    expect(
      await loadLeadershipRoles(client as never, {
        employee: { status: 'TERMINATED', ledTeams: [{ id: 't1' }] },
      }),
    ).toEqual([]);
    expect(await loadLeadershipRoles(client as never, {})).toEqual([]);
    expect(client.role.findMany).not.toHaveBeenCalled();
  });
});
