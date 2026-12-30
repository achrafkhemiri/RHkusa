import { Prisma } from '@prisma/client';
import {
  assertHoldersHaveOriginRole,
  holdersOf,
  syncLeadershipPermissions,
} from './leadership-permissions';

describe('assertHoldersHaveOriginRole', () => {
  const client = { employee: { findMany: jest.fn() } };
  const tx = client as unknown as Prisma.TransactionClient;
  const holder = (codes: string[]) => ({
    firstName: 'Sami',
    lastName: 'Gharbi',
    userId: 'user',
    user: { roles: codes.map((code) => ({ role: { code } })) },
  });

  it('refuse de remplacer un responsable sans rôle d’origine', async () => {
    client.employee.findMany.mockResolvedValue([holder(['TEAM_LEAD'])]);
    await expect(assertHoldersHaveOriginRole(tx, ['emp'])).rejects.toThrow(
      'Sami Gharbi n’a pas de rôle d’origine',
    );
    // Seuls les employés actifs comptent : un employé désactivé peut être remplacé.
    expect(client.employee.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ['emp'] }, status: 'ACTIVE' },
      }),
    );
  });

  it('accepte un responsable qui a un rôle d’origine, et ne fait rien sans titulaire', async () => {
    client.employee.findMany.mockResolvedValue([holder(['DEVELOPER'])]);
    await expect(
      assertHoldersHaveOriginRole(tx, ['emp']),
    ).resolves.toBeUndefined();
    client.employee.findMany.mockClear();
    await assertHoldersHaveOriginRole(tx, [null, undefined]);
    expect(client.employee.findMany).not.toHaveBeenCalled();
  });
});

const role = (permissions: string[]) => ({
  id: 'role-dev',
  code: 'DEVELOPER',
  name: 'Développeur',
  permissions: permissions.map((code) => ({ permission: { code } })),
});

