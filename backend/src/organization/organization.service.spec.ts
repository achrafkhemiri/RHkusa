import { BadRequestException, ConflictException } from '@nestjs/common';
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
      delete: jest.fn(),
    },
    team: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
      delete: jest.fn(),
    },
    employee: { count: jest.fn(), findMany: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: ID.company });
    prismaMock.company.findMany.mockResolvedValue([]);
    prismaMock.branch.findMany.mockResolvedValue([]);
    prismaMock.department.findUnique.mockResolvedValue({ id: ID.department });
    prismaMock.department.findMany.mockResolvedValue([]);
    prismaMock.team.findMany.mockResolvedValue([]);
    prismaMock.employee.findMany.mockResolvedValue([]);
    prismaMock.company.create.mockImplementation(echo(ID.company));
    prismaMock.branch.create.mockImplementation(echo(ID.branch));
    prismaMock.department.create.mockImplementation(echo(ID.department));
    prismaMock.team.create.mockImplementation(echo(ID.team));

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
  });

  describe('suppression', () => {
    it('refuse de supprimer une équipe qui contient des employés', async () => {
      prismaMock.team.findUnique.mockResolvedValue({ id: ID.team });
      prismaMock.employee.count.mockResolvedValue(2);
      await expect(service.deleteTeam(ID.team)).rejects.toThrow(
        'Des employés font encore partie de cette équipe',
      );
      expect(prismaMock.team.delete).not.toHaveBeenCalled();
    });

    it('refuse de supprimer un département qui contient des employés', async () => {
      prismaMock.team.count.mockResolvedValue(0);
      prismaMock.employee.count.mockResolvedValue(1);
      await expect(service.deleteDepartment(ID.department)).rejects.toThrow(
        'Des employés sont encore affectés à ce département',
      );
      expect(prismaMock.department.delete).not.toHaveBeenCalled();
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

  describe('organigramme', () => {
    it('renvoie entreprises, branches, départements, équipes et employés rattachés', async () => {
      prismaMock.employee.findMany.mockResolvedValue([
        {
          id: ID.employee,
          firstName: 'Sara',
          lastName: 'Kefi',
          companyId: ID.company,
          departmentId: ID.department,
          teamId: ID.team,
          user: {
            roles: [{ role: { id: 'r1', code: 'DEV', name: 'Développeur' } }],
          },
        },
      ]);

      const chart = await service.orgChart();

      expect(Object.keys(chart).sort()).toEqual([
        'branches',
        'companies',
        'departments',
        'employees',
        'teams',
      ]);
      expect(chart.employees[0]).toEqual(
        expect.objectContaining({
          teamId: ID.team,
          departmentId: ID.department,
        }),
      );
    });
  });
});
