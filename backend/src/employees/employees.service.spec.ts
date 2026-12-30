import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { CreateEmployeeDto } from './dto/employee.dto';
import { EmployeesService } from './employees.service';
import { holdersOf, syncLeadershipPermissions } from './leadership-permissions';

// Sauvegarde / rétablissement du rôle d'origine : testés dans leadership-permissions.spec.
jest.mock('./leadership-permissions');
const holdersOfMock = jest.mocked(holdersOf);
const syncMock = jest.mocked(syncLeadershipPermissions);

const ID = {
  role: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a01',
  experience: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a02',
  contractType: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a03',
  company: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a04',
  otherCompany: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a13',
  otherTeam: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a15',
  team: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a14',
  branch: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a05',
  otherBranch: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a06',
  departmentA: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a07',
  departmentB: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a08',
  domain: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a09',
  otherDomain: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a10',
  category: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a11',
  user: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a12',
};

/** Date « AAAA-MM-JJ » située `years` ans avant aujourd'hui. */
function yearsAgo(years: number): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

function validDto(
  overrides: Partial<CreateEmployeeDto> = {},
): CreateEmployeeDto {
  return {
    lastName: 'Ben Salah',
    firstName: 'Mohamed',
    birthDate: yearsAgo(30),
    cin: '12345678',
    address: '12 rue de Carthage, Tunis',
    email: 'Mohamed.BenSalah@example.com',
    phone: '+21620123456',
    roleId: ID.role,
    hiredAt: yearsAgo(2),
    experienceId: ID.experience,
    contractTypeId: ID.contractType,
    companyId: ID.company,
    branchId: ID.branch,
    departmentId: ID.departmentA,
    teamId: ID.team,
    skillDomainId: ID.domain,
    skillCategoryIds: [ID.category],
    ...overrides,
  };
}

/** Forme (partielle) des données passées à employee.create, pour lire les appels du mock. */
interface CreatedEmployeeData extends Record<string, unknown> {
  birthDate: unknown;
  skillCategories: { create: unknown[] };
}

