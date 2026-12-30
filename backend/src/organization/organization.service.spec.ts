import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { syncLeadershipPermissions } from '../employees/leadership-permissions';
import { OrganizationService } from './organization.service';

// Sauvegarde / rétablissement du rôle d'origine : testés dans leadership-permissions.spec.
jest.mock('../employees/leadership-permissions');
const syncMock = jest.mocked(syncLeadershipPermissions);

jest.mock('node:fs', () => ({
  ...jest.requireActual<typeof import('node:fs')>('node:fs'),
  existsSync: jest.fn(() => true),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { existsSync } = require('node:fs') as { existsSync: jest.Mock };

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
      findUniqueOrThrow: jest.fn(),
    },
    team: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      count: jest.fn(),
      delete: jest.fn(),
    },
    employee: { count: jest.fn(), findMany: jest.fn(), findFirst: jest.fn() },
    project: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(),
  };
  /** Client de transaction : nomination d'un chef de département. */
  const transactionMock = {
    department: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    employee: { update: jest.fn() },
    team: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    branch: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    company: { update: jest.fn(), updateMany: jest.fn() },
    employeeHistory: { create: jest.fn() },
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
    prismaMock.$transaction.mockImplementation(
      (callback: (client: typeof transactionMock) => Promise<unknown>) =>
        callback(transactionMock),
    );
    transactionMock.department.create.mockResolvedValue({
      id: ID.department,
      name: 'Finance',
      branchId: null,
    });
    transactionMock.department.findUniqueOrThrow.mockResolvedValue({
      id: ID.department,
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrganizationService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(OrganizationService);
  });

  describe('création sans code', () => {
    it('crée une entreprise avec son nom et son matricule fiscal normalisé', async () => {
      await service.createCompany({
        name: 'Kusa',
        taxId: '1234567 a / a / m / 000',
      });
      expect(prismaMock.company.create).toHaveBeenCalledWith({
        data: {
          name: 'Kusa',
          taxId: '1234567A/A/M/000',
          address: null,
          phone: null,
        },
      });
    });

    it('refuse un matricule fiscal mal formé', async () => {
      await expect(
        service.createCompany({ name: 'Kusa', taxId: '12345A' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuse un matricule fiscal déjà utilisé, même avec un autre établissement', async () => {
      prismaMock.company.findMany.mockResolvedValue([
        { id: ID.otherCompany, name: 'Autre', taxId: '1234567A/A/M/000' },
      ]);
      await expect(
        service.createCompany({ name: 'Kusa', taxId: '1234567A/A/M/001' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('n’expose pas l’emplacement du logo', async () => {
      prismaMock.company.findMany.mockResolvedValue([
        {
          id: ID.company,
          name: 'Kusa',
          logoStorageKey: 'abc.png',
          logoMimeType: 'image/png',
        },
      ]);
      const chart = await service.orgChart();
      expect(chart.companies[0]).toEqual(
        expect.objectContaining({ id: ID.company, hasLogo: true }),
      );
      expect(chart.companies[0]).not.toHaveProperty('logoStorageKey');
    });

    it('n’annonce pas de logo quand son fichier manque sur le disque', async () => {
      existsSync.mockReturnValueOnce(false);
      prismaMock.company.findMany.mockResolvedValue([
        {
          id: ID.company,
          name: 'Kusa',
          logoStorageKey: 'absent.png',
          logoMimeType: 'image/png',
        },
      ]);
      const chart = await service.orgChart();
      expect(chart.companies[0]).toEqual(
        expect.objectContaining({ hasLogo: false }),
      );
    });

    it('refuse un logo dont le contenu n’est pas une image', async () => {
      prismaMock.company.findUnique.mockResolvedValue({ logoStorageKey: null });
      const buffer = Buffer.from('<svg onload="alert(1)"></svg>');
      await expect(
        service.setCompanyLogo(ID.company, {
          buffer,
          mimetype: 'image/png',
          size: buffer.length,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuse un nom d’entreprise déjà utilisé (casse et accents ignorés)', async () => {
      prismaMock.company.findMany.mockResolvedValue([
        { id: ID.otherCompany, name: 'Société Kusa' },
      ]);
      await expect(
        service.createCompany({ name: 'societe  KUSA', taxId: '7654321B' }),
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

    it('nomme un chef rattaché à l’entreprise seulement et le place dans le nouveau département', async () => {
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: null,
        departmentId: null,
      });

      await service.createDepartment(
        {
          companyId: ID.company,
          name: 'Finance',
          managerEmployeeId: ID.employee,
        },
        ID.actor,
      );

      expect(prismaMock.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: ID.employee, companyId: ID.company, status: 'ACTIVE' },
        }),
      );
      expect(transactionMock.employee.update).toHaveBeenCalledWith({
        where: { id: ID.employee },
        data: { departmentId: ID.department, branchId: null, teamId: null },
      });
      expect(transactionMock.department.update).toHaveBeenCalledWith({
        where: { id: ID.department },
        data: { managerEmployeeId: ID.employee },
      });
      // Il ne dirige plus d'autre département ni d'équipe ailleurs.
      expect(transactionMock.department.updateMany).toHaveBeenCalledWith({
        where: { managerEmployeeId: ID.employee, id: { not: ID.department } },
        data: { managerEmployeeId: null },
      });
      expect(transactionMock.team.updateMany).toHaveBeenCalled();
      expect(transactionMock.branch.updateMany).not.toHaveBeenCalled();
      expect(transactionMock.employeeHistory.create).toHaveBeenCalledWith({
        data: {
          employeeId: ID.employee,
          actorId: ID.actor,
          type: 'PROFILE_UPDATED',
          description:
            'Nommé chef du département « Finance » et rattaché à ce département',
        },
      });
    });

    it('refuse un chef qui n’est pas un employé actif de l’entreprise', async () => {
      prismaMock.employee.findFirst.mockResolvedValue(null);
      await expect(
        service.createDepartment({
          companyId: ID.company,
          name: 'Finance',
          managerEmployeeId: ID.employee,
        }),
      ).rejects.toThrow('Le chef de département doit être un employé actif');
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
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

    it('nomme le chef dès la création de l’équipe et l’y rattache', async () => {
      prismaMock.department.findUniqueOrThrow.mockResolvedValue({
        id: ID.department,
        companyId: ID.company,
        branchId: ID.branch,
      });
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: null,
        departmentId: ID.otherDepartment,
      });
      transactionMock.team.create.mockResolvedValue({
        id: ID.team,
        name: 'Paie',
      });
      transactionMock.team.findUniqueOrThrow.mockResolvedValue({ id: ID.team });

      await service.createTeam(
        {
          departmentId: ID.department,
          name: 'Paie',
          leadEmployeeId: ID.employee,
          leadershipPermissionMode: 'REPLACE',
        },
        ID.actor,
      );

      // Nomination : sauvegarde du rôle d'origine, mode choisi transmis.
      expect(syncMock).toHaveBeenCalledWith(transactionMock, [ID.employee], {
        actorId: ID.actor,
        modes: { [ID.employee]: 'REPLACE' },
      });

      expect(prismaMock.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: ID.employee, companyId: ID.company, status: 'ACTIVE' },
        }),
      );
      expect(transactionMock.employee.update).toHaveBeenCalledWith({
        where: { id: ID.employee },
        data: {
          teamId: ID.team,
          departmentId: ID.department,
          branchId: ID.branch,
        },
      });
      expect(transactionMock.team.update).toHaveBeenCalledWith({
        where: { id: ID.team },
        data: { leadEmployeeId: ID.employee },
      });
      expect(transactionMock.department.updateMany).toHaveBeenCalled();
      expect(transactionMock.branch.updateMany).toHaveBeenCalled();
    });

    it('refuse un chef d’équipe hors de l’entreprise', async () => {
      prismaMock.department.findUniqueOrThrow.mockResolvedValue({
        id: ID.department,
        companyId: ID.company,
        branchId: null,
      });
      prismaMock.employee.findFirst.mockResolvedValue(null);
      await expect(
        service.createTeam({
          departmentId: ID.department,
          name: 'Paie',
          leadEmployeeId: ID.employee,
        }),
      ).rejects.toThrow('Le chef d’équipe doit être un employé actif');
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('directeurs d’entreprise et de branche', () => {
    it('nomme le directeur dès la création de la branche et l’y rattache', async () => {
      prismaMock.branch.findMany.mockResolvedValue([]);
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: null,
        departmentId: ID.department,
      });
      transactionMock.branch.create.mockResolvedValue({
        id: ID.branch,
        name: 'Sfax',
      });
      transactionMock.branch.findUniqueOrThrow.mockResolvedValue({
        id: ID.branch,
      });

      await service.createBranch(
        {
          companyId: ID.company,
          name: 'Sfax',
          directorEmployeeId: ID.employee,
          leadershipPermissionMode: 'REPLACE',
        },
        ID.actor,
      );

      expect(transactionMock.employee.update).toHaveBeenCalledWith({
        where: { id: ID.employee },
        data: { branchId: ID.branch, departmentId: null, teamId: null },
      });
      expect(transactionMock.branch.update).toHaveBeenCalledWith({
        where: { id: ID.branch },
        data: { directorEmployeeId: ID.employee },
      });
      expect(syncMock).toHaveBeenCalledWith(transactionMock, [ID.employee], {
        actorId: ID.actor,
        modes: { [ID.employee]: 'REPLACE' },
      });
    });

    it('nomme le directeur d’entreprise ; l’ancien retrouve son rôle d’origine', async () => {
      prismaMock.company.findUnique
        .mockResolvedValueOnce({ id: ID.company })
        .mockResolvedValueOnce({ directorEmployeeId: 'old-director' });
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: null,
        departmentId: null,
      });
      transactionMock.company.update.mockResolvedValue({
        id: ID.company,
        name: 'Kusa',
        logoStorageKey: null,
        logoMimeType: null,
      });

      await service.updateCompany(
        ID.company,
        { directorEmployeeId: ID.employee },
        ID.actor,
      );

      expect(transactionMock.company.update).toHaveBeenCalledWith({
        where: { id: ID.company },
        data: { directorEmployeeId: ID.employee },
      });
      expect(syncMock).toHaveBeenCalledWith(
        transactionMock,
        [ID.employee, 'old-director'],
        { actorId: ID.actor, modes: { [ID.employee]: undefined } },
      );
    });
  });

  describe('ajout d’un employé depuis l’organigramme', () => {
    beforeEach(() => {
      prismaMock.team.findUnique.mockResolvedValue({
        id: ID.team,
        name: 'Front-End',
        departmentId: ID.department,
      });
      prismaMock.department.findUnique.mockResolvedValue({
        id: ID.department,
        name: 'Développement',
        companyId: ID.company,
        branchId: ID.branch,
      });
    });

    it('rattache un employé de l’entreprise à une équipe', async () => {
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: null,
        departmentId: null,
        teamId: null,
      });
      await service.assignEmployee({ teamId: ID.team }, ID.employee, ID.actor);
      expect(prismaMock.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: ID.employee, companyId: ID.company, status: 'ACTIVE' },
        }),
      );
      expect(transactionMock.employee.update).toHaveBeenCalledWith({
        where: { id: ID.employee },
        data: {
          departmentId: ID.department,
          branchId: ID.branch,
          teamId: ID.team,
        },
      });
      expect(transactionMock.department.updateMany).toHaveBeenCalled();
      expect(transactionMock.employeeHistory.create).toHaveBeenCalled();
      expect(syncMock).toHaveBeenCalledWith(transactionMock, [ID.employee], {
        actorId: ID.actor,
      });
    });

    it('remplace le chef d’équipe : le nouveau est nommé, l’ancien retrouve son rôle', async () => {
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.department,
        leadEmployeeId: 'old-lead',
      });
      prismaMock.employee.count.mockResolvedValue(1);
      transactionMock.team.update.mockResolvedValue({ id: ID.team });

      await service.updateTeam(
        ID.team,
        { leadEmployeeId: ID.employee, leadershipPermissionMode: 'MERGE' },
        ID.actor,
      );

      expect(transactionMock.team.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { leadEmployeeId: ID.employee } }),
      );
      expect(syncMock).toHaveBeenCalledWith(
        transactionMock,
        [ID.employee, 'old-lead'],
        { actorId: ID.actor, modes: { [ID.employee]: 'MERGE' } },
      );
    });

    it('rattache un employé directement au département (sans équipe)', async () => {
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: ID.branch,
        departmentId: ID.department,
        teamId: ID.team,
      });
      await service.assignEmployee(
        { departmentId: ID.department },
        ID.employee,
      );
      expect(transactionMock.employee.update).toHaveBeenCalledWith({
        where: { id: ID.employee },
        data: {
          departmentId: ID.department,
          branchId: ID.branch,
          teamId: null,
        },
      });
      expect(transactionMock.department.updateMany).not.toHaveBeenCalled();
      expect(transactionMock.branch.updateMany).not.toHaveBeenCalled();
    });

    it('refuse un employé d’une autre entreprise ou déjà dans l’équipe', async () => {
      prismaMock.employee.findFirst.mockResolvedValue(null);
      await expect(
        service.assignEmployee({ teamId: ID.team }, ID.employee),
      ).rejects.toBeInstanceOf(BadRequestException);
      prismaMock.employee.findFirst.mockResolvedValue({
        id: ID.employee,
        branchId: ID.branch,
        departmentId: ID.department,
        teamId: ID.team,
      });
      await expect(
        service.assignEmployee({ teamId: ID.team }, ID.employee),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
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
        'projects',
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
