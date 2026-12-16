import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { UpdatePositionResponsibilitiesDto } from './dto/update-position-responsibilities.dto';
import { RolesService } from './roles.service';

const ID = {
  position: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a01',
  manage: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a02',
  read: '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a03',
};

function positionRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: ID.position,
    title: 'Directeur technique',
    responsibilities: ['Piloter la feuille de route technique'],
    department: {
      id: 'dep-1',
      name: 'Technique',
      company: { id: 'co-1', name: 'Kusa' },
      branch: null,
    },
    team: null,
    permissions: [
      { permission: { id: ID.read, code: 'employee.read', description: null } },
      {
        permission: { id: ID.manage, code: 'leave.manage', description: null },
      },
    ],
    employees: [
      {
        id: 'emp-1',
        firstName: 'Sara',
        lastName: 'Ben',
        user: { roles: [{ role: { code: 'EMPLOYEE', name: 'Employé' } }] },
      },
    ],
    ...overrides,
  };
}

describe('RolesService (postes et responsabilités)', () => {
  let service: RolesService;
  const transactionMock = {
    positionPermission: { deleteMany: jest.fn(), createMany: jest.fn() },
    position: { update: jest.fn() },
  };
  const prismaMock = {
    position: { findMany: jest.fn(), findUnique: jest.fn() },
    permission: { findMany: jest.fn() },
    $transaction: jest.fn((callback: (tx: typeof transactionMock) => unknown) =>
      callback(transactionMock),
    ),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RolesService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(RolesService);
  });

  it('liste les postes avec responsabilités, droits triés et occupants', async () => {
    prismaMock.position.findMany.mockResolvedValue([positionRecord()]);

    const [position] = await service.positions();

    expect(position.title).toBe('Directeur technique');
    expect(position.responsibilities).toEqual([
      'Piloter la feuille de route technique',
    ]);
    expect(position.permissions.map((item) => item.code)).toEqual([
      'employee.read',
      'leave.manage',
    ]);
    expect(position.employees).toEqual([
      {
        id: 'emp-1',
        firstName: 'Sara',
        lastName: 'Ben',
        roles: [{ code: 'EMPLOYEE', name: 'Employé' }],
      },
    ]);
  });

  it('remplace les responsabilités et les droits du poste', async () => {
    prismaMock.position.findUnique.mockResolvedValue({ id: ID.position });
    prismaMock.permission.findMany.mockResolvedValue([{ id: ID.manage }]);
    transactionMock.position.update.mockResolvedValue(
      positionRecord({
        responsibilities: ['Valider les congés'],
        permissions: [
          {
            permission: {
              id: ID.manage,
              code: 'leave.manage',
              description: null,
            },
          },
        ],
      }),
    );

    const result = await service.updatePositionResponsibilities(ID.position, {
      responsibilities: ['Valider les congés'],
      permissionIds: [ID.manage],
    });

    expect(transactionMock.positionPermission.deleteMany).toHaveBeenCalledWith({
      where: { positionId: ID.position },
    });
    expect(transactionMock.positionPermission.createMany).toHaveBeenCalledWith({
      data: [{ positionId: ID.position, permissionId: ID.manage }],
    });
    expect(transactionMock.position.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ID.position },
        data: { responsibilities: ['Valider les congés'] },
      }),
    );
    expect(result.permissions.map((item) => item.code)).toEqual([
      'leave.manage',
    ]);
  });

  it("n'ajoute aucun droit quand la liste est vide", async () => {
    prismaMock.position.findUnique.mockResolvedValue({ id: ID.position });
    transactionMock.position.update.mockResolvedValue(
      positionRecord({ permissions: [], responsibilities: [] }),
    );

    await service.updatePositionResponsibilities(ID.position, {
      responsibilities: [],
      permissionIds: [],
    });

    expect(transactionMock.positionPermission.deleteMany).toHaveBeenCalled();
    expect(
      transactionMock.positionPermission.createMany,
    ).not.toHaveBeenCalled();
  });

  it('refuse un poste inconnu', async () => {
    prismaMock.position.findUnique.mockResolvedValue(null);

    await expect(
      service.updatePositionResponsibilities(ID.position, {
        responsibilities: [],
        permissionIds: [],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuse une permission inexistante', async () => {
    prismaMock.position.findUnique.mockResolvedValue({ id: ID.position });
    prismaMock.permission.findMany.mockResolvedValue([]);

    await expect(
      service.updatePositionResponsibilities(ID.position, {
        responsibilities: [],
        permissionIds: [ID.manage],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});

describe('UpdatePositionResponsibilitiesDto', () => {
  const check = (payload: Record<string, unknown>) =>
    validate(plainToInstance(UpdatePositionResponsibilitiesDto, payload));

  it('nettoie les espaces des responsabilités', async () => {
    const dto = plainToInstance(UpdatePositionResponsibilitiesDto, {
      responsibilities: ['  Encadrer   l’équipe  '],
      permissionIds: [],
    });

    expect(dto.responsibilities).toEqual(['Encadrer l’équipe']);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('refuse les doublons, les textes trop courts et les identifiants invalides', async () => {
    expect(
      await check({ responsibilities: ['Coder', 'Coder'], permissionIds: [] }),
    ).not.toHaveLength(0);
    expect(
      await check({ responsibilities: ['a'], permissionIds: [] }),
    ).not.toHaveLength(0);
    expect(
      await check({ responsibilities: [], permissionIds: ['pas-un-uuid'] }),
    ).not.toHaveLength(0);
  });
});
