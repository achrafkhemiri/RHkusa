import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationService } from './organization.service';

const ID = {
  company: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a01',
  otherCompany: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a02',
  branch: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a03',
  otherBranch: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a04',
  department: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a05',
  otherDepartment: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a06',
  team: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a07',
  position: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a08',
  childPosition: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a09',
  employee: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a10',
  actor: '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a11',
};

/** Mock de create/update : renvoie les données reçues avec un identifiant. */
const echo =
  (id: string) =>
  ({ data }: { data: Record<string, unknown> }): Record<string, unknown> => ({
    id,
    ...data,
  });

describe('OrganizationService', () => {
  let service: OrganizationService;
  const transactionMock = {
    employee: { findUnique: jest.fn(), update: jest.fn() },
    employeeDepartment: { create: jest.fn(), deleteMany: jest.fn() },
    employeeHistory: { create: jest.fn() },
  };
  const prismaMock = {
    company: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    branch: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    department: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
    },
    team: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    position: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
      delete: jest.fn(),
    },
    employee: { count: jest.fn() },
    employeeDepartment: { count: jest.fn() },
    $transaction: jest.fn((callback: (tx: typeof transactionMock) => unknown) =>
      callback(transactionMock),
    ),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: ID.company });
    prismaMock.company.findMany.mockResolvedValue([]);
    prismaMock.branch.findMany.mockResolvedValue([]);
    prismaMock.department.findUnique.mockResolvedValue({ id: ID.department });
    prismaMock.department.findMany.mockResolvedValue([]);
    prismaMock.team.findMany.mockResolvedValue([]);
    prismaMock.position.findMany.mockResolvedValue([]);
    prismaMock.company.create.mockImplementation(echo(ID.company));
    prismaMock.branch.create.mockImplementation(echo(ID.branch));
    prismaMock.department.create.mockImplementation(echo(ID.department));
    prismaMock.team.create.mockImplementation(echo(ID.team));
    prismaMock.position.create.mockImplementation(echo(ID.position));
    transactionMock.employee.update.mockImplementation(echo(ID.employee));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrganizationService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(OrganizationService);
  });

  describe('création sans code', () => {
    it('crée une entreprise avec son nom seulement', async () => {
      await service.createCompany({ name: 'Kusa' });
      expect(prismaMock.company.create).toHaveBeenCalledWith({
        data: { name: 'Kusa', address: null, phone: null },
      });
    });

    it('refuse un nom d’entreprise déjà utilisé (casse et accents ignorés)', async () => {
      prismaMock.company.findMany.mockResolvedValue([
        { id: ID.otherCompany, name: 'Société Kusa' },
      ]);
      await expect(
        service.createCompany({ name: 'societe  KUSA' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('crée un département directement sous l’entreprise (branche facultative)', async () => {
      await service.createDepartment({
        companyId: ID.company,
        name: 'Finance',
      });
      expect(prismaMock.department.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { companyId: ID.company, branchId: null, name: 'Finance' },
        }),
      );
    });

    it('crée un département dans une branche de l’entreprise', async () => {
      prismaMock.branch.findUnique.mockResolvedValue({ companyId: ID.company });
      await service.createDepartment({
        companyId: ID.company,
        branchId: ID.branch,
        name: 'Finance',
      });
      expect(prismaMock.department.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { companyId: ID.company, branchId: ID.branch, name: 'Finance' },
        }),
      );
    });

    it('refuse une branche d’une autre entreprise', async () => {
      prismaMock.branch.findUnique.mockResolvedValue({
        companyId: ID.otherCompany,
      });
      await expect(
        service.createDepartment({
          companyId: ID.company,
          branchId: ID.branch,
          name: 'Finance',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('un même nom de département est permis dans deux branches différentes', async () => {
      prismaMock.branch.findUnique.mockResolvedValue({ companyId: ID.company });
      prismaMock.department.findMany.mockResolvedValue([
        { id: ID.otherDepartment, name: 'Finance', branchId: ID.otherBranch },
      ]);
      await expect(
        service.createDepartment({
          companyId: ID.company,
          branchId: ID.branch,
          name: 'Finance',
        }),
      ).resolves.toBeDefined();
    });

    it('refuse un département en double dans la même branche', async () => {
      prismaMock.department.findMany.mockResolvedValue([
        { id: ID.otherDepartment, name: 'Finance', branchId: null },
      ]);
      await expect(
        service.createDepartment({ companyId: ID.company, name: 'finance' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('crée une équipe dans un département', async () => {
      await service.createTeam({ departmentId: ID.department, name: 'Paie' });
      expect(prismaMock.team.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { departmentId: ID.department, name: 'Paie' },
        }),
      );
    });

    it('crée un poste dans une équipe du département', async () => {
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.department,
      });
      await service.createPosition({
        departmentId: ID.department,
        teamId: ID.team,
        title: 'Comptable',
      });
      expect(prismaMock.position.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            departmentId: ID.department,
            teamId: ID.team,
            parentPositionId: null,
            title: 'Comptable',
          },
        }),
      );
    });

    it('refuse une équipe d’un autre département', async () => {
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.otherDepartment,
      });
      await expect(
        service.createPosition({
          departmentId: ID.department,
          teamId: ID.team,
          title: 'Comptable',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuse un intitulé de poste en double dans la même équipe', async () => {
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.department,
      });
      prismaMock.position.findMany.mockResolvedValue([
        { id: ID.childPosition, title: 'Comptable', teamId: ID.team },
      ]);
      await expect(
        service.createPosition({
          departmentId: ID.department,
          teamId: ID.team,
          title: 'COMPTABLE',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('modification d’un poste', () => {
    it('refuse un rattachement qui créerait une boucle', async () => {
      prismaMock.position.findUnique
        .mockResolvedValueOnce({
          departmentId: ID.department,
          teamId: null,
          parentPositionId: null,
          title: 'Directeur',
        })
        .mockResolvedValueOnce({ departmentId: ID.department });
      prismaMock.position.findMany.mockResolvedValue([
        {
          id: ID.position,
          parentPositionId: null,
          title: 'Directeur',
          teamId: null,
        },
        {
          id: ID.childPosition,
          parentPositionId: ID.position,
          title: 'Adjoint',
          teamId: null,
        },
      ]);
      await expect(
        service.updatePosition(ID.position, {
          parentPositionId: ID.childPosition,
        }),
      ).rejects.toThrow('boucle');
    });
  });

  describe('suppression', () => {
    it('refuse de supprimer un poste occupé', async () => {
      prismaMock.position.findUnique.mockResolvedValue({ id: ID.position });
      prismaMock.position.count.mockResolvedValue(0);
      prismaMock.employee.count.mockResolvedValue(2);
      await expect(service.deletePosition(ID.position)).rejects.toThrow(
        'occupé',
      );
      expect(prismaMock.position.delete).not.toHaveBeenCalled();
    });

    it('refuse de supprimer une branche qui contient des départements', async () => {
      prismaMock.branch.findUnique.mockResolvedValue({ id: ID.branch });
      prismaMock.department.count.mockResolvedValue(1);
      prismaMock.employee.count.mockResolvedValue(0);
      await expect(service.deleteBranch(ID.branch)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('affectation d’un poste à un employé', () => {
    const position = {
      id: ID.position,
      title: 'Comptable',
      departmentId: ID.department,
      department: { name: 'Finance', branchId: ID.branch },
    };

    it('ajoute seulement le poste si le département est déjà celui de l’employé', async () => {
      prismaMock.position.findUnique.mockResolvedValue(position);
      transactionMock.employee.findUnique.mockResolvedValue({
        id: ID.employee,
        branchId: ID.branch,
        positionId: null,
        position: null,
        departments: [{ departmentId: ID.department }],
      });

      await service.assignEmployeePosition(ID.employee, ID.position, ID.actor);

      expect(transactionMock.employeeDepartment.create).not.toHaveBeenCalled();
      expect(transactionMock.employee.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { positionId: ID.position, branchId: ID.branch },
        }),
      );
      expect(transactionMock.employeeHistory.create).toHaveBeenCalled();
    });

    it('ajoute le département du poste s’il est dans la même branche', async () => {
      prismaMock.position.findUnique.mockResolvedValue(position);
      transactionMock.employee.findUnique.mockResolvedValue({
        id: ID.employee,
        branchId: ID.branch,
        positionId: null,
        position: null,
        departments: [{ departmentId: ID.otherDepartment }],
      });

      await service.assignEmployeePosition(ID.employee, ID.position, ID.actor);

      expect(
        transactionMock.employeeDepartment.deleteMany,
      ).not.toHaveBeenCalled();
      expect(transactionMock.employeeDepartment.create).toHaveBeenCalledWith({
        data: {
          employeeId: ID.employee,
          departmentId: ID.department,
          isPrimary: false,
        },
      });
    });

    it('remplace branche et départements si le poste est dans une autre branche', async () => {
      prismaMock.position.findUnique.mockResolvedValue(position);
      transactionMock.employee.findUnique.mockResolvedValue({
        id: ID.employee,
        branchId: ID.otherBranch,
        positionId: null,
        position: null,
        departments: [{ departmentId: ID.otherDepartment }],
      });

      await service.assignEmployeePosition(ID.employee, ID.position, ID.actor);

      expect(
        transactionMock.employeeDepartment.deleteMany,
      ).toHaveBeenCalledWith({
        where: { employeeId: ID.employee },
      });
      expect(transactionMock.employeeDepartment.create).toHaveBeenCalledWith({
        data: {
          employeeId: ID.employee,
          departmentId: ID.department,
          isPrimary: true,
        },
      });
      expect(transactionMock.employee.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { positionId: ID.position, branchId: ID.branch },
        }),
      );
    });

    it('refuse un poste inconnu', async () => {
      prismaMock.position.findUnique.mockResolvedValue(null);
      await expect(
        service.assignEmployeePosition(ID.employee, ID.position, ID.actor),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
