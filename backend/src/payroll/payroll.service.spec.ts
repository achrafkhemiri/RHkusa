import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { PayrollLineType } from './dto/payroll.dto';
import { PayrollService } from './payroll.service';

describe('PayrollService', () => {
  let service: PayrollService;
  const prismaMock = {
    employee: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    salarySetting: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
    payrollPeriod: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    payrollEntry: {
      count: jest.fn(),
      createMany: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    payrollItem: {
      create: jest.fn(),
      createMany: jest.fn(),
      findFirst: jest.fn(),
      delete: jest.fn(),
    },
    absenceRequest: {
      findMany: jest.fn(),
    },
    workSchedule: {
      findMany: jest.fn(),
    },
    publicHoliday: {
      findMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.absenceRequest.findMany.mockResolvedValue([]);
    prismaMock.workSchedule.findMany.mockResolvedValue([]);
    prismaMock.publicHoliday.findMany.mockResolvedValue([]);
    prismaMock.$transaction.mockImplementation(
      (callback: (transaction: typeof prismaMock) => Promise<unknown>) =>
        callback(prismaMock),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PayrollService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(PayrollService);
  });

  it('stores TND salary settings as exact millimes', async () => {
    let capturedData:
      | {
          employeeId: string;
          monthlyGrossSalaryMillimes: number;
          effectiveFrom: Date;
          createdById: string;
        }
      | undefined;
    prismaMock.employee.findUnique.mockResolvedValue({ id: 'employee-id' });
    prismaMock.salarySetting.create.mockImplementation(
      (args: { data: NonNullable<typeof capturedData> }) => {
        capturedData = args.data;
        return Promise.resolve({
          id: 'setting-id',
          employeeId: 'employee-id',
          monthlyGrossSalaryMillimes: 1234567,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          createdAt: new Date('2025-12-01T00:00:00.000Z'),
          employee: {
            id: 'employee-id',
            employeeNumber: 'EMP-001',
            firstName: 'Amine',
            lastName: 'Exemple',
          },
        });
      },
    );

    const result = await service.createSalarySetting(
      {
        employeeId: 'employee-id',
        monthlyGrossSalary: 1234.567,
        effectiveFrom: '2026-01-01',
      },
      'hr-user-id',
    );

    expect(capturedData).toEqual({
      employeeId: 'employee-id',
      monthlyGrossSalaryMillimes: 1234567,
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      createdById: 'hr-user-id',
    });
    expect(result.monthlyGrossSalary).toBe(1234.567);
  });

  it('creates monthly payroll entries from the latest effective salary', async () => {
    let createdEntries:
      | {
          periodId: string;
          employeeId: string;
          baseSalaryMillimes: number;
          grossSalaryMillimes: number;
          netSalaryMillimes: number;
        }[]
      | undefined;
    const period = {
      id: 'period-id',
      year: 2026,
      month: 1,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-01-31T23:59:59.999Z'),
      status: 'OPEN',
    };
    prismaMock.payrollPeriod.findUnique
      .mockResolvedValueOnce(period)
      .mockResolvedValueOnce({ ...period, entries: [] });
    prismaMock.payrollEntry.count.mockResolvedValue(0);
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'employee-id',
        employeeNumber: 'EMP-001',
        firstName: 'Amine',
        lastName: 'Exemple',
        hiredAt: new Date('2024-01-01T00:00:00.000Z'),
      },
    ]);
    prismaMock.salarySetting.findMany.mockResolvedValue([
      {
        employeeId: 'employee-id',
        monthlyGrossSalaryMillimes: 3001234,
      },
    ]);
    prismaMock.payrollEntry.createMany.mockImplementation(
      (args: { data: NonNullable<typeof createdEntries> }) => {
        createdEntries = args.data;
        return Promise.resolve({ count: 1 });
      },
    );
    prismaMock.payrollPeriod.updateMany.mockResolvedValue({ count: 1 });

    await service.calculatePeriod('period-id');

    expect(createdEntries).toEqual([
      {
        periodId: 'period-id',
        employeeId: 'employee-id',
        baseSalaryMillimes: 3001234,
        grossSalaryMillimes: 3001234,
        netSalaryMillimes: 3001234,
      },
    ]);
    expect(prismaMock.payrollPeriod.updateMany).toHaveBeenCalled();
  });

  it('retient sur la paie les absences approuvées avec retenue (taux horaire du mois)', async () => {
    prismaMock.payrollPeriod.findUnique.mockResolvedValue({
      id: 'period-id',
      startDate: new Date('2027-01-01T00:00:00.000Z'),
      endDate: new Date('2027-01-31T23:59:59.999Z'),
      status: 'OPEN',
    });
    prismaMock.payrollEntry.count.mockResolvedValue(0);
    prismaMock.employee.findMany.mockResolvedValue([
      { id: 'employee-id', employeeNumber: 'EMP-001', hiredAt: null },
    ]);
    prismaMock.salarySetting.findMany.mockResolvedValue([
      { employeeId: 'employee-id', monthlyGrossSalaryMillimes: 2080000 },
    ]);
    prismaMock.absenceRequest.findMany.mockResolvedValue([
      {
        employeeId: 'employee-id',
        date: new Date('2027-01-12T00:00:00.000Z'),
        durationMinutes: 120,
        reviewerId: 'hr-user',
        employee: { companyId: null, workScheduleId: null },
      },
    ]);
    prismaMock.payrollEntry.createMany.mockResolvedValue({ count: 1 });
    prismaMock.payrollEntry.findMany.mockResolvedValue([
      { id: 'entry-id', employeeId: 'employee-id' },
    ]);
    prismaMock.payrollPeriod.updateMany.mockResolvedValue({ count: 1 });
    jest
      .spyOn(service, 'getPeriod')
      .mockResolvedValue({} as Awaited<ReturnType<typeof service.getPeriod>>);

    await service.calculatePeriod('period-id');

    // Sans horaire : 48 h × 52 / 12 = 208 h par mois ; 2 h de 2 080 TND = 20 TND.
    expect(prismaMock.payrollEntry.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          deductionsMillimes: 20000,
          netSalaryMillimes: 2060000,
        }),
      ],
    });
    expect(prismaMock.payrollItem.createMany).toHaveBeenCalledWith({
      data: [
        {
          entryId: 'entry-id',
          type: 'DEDUCTION',
          label: 'Absence du 12/01/2027 (2 h)',
          amountMillimes: 20000,
          createdById: 'hr-user',
        },
      ],
    });
  });

  it('does not partially calculate a period when an active employee lacks a salary', async () => {
    prismaMock.payrollPeriod.findUnique.mockResolvedValue({
      id: 'period-id',
      year: 2026,
      month: 1,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
      endDate: new Date('2026-01-31T23:59:59.999Z'),
      status: 'OPEN',
    });
    prismaMock.payrollEntry.count.mockResolvedValue(0);
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'employee-id',
        employeeNumber: 'EMP-001',
        firstName: 'Amine',
        lastName: 'Exemple',
        hiredAt: null,
      },
    ]);
    prismaMock.salarySetting.findMany.mockResolvedValue([]);

    await expect(service.calculatePeriod('period-id')).rejects.toThrow(
      'Add a salary setting effective before this period for: EMP-001',
    );
    expect(prismaMock.payrollEntry.createMany).not.toHaveBeenCalled();
  });

  it('rejects a deduction that would make net pay negative', async () => {
    prismaMock.payrollPeriod.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.payrollEntry.findUnique.mockResolvedValue({
      id: 'entry-id',
      periodId: 'period-id',
      baseSalaryMillimes: 1000000,
      items: [],
    });

    await expect(
      service.addItem('entry-id', 'hr-user-id', {
        type: PayrollLineType.DEDUCTION,
        label: 'Retenue',
        amount: 1000.001,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.payrollItem.create).not.toHaveBeenCalled();
    expect(prismaMock.payrollEntry.update).not.toHaveBeenCalled();
  });

  it('generates a valid PDF only from a validated payroll entry', async () => {
    prismaMock.payrollEntry.findUnique.mockResolvedValue({
      id: 'entry-id',
      baseSalaryMillimes: 1234500,
      otherEarningsMillimes: 0,
      grossSalaryMillimes: 1234500,
      deductionsMillimes: 0,
      netSalaryMillimes: 1234500,
      employee: {
        id: 'employee-id',
        employeeNumber: 'EMP-001',
        firstName: 'Amine',
        lastName: 'Exemple',
      },
      period: {
        year: 2026,
        month: 1,
        status: 'VALIDATED',
        validatedAt: new Date('2026-02-01T00:00:00.000Z'),
      },
      items: [],
    });

    const result = await service.generatePayslip('entry-id');

    expect(result.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(result.filename).toBe('bulletin-EMP-001-2026-01.pdf');
  });
});