describe('EmployeesService', () => {
  let service: EmployeesService;
  const transactionMock = {
    user: { create: jest.fn(), update: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
    employee: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    interimLink: { deleteMany: jest.fn() },
    employeeHistory: { create: jest.fn(), deleteMany: jest.fn() },
    jobSheetAssignment: { deleteMany: jest.fn() },
    employeeSkillCategory: { deleteMany: jest.fn(), createMany: jest.fn() },
    employeeQualification: { deleteMany: jest.fn(), createMany: jest.fn() },
    salarySetting: { deleteMany: jest.fn() },
    leaveBalance: { createMany: jest.fn() },
    role: { findMany: jest.fn() },
    company: { updateMany: jest.fn(), update: jest.fn() },
    branch: { updateMany: jest.fn(), update: jest.fn() },
    department: { updateMany: jest.fn(), update: jest.fn() },
    team: { updateMany: jest.fn(), update: jest.fn() },
  };
  const reference = () => ({ findUnique: jest.fn() });
  const prismaMock = {
    // Aucun rôle ne donne accès à la configuration dans ces tests.
    rolePermission: { findMany: jest.fn() },
    employee: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    user: { findFirst: jest.fn() },
    role: { findUnique: jest.fn() },
    company: { findUnique: jest.fn(), findFirst: jest.fn() },
    branch: { findUnique: jest.fn(), findFirst: jest.fn() },
    department: { findUnique: jest.fn(), findFirst: jest.fn() },
    team: { findUnique: jest.fn(), findFirst: jest.fn() },
    skillCategory: { findMany: jest.fn() },
    degreeLevel: reference(),
    degreeName: reference(),
    institution: reference(),
    skillDomain: reference(),
    experience: reference(),
    contractType: reference(),
    qualification: reference(),
    employmentContract: { count: jest.fn() },
    employeeDocument: { count: jest.fn() },
    leaveRequest: { count: jest.fn() },
    leaveBalance: { count: jest.fn() },
    leaveType: { findMany: jest.fn() },
    leaveTypeCompanySetting: { findMany: jest.fn() },
    salarySetting: { count: jest.fn() },
    payrollEntry: { count: jest.fn() },
    $transaction: jest.fn(),
  };
  const usersServiceMock = { update: jest.fn(), deactivate: jest.fn() };

  /** Base cohérente : tout existe, rien n'est déjà pris. */
  function mockValidWorld() {
    prismaMock.user.findFirst.mockResolvedValue(null);
    prismaMock.employee.findFirst.mockResolvedValue(null);
    prismaMock.employee.findMany.mockResolvedValue([
      { employeeNumber: 'EMP-0007' },
    ]);
    prismaMock.employee.findUnique.mockResolvedValue(null);
    prismaMock.role.findUnique.mockResolvedValue({ id: ID.role });
    for (const delegate of [
      prismaMock.degreeLevel,
      prismaMock.degreeName,
      prismaMock.institution,
      prismaMock.skillDomain,
      prismaMock.experience,
      prismaMock.contractType,
      prismaMock.qualification,
    ]) {
      delegate.findUnique.mockResolvedValue({
        id: 'reference-id',
        isActive: true,
      });
    }
    prismaMock.company.findUnique.mockResolvedValue({ id: ID.company });
    prismaMock.branch.findUnique.mockResolvedValue({ companyId: ID.company });
    prismaMock.department.findUnique.mockResolvedValue({
      companyId: ID.company,
      branchId: ID.branch,
    });
    prismaMock.team.findUnique.mockResolvedValue({
      departmentId: ID.departmentA,
    });
    // Aucune responsabilité existante.
    prismaMock.company.findFirst.mockResolvedValue(null);
    prismaMock.branch.findFirst.mockResolvedValue(null);
    prismaMock.department.findFirst.mockResolvedValue(null);
    prismaMock.team.findFirst.mockResolvedValue(null);
    prismaMock.skillCategory.findMany.mockResolvedValue([
      { id: ID.category, skillDomainId: ID.domain, isActive: true },
    ]);
    prismaMock.$transaction.mockImplementation(
      (callback: (transaction: typeof transactionMock) => unknown) =>
        callback(transactionMock),
    );
    transactionMock.user.create.mockResolvedValue({ id: ID.user });
    transactionMock.role.findMany.mockResolvedValue([]);
    transactionMock.employee.create.mockResolvedValue({ id: 'employee-id' });
    transactionMock.employee.findUniqueOrThrow.mockResolvedValue({
      id: 'employee-id',
    });
  }

  beforeEach(async () => {
    jest.resetAllMocks();
    holdersOfMock.mockResolvedValue([]);
    syncMock.mockResolvedValue(undefined);
    prismaMock.rolePermission.findMany.mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmployeesService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: UsersService, useValue: usersServiceMock },
      ],
    }).compile();
    service = module.get(EmployeesService);
  });

  it('prevents an employee from reading another employee profile', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      userId: 'owner-id',
    });

    await expect(
      service.getProfile('employee-id', 'different-user-id', false),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('en lecture seule, montre la fiche sans les contrats ni documents non autorisés', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      userId: 'owner-id',
      contracts: [{ id: 'contract-1' }],
      documents: [{ id: 'document-1' }],
    });

    const profile = await service.getProfile('employee-id', 'reader-id', {
      all: true,
      contracts: true,
      documents: false,
    });

    expect(profile).toMatchObject({ id: 'employee-id' });
    expect(profile).toHaveProperty('contracts', [{ id: 'contract-1' }]);
    expect(profile).not.toHaveProperty('documents');
  });

  it('montre toujours à l’employé ses propres contrats et documents', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      userId: 'owner-id',
      contracts: [],
      documents: [],
    });

    const profile = await service.getProfile('employee-id', 'owner-id', false);

    expect(profile).toHaveProperty('contracts');
    expect(profile).toHaveProperty('documents');
  });

  it('rejects a document whose content does not match its PDF media type', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({ id: 'employee-id' });

    await expect(
      service.uploadDocument('employee-id', 'actor-id', {
        buffer: Buffer.from('not a PDF'),
        originalname: 'contract.pdf',
        mimetype: 'application/pdf',
        size: 9,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  describe('createEmployee', () => {
    beforeEach(mockValidWorld);

    it('creates the profile and its account with a generated username', async () => {
      const result = await service.createEmployee(validDto(), 'actor-id');

      expect(transactionMock.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: <unknown>expect.objectContaining({
            email: 'mohamed.bensalah@example.com',
            username: 'bensalah.mohamed',
            mustChangePassword: true,
            roles: { create: [{ role: { connect: { id: ID.role } } }] },
          }),
        }),
      );
      const employeeData = (
        transactionMock.employee.create.mock.calls[0] as [
          { data: CreatedEmployeeData },
        ]
      )[0].data;
      expect(employeeData).toEqual(
        expect.objectContaining({
          employeeNumber: 'EMP-0008',
          cin: '12345678',
          userId: ID.user,
          companyId: ID.company,
          branchId: ID.branch,
          departmentId: ID.departmentA,
          teamId: ID.team,
          experienceId: ID.experience,
          contractTypeId: ID.contractType,
        }),
      );
      expect(employeeData.birthDate).toBeInstanceOf(Date);
      expect(employeeData.skillCategories.create).toEqual([
        { skillCategoryId: ID.category },
      ]);
      expect(result.account.username).toBe('bensalah.mohamed');
      // Mot de passe initial identique pour tous les employés.
      expect(result.account.temporaryPassword).toBe('123456789123');
    });

    it('adds a suffix when the username is already taken', async () => {
      prismaMock.user.findFirst.mockImplementation(
        ({ where }: { where: { username?: string } }) =>
          Promise.resolve(
            where.username === 'bensalah.mohamed' ? { id: 'someone' } : null,
          ),
      );

      const result = await service.createEmployee(validDto(), 'actor-id');

      expect(result.account.username).toBe('bensalah.mohamed.2');
    });

    it('refuses a CIN that is already used', async () => {
      prismaMock.employee.findFirst.mockImplementation(
        ({ where }: { where: { cin?: string } }) =>
          Promise.resolve(where.cin ? { id: 'other-employee' } : null),
      );

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('Ce CIN est déjà utilisé');
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });

    it('reports every identifier already used, before the employee is saved', async () => {
      prismaMock.employee.findFirst.mockImplementation(
        ({ where }: { where: { cin?: string; phone?: string } }) =>
          Promise.resolve(where.cin || where.phone ? { id: 'other' } : null),
      );

      const result = await service.identityAvailability({
        cin: ' 12345678 ',
        email: 'Free@Example.com',
        phone: '22333444',
      });

      expect(result.conflicts).toEqual({
        cin: 'Ce CIN est déjà utilisé',
        phone: 'Ce numéro de téléphone est déjà utilisé',
      });
      expect(prismaMock.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { cin: '12345678' } }),
      );
      expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { email: 'free@example.com' } }),
      );
    });

    it('ignores the values of the employee being edited', async () => {
      prismaMock.employee.findUnique.mockResolvedValue({ userId: 'user-1' });

      await service.identityAvailability({
        cin: '12345678',
        username: 'ben.salah',
        employeeId: 'emp-1',
      });

      expect(prismaMock.employee.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { cin: '12345678', NOT: { id: 'emp-1' } },
        }),
      );
      expect(prismaMock.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { username: 'ben.salah', NOT: { id: 'user-1' } },
        }),
      );
    });

    it('refuses an email that already belongs to an account', async () => {
      prismaMock.user.findFirst.mockImplementation(
        ({ where }: { where: { email?: string } }) =>
          Promise.resolve(where.email ? { id: 'someone' } : null),
      );

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refuses an employee younger than 18', async () => {
      await expect(
        service.createEmployee(
          validDto({ birthDate: yearsAgo(17) }),
          'actor-id',
        ),
      ).rejects.toThrow('entre 18 et 70 ans');
    });

    it('refuses a hire date before the birth date', async () => {
      await expect(
        service.createEmployee(
          validDto({ birthDate: yearsAgo(30), hiredAt: yearsAgo(31) }),
          'actor-id',
        ),
      ).rejects.toThrow('postérieure à la date de naissance');
    });

    it('refuses a branch that belongs to another company', async () => {
      prismaMock.branch.findUnique.mockResolvedValue({
        companyId: ID.otherCompany,
      });

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('La branche doit appartenir à l’entreprise');
    });

    it('refuses a department from another company', async () => {
      prismaMock.department.findUnique.mockResolvedValue({
        companyId: ID.otherCompany,
        branchId: ID.branch,
      });

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('Le département doit appartenir à l’entreprise');
    });

    it('refuses a department from another branch', async () => {
      prismaMock.department.findUnique.mockResolvedValue({
        companyId: ID.company,
        branchId: ID.otherBranch,
      });

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('appartenir à la branche sélectionnée');
    });

    it('accepts a company without branch when the department has none', async () => {
      prismaMock.department.findUnique.mockResolvedValue({
        companyId: ID.company,
        branchId: null,
      });

      await service.createEmployee(validDto({ branchId: null }), 'actor-id');

      const employeeData = (
        transactionMock.employee.create.mock.calls[0] as [
          { data: CreatedEmployeeData },
        ]
      )[0].data;
      expect(employeeData).toEqual(
        expect.objectContaining({
          branchId: null,
          departmentId: ID.departmentA,
        }),
      );
    });

    it('rôle d’origine facultatif pour un responsable : compte créé sans rôle', async () => {
      await service.createEmployee(
        validDto({ roleId: undefined, ledTeamId: ID.team }),
        'actor-id',
      );

      const userData = (
        transactionMock.user.create.mock.calls[0] as [
          { data: Record<string, unknown> },
        ]
      )[0].data;
      expect(userData.roles).toBeUndefined();
      expect(transactionMock.team.update).toHaveBeenCalledWith({
        where: { id: ID.team },
        data: { leadEmployeeId: 'employee-id' },
      });
    });

    it('exige un poste pour un employé qui ne dirige rien', async () => {
      await expect(
        service.createEmployee(validDto({ roleId: undefined }), 'actor-id'),
      ).rejects.toThrow('Choisissez le poste de l’employé');
    });

    it('refuses a team from another department', async () => {
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.departmentB,
      });

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('L’équipe doit appartenir au département');
    });

    describe('soldes initiaux', () => {
      const annual = {
        id: 'type-annual',
        name: 'Congé annuel',
        companyId: null,
        tracksBalance: true,
        isActive: true,
      };
      beforeEach(() => {
        prismaMock.leaveType.findMany.mockResolvedValue([annual]);
        prismaMock.leaveTypeCompanySetting.findMany.mockResolvedValue([]);
      });

      it('enregistre la date d’initialisation et le solde de départ de l’année', async () => {
        await service.createEmployee(
          validDto({
            balanceStartDate: '2027-06-23',
            openingBalances: [{ leaveTypeId: 'type-annual', days: 5 }],
          }),
          'actor-id',
        );

        expect(transactionMock.employee.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              balanceStartDate: new Date('2027-06-23T00:00:00.000Z'),
            }) as unknown,
          }),
        );
        expect(transactionMock.leaveBalance.createMany).toHaveBeenCalledWith({
          data: [
            {
              employeeId: 'employee-id',
              leaveTypeId: 'type-annual',
              year: 2027,
              openingDays: 5,
              entitledDays: 5,
            },
          ],
        });
        expect(transactionMock.employeeHistory.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              description: expect.stringContaining(
                'soldes de congé initialisés au 23/06/2027',
              ) as unknown,
            }) as unknown,
          }),
        );
      });

      it('sans date d’initialisation : calcul depuis l’embauche, aucun solde créé', async () => {
        await service.createEmployee(validDto(), 'actor-id');

        expect(transactionMock.employee.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              balanceStartDate: null,
            }) as unknown,
          }),
        );
        expect(transactionMock.leaveBalance.createMany).not.toHaveBeenCalled();
      });

      it('refuse une date d’initialisation avant l’embauche', async () => {
        await expect(
          service.createEmployee(
            validDto({ balanceStartDate: '2000-01-01' }),
            'actor-id',
          ),
        ).rejects.toThrow('ne peut pas précéder la date d’embauche');
      });

      it('refuse des soldes sans date d’initialisation', async () => {
        await expect(
          service.createEmployee(
            validDto({
              openingBalances: [{ leaveTypeId: 'type-annual', days: 5 }],
            }),
            'actor-id',
          ),
        ).rejects.toThrow('date d’initialisation');
      });

      it('refuse un type d’une autre entreprise ou désactivé pour l’entreprise', async () => {
        const dto = validDto({
          balanceStartDate: '2027-06-23',
          openingBalances: [{ leaveTypeId: 'type-annual', days: 5 }],
        });
        prismaMock.leaveType.findMany.mockResolvedValue([
          { ...annual, companyId: 'other-company' },
        ]);
        await expect(service.createEmployee(dto, 'actor-id')).rejects.toThrow(
          'n’a pas de solde pour l’entreprise',
        );

        prismaMock.leaveType.findMany.mockResolvedValue([annual]);
        prismaMock.leaveTypeCompanySetting.findMany.mockResolvedValue([
          {
            leaveTypeId: 'type-annual',
            companyId: ID.company,
            name: 'Congé annuel',
            isActive: false,
          },
        ]);
        await expect(service.createEmployee(dto, 'actor-id')).rejects.toThrow(
          'n’a pas de solde pour l’entreprise',
        );
        expect(prismaMock.$transaction).not.toHaveBeenCalled();
      });

      it('refuse deux soldes pour le même type', async () => {
        await expect(
          service.createEmployee(
            validDto({
              balanceStartDate: '2027-06-23',
              openingBalances: [
                { leaveTypeId: 'type-annual', days: 5 },
                { leaveTypeId: 'type-annual', days: 2 },
              ],
            }),
            'actor-id',
          ),
        ).rejects.toThrow('Un seul solde initial par type');
      });
    });

    it('creates the employee without a team', async () => {
      await service.createEmployee(validDto({ teamId: null }), 'actor-id');

      const employeeData = (
        transactionMock.employee.create.mock.calls[0] as [
          { data: CreatedEmployeeData },
        ]
      )[0].data;
      expect(employeeData).toEqual(expect.objectContaining({ teamId: null }));
    });

    it('crée un chef d’équipe qui n’est pas membre de l’équipe', async () => {
      await service.createEmployee(
        validDto({ teamId: null, ledTeamId: ID.team }),
        'actor-id',
      );

      const employeeData = (
        transactionMock.employee.create.mock.calls[0] as [
          { data: CreatedEmployeeData },
        ]
      )[0].data;
      expect(employeeData.teamId).toBeNull();
      expect(transactionMock.team.update).toHaveBeenCalledWith({
        where: { id: ID.team },
        data: { leadEmployeeId: 'employee-id' },
      });
    });

    it('nomme un chef d’équipe en mode Remplacer et rétablit le chef remplacé', async () => {
      holdersOfMock.mockResolvedValue(['old-lead']);

      await service.createEmployee(
        validDto({ ledTeamId: ID.team, leadershipPermissionMode: 'REPLACE' }),
        'actor-id',
      );

      expect(holdersOfMock).toHaveBeenCalledWith(
        transactionMock,
        expect.objectContaining({ teamId: ID.team }),
      );
      expect(syncMock).toHaveBeenCalledWith(
        transactionMock,
        ['employee-id', 'old-lead'],
        { actorId: 'actor-id', modes: { 'employee-id': 'REPLACE' } },
      );
    });

    it('crée un membre d’équipe qui est aussi chef de département et directeur de branche', async () => {
      await service.createEmployee(
        validDto({
          directedBranchId: ID.branch,
          managedDepartmentId: ID.departmentA,
        }),
        'actor-id',
      );

      expect(transactionMock.branch.update).toHaveBeenCalledWith({
        where: { id: ID.branch },
        data: { directorEmployeeId: 'employee-id' },
      });
      expect(transactionMock.department.update).toHaveBeenCalledWith({
        where: { id: ID.departmentA },
        data: { managerEmployeeId: 'employee-id' },
      });
      expect(transactionMock.team.update).not.toHaveBeenCalled();
    });

    it('accepte un employé rattaché à l’entreprise seulement (département facultatif)', async () => {
      await service.createEmployee(
        validDto({
          departmentId: null,
          teamId: null,
          directedBranchId: ID.branch,
        }),
        'actor-id',
      );
      expect(transactionMock.branch.update).toHaveBeenCalled();

      await expect(
        service.createEmployee(
          validDto({ branchId: null, departmentId: null, teamId: null }),
          'actor-id',
        ),
      ).resolves.toBeDefined();
    });

    it('refuse une responsabilité hors du rattachement', async () => {
      await expect(
        service.createEmployee(
          validDto({ directedBranchId: ID.otherBranch }),
          'actor-id',
        ),
      ).rejects.toThrow('rattaché à cette branche');

      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.departmentA,
      });
      await expect(
        service.createEmployee(
          validDto({ teamId: ID.team, ledTeamId: ID.otherTeam }),
          'actor-id',
        ),
      ).rejects.toThrow('ne pas être membre d’une autre équipe');
    });

    it('refuses specialities from another domain', async () => {
      prismaMock.skillCategory.findMany.mockResolvedValue([
        { id: ID.category, skillDomainId: ID.otherDomain, isActive: true },
      ]);

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('appartenir au domaine sélectionné');
    });

    it('refuses an inactive reference value', async () => {
      prismaMock.experience.findUnique.mockResolvedValue({
        id: ID.experience,
        isActive: false,
      });

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('n’est plus disponible');
    });
  });

  describe('updateEmployee', () => {
    const existing = {
      id: 'employee-id',
      firstName: 'Mohamed',
      lastName: 'Ben Salah',
      email: 'old@example.com',
      cin: '12345678',
      phone: '20123456',
      status: 'ACTIVE',
      birthDate: new Date(`${yearsAgo(30)}T00:00:00.000Z`),
      hiredAt: new Date(`${yearsAgo(2)}T00:00:00.000Z`),
      companyId: ID.company,
      branchId: ID.branch,
      departmentId: ID.departmentA,
      teamId: ID.team,
      skillDomainId: ID.domain,
      experienceId: ID.experience,
      contractTypeId: ID.contractType,
      degreeLevelId: null,
      degreeNameId: null,
      institutionId: null,
      qualificationId: null,
      user: {
        id: ID.user,
        email: 'old@example.com',
        username: 'bensalah.mohamed',
        roles: [{ roleId: 'old-role' }],
      },
      skillCategories: [{ skillCategoryId: ID.category }],
    };

    beforeEach(() => {
      mockValidWorld();
      prismaMock.employee.findUnique.mockResolvedValue(existing);
    });

    it('refuses to empty a mandatory field', async () => {
      await expect(
        service.updateEmployee('employee-id', { cin: null }, 'actor-id'),
      ).rejects.toThrow('Le CIN est obligatoire');
    });

    it('keeps the login account in sync (email and role)', async () => {
      await service.updateEmployee(
        'employee-id',
        { email: 'new@example.com', roleId: ID.role },
        'actor-id',
      );

      expect(usersServiceMock.update).toHaveBeenCalledWith(
        ID.user,
        { email: 'new@example.com', roleIds: [ID.role] },
        'actor-id',
      );
      expect(transactionMock.employee.update).toHaveBeenCalled();
    });

    it('does not touch the account when nothing account-related changed', async () => {
      await service.updateEmployee(
        'employee-id',
        { address: 'Sfax' },
        'actor-id',
      );

      expect(usersServiceMock.update).not.toHaveBeenCalled();
    });

    it('moves the employee to another team of the same department', async () => {
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.departmentA,
      });

      await service.updateEmployee(
        'employee-id',
        { teamId: ID.otherTeam },
        'actor-id',
      );

      expect(transactionMock.employee.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: <unknown>expect.objectContaining({ teamId: ID.otherTeam }),
        }),
      );
    });

    it('retire la responsabilité d’équipe quand le chef rejoint une autre équipe', async () => {
      prismaMock.team.findFirst.mockResolvedValue({ id: ID.team });
      prismaMock.team.findUnique.mockResolvedValue({
        departmentId: ID.departmentA,
      });

      await service.updateEmployee(
        'employee-id',
        { teamId: ID.otherTeam },
        'actor-id',
      );

      expect(transactionMock.team.updateMany).toHaveBeenCalledWith({
        where: { leadEmployeeId: 'employee-id' },
        data: { leadEmployeeId: null },
      });
      expect(transactionMock.team.update).not.toHaveBeenCalled();
      // Il ne dirige plus : son rôle d'origine est rétabli.
      expect(syncMock).toHaveBeenCalledWith(
        transactionMock,
        ['employee-id'],
        expect.objectContaining({ actorId: 'actor-id' }),
      );
    });

    it('nomme le chef de son département sans autre changement', async () => {
      await service.updateEmployee(
        'employee-id',
        { managedDepartmentId: ID.departmentA },
        'actor-id',
      );

      expect(transactionMock.department.update).toHaveBeenCalledWith({
        where: { id: ID.departmentA },
        data: { managerEmployeeId: 'employee-id' },
      });
    });

    it('nomme le chef de département en remplaçant l’ancien, mode Fusionner transmis', async () => {
      holdersOfMock.mockResolvedValue(['old-manager']);

      await service.updateEmployee(
        'employee-id',
        {
          managedDepartmentId: ID.departmentA,
          leadershipPermissionMode: 'MERGE',
        },
        'actor-id',
      );

      expect(syncMock).toHaveBeenCalledWith(
        transactionMock,
        ['employee-id', 'old-manager'],
        {
          actorId: 'actor-id',
          modes: { 'employee-id': 'MERGE' },
          refreshBackup: [],
        },
      );
    });

    it('refuses to move to a department of another branch', async () => {
      prismaMock.department.findUnique.mockResolvedValue({
        companyId: ID.company,
        branchId: ID.otherBranch,
      });

      await expect(
        service.updateEmployee(
          'employee-id',
          { departmentId: ID.departmentB },
          'actor-id',
        ),
      ).rejects.toThrow('appartenir à la branche sélectionnée');
    });

    it('records the change of position (role) in the history', async () => {
      transactionMock.role.findMany.mockResolvedValue([
        { id: 'old-role', name: 'Développeur' },
        { id: ID.role, name: 'Directeur technique' },
      ]);

      await service.updateEmployee(
        'employee-id',
        { roleId: ID.role },
        'actor-id',
      );

      expect(transactionMock.employeeHistory.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: 'POSITION_CHANGED',
          description:
            'Changement de poste : Développeur → Directeur technique',
        }) as unknown,
      });
    });

    it('creates the missing account of an older profile once a role is chosen', async () => {
      prismaMock.employee.findUnique.mockResolvedValue({
        ...existing,
        user: null,
      });

      const result = await service.updateEmployee(
        'employee-id',
        { roleId: ID.role },
        'actor-id',
      );

      expect(transactionMock.user.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: <unknown>expect.objectContaining({
            email: 'old@example.com',
            username: 'bensalah.mohamed',
          }),
        }),
      );
      expect(result).toEqual(
        expect.objectContaining({
          account: <unknown>(
            expect.objectContaining({ username: 'bensalah.mohamed' })
          ),
        }),
      );
    });
  });

  it('suggests the next free username', async () => {
    prismaMock.user.findFirst.mockImplementation(
      ({ where }: { where: { username?: string } }) =>
        Promise.resolve(
          where.username === 'trabelsi.sana' ? { id: 'someone' } : null,
        ),
    );

    await expect(service.suggestUsername('Sana', 'Trabelsi')).resolves.toEqual({
      username: 'trabelsi.sana.2',
    });
  });

  it('refuses to delete an employee with linked leave records', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      userId: null,
    });
    prismaMock.employmentContract.count.mockResolvedValue(0);
    prismaMock.employeeDocument.count.mockResolvedValue(0);
    prismaMock.leaveRequest.count.mockResolvedValue(1);
    prismaMock.leaveBalance.count.mockResolvedValue(0);
    prismaMock.salarySetting.count.mockResolvedValue(0);
    prismaMock.payrollEntry.count.mockResolvedValue(0);

    await expect(
      service.deleteEmployee('employee-id', 'actor-id'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to delete an employee with payroll history', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      userId: null,
    });
    prismaMock.employmentContract.count.mockResolvedValue(0);
    prismaMock.employeeDocument.count.mockResolvedValue(0);
    prismaMock.leaveRequest.count.mockResolvedValue(0);
    prismaMock.leaveBalance.count.mockResolvedValue(0);
    prismaMock.salarySetting.count.mockResolvedValue(0);
    prismaMock.payrollEntry.count.mockResolvedValue(1);

    await expect(
      service.deleteEmployee('employee-id', 'actor-id'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('deactivates the login account when a profile is deleted', async () => {
    mockValidWorld();
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      userId: ID.user,
    });
    for (const counter of [
      prismaMock.employmentContract,
      prismaMock.employeeDocument,
      prismaMock.leaveRequest,
      prismaMock.leaveBalance,
      prismaMock.salarySetting,
      prismaMock.payrollEntry,
    ]) {
      counter.count.mockResolvedValue(0);
    }

    await service.deleteEmployee('employee-id', 'actor-id');

    expect(usersServiceMock.deactivate).toHaveBeenCalledWith(
      ID.user,
      'actor-id',
    );
    // Ses binômes d'intérim disparaissent aussi du profil de ses collègues.
    expect(transactionMock.interimLink.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [{ employeeAId: 'employee-id' }, { employeeBId: 'employee-id' }],
      },
    });
  });

  describe('resetPassword', () => {
    it('restores the initial password and forces a change at next login', async () => {
      mockValidWorld();
      prismaMock.employee.findUnique.mockResolvedValue({
        id: 'employee-id',
        userId: ID.user,
      });

      const result = await service.resetPassword('employee-id', 'actor-id');

      expect(result.temporaryPassword).toBe('123456789123');
      expect(transactionMock.user.update).toHaveBeenCalledWith({
        where: { id: ID.user },
        data: expect.objectContaining({ mustChangePassword: true }) as unknown,
      });
      expect(transactionMock.refreshToken.updateMany).toHaveBeenCalled();
    });

    it('refuses a profile without login account', async () => {
      prismaMock.employee.findUnique.mockResolvedValue({
        id: 'employee-id',
        userId: null,
      });

      await expect(
        service.resetPassword('employee-id', 'actor-id'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
