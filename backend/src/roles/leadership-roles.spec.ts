import {
  ensureLeadershipRoles,
  isLeadershipRole,
  leadershipCodesOf,
} from './leadership-roles';

describe('rôles de responsabilité', () => {
  it('reconnaît les rôles de responsabilité', () => {
    expect(isLeadershipRole('TEAM_LEAD')).toBe(true);
    expect(isLeadershipRole('DEVELOPER')).toBe(false);
    expect(leadershipCodesOf(null)).toEqual([]);
    expect(leadershipCodesOf({ managedDepartments: [{}] })).toEqual([
      'DEPARTMENT_HEAD',
    ]);
    expect(
      leadershipCodesOf({ directedCompanies: [{}], ledTeams: [{}] }),
    ).toEqual(['COMPANY_DIRECTOR', 'TEAM_LEAD']);
  });

  it('crée seulement les rôles manquants, avec les permissions par défaut', async () => {
    const prisma = {
      role: {
        findMany: jest.fn().mockResolvedValue([{ code: 'TEAM_LEAD' }]),
        create: jest.fn().mockResolvedValue({}),
      },
      permission: {
        findMany: jest.fn().mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]),
      },
    };

    const created = await ensureLeadershipRoles(prisma as never);

    // Directeur d'entreprise, directeur de branche et chef de département.
    expect(created).toBe(3);
    expect(prisma.role.create).toHaveBeenCalledTimes(3);
    expect(prisma.role.create).toHaveBeenCalledWith({
      data: {
        code: 'BRANCH_DIRECTOR',
        name: 'Directeur de branche',
        permissions: {
          create: [
            { permission: { connect: { id: 'p1' } } },
            { permission: { connect: { id: 'p2' } } },
          ],
        },
      },
    });
  });

  it('ne touche pas aux rôles existants (nom et permissions réglés)', async () => {
    const prisma = {
      role: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { code: 'COMPANY_DIRECTOR' },
            { code: 'BRANCH_DIRECTOR' },
            { code: 'DEPARTMENT_HEAD' },
            { code: 'TEAM_LEAD' },
          ]),
        create: jest.fn(),
      },
      permission: { findMany: jest.fn() },
    };
    expect(await ensureLeadershipRoles(prisma as never)).toBe(0);
    expect(prisma.role.create).not.toHaveBeenCalled();
  });
});
