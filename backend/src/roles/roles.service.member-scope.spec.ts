import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { RolesService } from './roles.service';

describe('RolesService — périmètre propre à une personne', () => {
  const prisma = {
    role: { findUnique: jest.fn() },
    userRole: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    rolePermission: { findMany: jest.fn() },
  };
  const service = new RolesService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.role.findUnique.mockResolvedValue({
      id: 'role-hr',
      code: 'HR_MANAGER',
    });
  });

  it('liste les personnes du rôle avec leur périmètre propre', async () => {
    prisma.userRole.findMany.mockResolvedValue([
      {
        dataScope: 'TEAM',
        extraPermissions: ['leave.manage', 'leave.all.read', 'config.manage'],
        user: {
          id: 'u2',
          email: 'rh2@example.test',
          status: 'ACTIVE',
          employee: {
            firstName: 'Bea',
            lastName: 'Demo',
            employeeNumber: 'E-2',
          },
        },
      },
      {
        dataScope: null,
        user: {
          id: 'u1',
          email: 'rh1@example.test',
          status: 'ACTIVE',
          employee: null,
        },
      },
    ]);
    await expect(service.members('role-hr')).resolves.toEqual([
      {
        userId: 'u2',
        email: 'rh2@example.test',
        active: true,
        name: 'Bea Demo',
        employeeNumber: 'E-2',
        dataScope: 'TEAM',
        // Un code hors du catalogue réglable (configuration) n'est pas renvoyé.
        extraPermissions: ['leave.manage', 'leave.all.read'],
      },
      {
        userId: 'u1',
        email: 'rh1@example.test',
        active: true,
        name: 'rh1@example.test',
        employeeNumber: null,
        dataScope: null,
        extraPermissions: [],
      },
    ]);
  });

  it('enregistre le périmètre propre, ou le retire', async () => {
    prisma.userRole.findUnique.mockResolvedValue({ id: 'link' });
    await service.updateMemberScope('role-hr', 'u2', 'DEPARTMENT');
    expect(prisma.userRole.update).toHaveBeenCalledWith({
      where: { id: 'link' },
      data: { dataScope: 'DEPARTMENT' },
    });
    await service.updateMemberScope('role-hr', 'u2', null);
    expect(prisma.userRole.update).toHaveBeenLastCalledWith({
      where: { id: 'link' },
      data: { dataScope: null },
    });
  });

  it('refuse une personne qui n’a pas ce rôle', async () => {
    prisma.userRole.findUnique.mockResolvedValue(null);
    await expect(
      service.updateMemberScope('role-hr', 'u9', 'TEAM'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('le super administrateur voit toujours tout', async () => {
    prisma.role.findUnique.mockResolvedValue({
      id: 'role-admin',
      code: 'ADMIN',
    });
    await expect(
      service.updateMemberScope('role-admin', 'u1', 'TEAM'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('RolesService — permissions en plus pour une personne', () => {
  const prisma = {
    role: { findUnique: jest.fn() },
    userRole: { findUnique: jest.fn(), update: jest.fn() },
    rolePermission: { findMany: jest.fn() },
  };
  const service = new RolesService(prisma as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.role.findUnique.mockResolvedValue({ id: 'role-dev', code: 'DEV' });
    prisma.userRole.findUnique.mockResolvedValue({ id: 'link' });
    // Le rôle donne déjà la lecture des congés.
    prisma.rolePermission.findMany.mockResolvedValue([
      { permission: { code: 'leave.all.read' } },
    ]);
  });

  it('enregistre la gestion avec sa lecture, sans ce que le rôle donne déjà', async () => {
    await expect(
      service.updateMemberPermissions('role-dev', 'u2', [
        'leave.manage',
        'payroll.manage',
      ]),
    ).resolves.toEqual({
      userId: 'u2',
      extraPermissions: ['leave.manage', 'payroll.manage', 'payroll.read'],
    });
    expect(prisma.userRole.update).toHaveBeenCalledWith({
      where: { id: 'link' },
      data: {
        extraPermissions: ['leave.manage', 'payroll.manage', 'payroll.read'],
      },
    });
  });

  it('une liste vide retire toutes les permissions en plus', async () => {
    await service.updateMemberPermissions('role-dev', 'u2', []);
    expect(prisma.userRole.update).toHaveBeenCalledWith({
      where: { id: 'link' },
      data: { extraPermissions: [] },
    });
  });

  it.each([
    ['config.manage'],
    ['role.manage'],
    ['leave.request'],
    ['inconnue'],
  ])(
    'refuse %s : rôles, configuration et libre-service se règlent dans un rôle',
    async (code) => {
      await expect(
        service.updateMemberPermissions('role-dev', 'u2', [code]),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.userRole.update).not.toHaveBeenCalled();
    },
  );

  it('refuse le super administrateur et une personne qui n’a pas ce rôle', async () => {
    prisma.role.findUnique.mockResolvedValueOnce({
      id: 'role-admin',
      code: 'ADMIN',
    });
    await expect(
      service.updateMemberPermissions('role-admin', 'u1', ['leave.manage']),
    ).rejects.toBeInstanceOf(BadRequestException);
    prisma.userRole.findUnique.mockResolvedValue(null);
    await expect(
      service.updateMemberPermissions('role-dev', 'u9', ['leave.manage']),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.userRole.update).not.toHaveBeenCalled();
  });
});