describe('syncLeadershipPermissions', () => {
  const client = {
    employee: { findUnique: jest.fn(), update: jest.fn() },
    employeeHistory: { create: jest.fn() },
    company: { findFirst: jest.fn(), findUnique: jest.fn() },
    branch: { findFirst: jest.fn(), findUnique: jest.fn() },
    department: { findFirst: jest.fn(), findUnique: jest.fn() },
    team: { findFirst: jest.fn(), findUnique: jest.fn() },
    role: { findUnique: jest.fn() },
    userRole: { create: jest.fn(), update: jest.fn() },
  };
  const tx = client as unknown as Prisma.TransactionClient;

  function employee(overrides: Record<string, unknown> = {}) {
    client.employee.findUnique.mockResolvedValue({
      id: 'emp',
      userId: 'user',
      leadershipPermissionMode: null,
      leadershipBackup: null,
      user: {
        roles: [
          {
            roleId: 'role-dev',
            extraPermissions: ['report.read'],
            role: role(['project.read', 'task.update']),
          },
        ],
      },
      ...overrides,
    });
  }
  const leadsTeam = (yes: boolean) =>
    client.team.findFirst.mockResolvedValue(yes ? { id: 'team' } : null);
  const backupWrites = () =>
    client.employee.update.mock.calls
      .map(([args]) => (args as { data: Record<string, unknown> }).data)
      .filter((data) => 'leadershipBackup' in data);
  const histories = () =>
    client.employeeHistory.create.mock.calls.map(
      ([args]) => (args as { data: { description: string } }).data.description,
    );

  beforeEach(() => {
    jest.resetAllMocks();
    client.company.findFirst.mockResolvedValue(null);
    client.branch.findFirst.mockResolvedValue(null);
    client.department.findFirst.mockResolvedValue(null);
    leadsTeam(false);
  });

  it('à la nomination : sauvegarde le rôle d’origine et ses permissions, avec le mode choisi', async () => {
    employee();
    leadsTeam(true);

    await syncLeadershipPermissions(tx, ['emp'], {
      actorId: 'actor',
      modes: { emp: 'REPLACE' },
    });

    expect(client.employee.update).toHaveBeenCalledWith({
      where: { id: 'emp' },
      data: { leadershipPermissionMode: 'REPLACE' },
    });
    expect(backupWrites()).toEqual([
      {
        leadershipBackup: {
          roles: [
            {
              roleId: 'role-dev',
              roleCode: 'DEVELOPER',
              roleName: 'Développeur',
              permissions: ['project.read', 'task.update'],
              extraPermissions: ['report.read'],
            },
          ],
          mode: 'REPLACE',
          savedAt: expect.any(Date) as Date,
        },
      },
    ]);
    expect(histories()[0]).toContain('Nommé chef d’équipe');
    expect(histories()[0]).toContain('« Développeur » (3 permission(s))');
  });

  it('ne refait pas la sauvegarde d’un responsable déjà nommé', async () => {
    employee({
      leadershipPermissionMode: 'MERGE',
      leadershipBackup: { roles: [], mode: 'MERGE', savedAt: new Date() },
    });
    leadsTeam(true);

    await syncLeadershipPermissions(tx, ['emp'], { actorId: 'actor' });

    expect(client.employee.update).not.toHaveBeenCalled();
    expect(client.employeeHistory.create).not.toHaveBeenCalled();
  });

  it('change le mode d’un responsable en place et le note dans l’historique', async () => {
    const savedAt = new Date();
    employee({
      leadershipPermissionMode: 'MERGE',
      leadershipBackup: { roles: [], mode: 'MERGE', savedAt },
    });
    leadsTeam(true);

    await syncLeadershipPermissions(tx, ['emp'], {
      modes: { emp: 'REPLACE' },
    });

    expect(backupWrites()).toEqual([
      { leadershipBackup: { roles: [], mode: 'REPLACE', savedAt } },
    ]);
    expect(histories()[0]).toContain('remplacées');
  });

  it('au départ : rétablit le rôle d’origine et rend les permissions retirées du rôle entre-temps', async () => {
    employee({
      leadershipPermissionMode: 'REPLACE',
      leadershipBackup: {
        mode: 'REPLACE',
        savedAt: new Date(),
        roles: [
          {
            roleId: 'role-dev',
            roleCode: 'DEVELOPER',
            roleName: 'Développeur',
            permissions: ['project.read', 'task.update', 'project.manage'],
            extraPermissions: ['report.read'],
          },
        ],
      },
    });

    await syncLeadershipPermissions(tx, ['emp'], { actorId: 'actor' });

    // « project.manage » a été retirée du rôle pendant la nomination : rendue à titre personnel.
    expect(client.userRole.update).toHaveBeenCalledWith({
      where: { userId_roleId: { userId: 'user', roleId: 'role-dev' } },
      data: { extraPermissions: ['report.read', 'project.manage'] },
    });
    expect(backupWrites()).toEqual([{ leadershipBackup: null }]);
    expect(histories()[0]).toContain(
      'N’est plus responsable : rôle d’origine « Développeur » rétabli',
    );
  });

  it('au départ : rend le rôle d’origine s’il n’a plus aucun rôle', async () => {
    employee({
      user: { roles: [] },
      leadershipBackup: {
        mode: 'REPLACE',
        savedAt: new Date(),
        roles: [
          {
            roleId: 'role-dev',
            roleCode: 'DEVELOPER',
            roleName: 'Développeur',
            permissions: ['project.read'],
            extraPermissions: [],
          },
        ],
      },
    });
    client.role.findUnique.mockResolvedValue({ id: 'role-dev' });

    await syncLeadershipPermissions(tx, ['emp']);

    expect(client.userRole.create).toHaveBeenCalledWith({
      data: { userId: 'user', roleId: 'role-dev', extraPermissions: [] },
    });
    expect(histories()[0]).toContain('rôle rendu : Développeur');
  });

  it('ne fait rien pour un employé qui n’a jamais dirigé', async () => {
    employee();

    await syncLeadershipPermissions(tx, ['emp', null, 'emp']);

    expect(client.employee.findUnique).toHaveBeenCalledTimes(1);
    expect(client.employee.update).not.toHaveBeenCalled();
    expect(client.employeeHistory.create).not.toHaveBeenCalled();
  });

  it('holdersOf : titulaires actuels des unités visées', async () => {
    client.branch.findUnique.mockResolvedValue({ directorEmployeeId: 'dir' });
    client.team.findUnique.mockResolvedValue({ leadEmployeeId: null });

    await expect(
      holdersOf(tx, { branchId: 'branch', departmentId: null, teamId: 'team' }),
    ).resolves.toEqual(['dir']);
    expect(client.department.findUnique).not.toHaveBeenCalled();
  });
});
