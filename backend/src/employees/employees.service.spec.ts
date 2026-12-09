import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { EmployeesService } from './employees.service';

describe('EmployeesService', () => {
  let service: EmployeesService;
  const prismaMock = {
    employee: {
      findUnique: jest.fn(),
    },
    position: {
      findUnique: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    employmentContract: {
      count: jest.fn(),
    },
    employeeDocument: {
      count: jest.fn(),
    },
    leaveRequest: {
      count: jest.fn(),
    },
    leaveBalance: {
      count: jest.fn(),
    },
    salarySetting: {
      count: jest.fn(),
    },
    payrollEntry: {
      count: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EmployeesService,
        { provide: PrismaService, useValue: prismaMock },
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

  it('refuses to delete an employee with linked leave records', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({ id: 'employee-id' });
    prismaMock.employmentContract.count.mockResolvedValue(0);
    prismaMock.employeeDocument.count.mockResolvedValue(0);
    prismaMock.leaveRequest.count.mockResolvedValue(1);
    prismaMock.leaveBalance.count.mockResolvedValue(0);
    prismaMock.salarySetting.count.mockResolvedValue(0);
    prismaMock.payrollEntry.count.mockResolvedValue(0);

    await expect(service.deleteEmployee('employee-id')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('refuses to delete an employee with payroll history', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({ id: 'employee-id' });
    prismaMock.employmentContract.count.mockResolvedValue(0);
    prismaMock.employeeDocument.count.mockResolvedValue(0);
    prismaMock.leaveRequest.count.mockResolvedValue(0);
    prismaMock.leaveBalance.count.mockResolvedValue(0);
    prismaMock.salarySetting.count.mockResolvedValue(0);
    prismaMock.payrollEntry.count.mockResolvedValue(1);

    await expect(service.deleteEmployee('employee-id')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });
});
