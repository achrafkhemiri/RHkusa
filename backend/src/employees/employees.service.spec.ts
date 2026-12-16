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

const ID = {
  role: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a01',
  experience: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a02',
  contractType: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a03',
  position: '0b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a04',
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
    positionId: ID.position,
    branchId: ID.branch,
    departmentIds: [ID.departmentA, ID.departmentB],
    primaryDepartmentId: ID.departmentB,
    skillDomainId: ID.domain,
    skillCategoryIds: [ID.category],
    ...overrides,
  };
}

/** Forme (partielle) des données passées à employee.create, pour lire les appels du mock. */
interface CreatedEmployeeData extends Record<string, unknown> {
  birthDate: unknown;
  departments: { create: unknown[] };
  skillCategories: { create: unknown[] };
}

describe('EmployeesService', () => {
  let service: EmployeesService;
  const transactionMock = {
    user: { create: jest.fn() },
    employee: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    employeeHistory: { create: jest.fn(), deleteMany: jest.fn() },
    employeeDepartment: { deleteMany: jest.fn(), createMany: jest.fn() },
    employeeSkillCategory: { deleteMany: jest.fn(), createMany: jest.fn() },
    position: { findMany: jest.fn() },
  };
  const reference = () => ({ findUnique: jest.fn() });
  const prismaMock = {
    employee: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    user: { findFirst: jest.fn() },
    role: { findUnique: jest.fn() },
    position: { findUnique: jest.fn() },
    branch: { findUnique: jest.fn() },
    department: { findMany: jest.fn() },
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
    prismaMock.branch.findUnique.mockResolvedValue({ id: ID.branch });
    prismaMock.department.findMany.mockResolvedValue([
      { id: ID.departmentA, branchId: ID.branch },
      { id: ID.departmentB, branchId: ID.branch },
    ]);
    prismaMock.position.findUnique.mockResolvedValue({
      id: ID.position,
      departmentId: ID.departmentA,
    });
    prismaMock.skillCategory.findMany.mockResolvedValue([
      { id: ID.category, skillDomainId: ID.domain, isActive: true },
    ]);
    prismaMock.$transaction.mockImplementation(
      (callback: (transaction: typeof transactionMock) => unknown) =>
        callback(transactionMock),
    );
    transactionMock.user.create.mockResolvedValue({ id: ID.user });
    transactionMock.employee.create.mockResolvedValue({ id: 'employee-id' });
    transactionMock.employee.findUniqueOrThrow.mockResolvedValue({
      id: 'employee-id',
    });
  }

  beforeEach(async () => {
    jest.resetAllMocks();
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
          branchId: ID.branch,
          experienceId: ID.experience,
          contractTypeId: ID.contractType,
          positionId: ID.position,
        }),
      );
      expect(employeeData.birthDate).toBeInstanceOf(Date);
      expect(employeeData.departments.create).toEqual([
        { departmentId: ID.departmentA, isPrimary: false },
        { departmentId: ID.departmentB, isPrimary: true },
      ]);
      expect(employeeData.skillCategories.create).toEqual([
        { skillCategoryId: ID.category },
      ]);
      expect(result.account.username).toBe('bensalah.mohamed');
      expect(result.account.temporaryPassword.length).toBeGreaterThanOrEqual(
        12,
      );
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

    it('marks the first department as primary when none is chosen', async () => {
      await service.createEmployee(
        validDto({ primaryDepartmentId: undefined }),
        'actor-id',
      );

      const employeeData = (
        transactionMock.employee.create.mock.calls[0] as [
          { data: CreatedEmployeeData },
        ]
      )[0].data;
      expect(employeeData.departments.create[0]).toEqual({
        departmentId: ID.departmentA,
        isPrimary: true,
      });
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

    it('refuses departments from another branch', async () => {
      prismaMock.department.findMany.mockResolvedValue([
        { id: ID.departmentA, branchId: ID.branch },
        { id: ID.departmentB, branchId: ID.otherBranch },
      ]);

      await expect(
        service.createEmployee(validDto(), 'actor-id'),
      ).rejects.toThrow('appartenir à la branche sélectionnée');
    });

    it('refuses a primary department that is not selected', async () => {
      prismaMock.department.findMany.mockResolvedValue([
        { id: ID.departmentA, branchId: ID.branch },
      ]);

      await expect(
        service.createEmployee(
          validDto({
            departmentIds: [ID.departmentA],
            primaryDepartmentId: ID.departmentB,
          }),
          'actor-id',
        ),
      ).rejects.toThrow('département principal');
    });

    it('refuses a position outside the selected departments', async () => {
      prismaMock.department.findMany.mockResolvedValue([
        { id: ID.departmentB, branchId: ID.branch },
      ]);

      await expect(
        service.createEmployee(
          validDto({
            departmentIds: [ID.departmentB],
            primaryDepartmentId: ID.departmentB,
          }),
          'actor-id',
        ),
      ).rejects.toThrow('Le poste doit appartenir');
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
      positionId: ID.position,
      branchId: ID.branch,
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
      departments: [{ departmentId: ID.departmentA, isPrimary: true }],
      skillCategories: [{ skillCategoryId: ID.category }],
    };

    beforeEach(() => {
      mockValidWorld();
      prismaMock.employee.findUnique.mockResolvedValue(existing);
      prismaMock.department.findMany.mockResolvedValue([
        { id: ID.departmentA, branchId: ID.branch },
      ]);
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

    it('replaces department assignments when they are sent', async () => {
      await service.updateEmployee(
        'employee-id',
        { departmentIds: [ID.departmentA] },
        'actor-id',
      );

      expect(
        transactionMock.employeeDepartment.deleteMany,
      ).toHaveBeenCalledWith({
        where: { employeeId: 'employee-id' },
      });
      expect(
        transactionMock.employeeDepartment.createMany,
      ).toHaveBeenCalledWith({
        data: [
          {
            employeeId: 'employee-id',
            departmentId: ID.departmentA,
            isPrimary: true,
          },
        ],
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
    expect(transactionMock.employeeDepartment.deleteMany).toHaveBeenCalled();
  });
});
