import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { assertMayChangeConfigAccess } from './configuration.permissions';

describe('assertMayChangeConfigAccess', () => {
  const prisma = {
    rolePermission: { findMany: jest.fn() },
    userRole: { count: jest.fn() },
    permission: { count: jest.fn() },
  };
  const db = prisma as unknown as PrismaService;

  beforeEach(() => {
    jest.resetAllMocks();
    // Seul le rôle « admin-role » donne accès à la configuration.
    prisma.rolePermission.findMany.mockResolvedValue([
      { roleId: 'admin-role' },
    ]);
    prisma.permission.count.mockResolvedValue(0);
  });

  it('refuse qu’un responsable RH s’attribue le rôle Administrateur', async () => {
    prisma.userRole.count.mockResolvedValue(0);
    await expect(
      assertMayChangeConfigAccess(db, 'hr-user', {
        assignedRoleIds: ['admin-role'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuse qu’un responsable RH ajoute config.manage à son rôle', async () => {
    prisma.userRole.count.mockResolvedValue(0);
    prisma.permission.count.mockResolvedValue(1);
    await expect(
      assertMayChangeConfigAccess(db, 'hr-user', {
        roleId: 'hr-role',
        permissionIds: ['p1'],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('laisse un administrateur attribuer le rôle Administrateur', async () => {
    prisma.userRole.count.mockResolvedValue(1);
    await expect(
      assertMayChangeConfigAccess(db, 'admin-user', {
        assignedRoleIds: ['admin-role'],
      }),
    ).resolves.toBeUndefined();
  });

  it('laisse les RH gérer les autres rôles', async () => {
    await expect(
      assertMayChangeConfigAccess(db, 'hr-user', {
        assignedRoleIds: ['employee-role'],
      }),
    ).resolves.toBeUndefined();
    expect(prisma.userRole.count).not.toHaveBeenCalled();
  });
});
