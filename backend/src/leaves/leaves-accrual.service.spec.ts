import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LeaveAccrualMethod } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { LeavesService } from './leaves.service';
import { WorkCalendarService } from '../configuration/work-calendar.service';
import { countWorkingDays } from '../configuration/working-calendar';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';

/** Workflows réels (fonctions pures) sans base : circuit par défaut, RH seuls. */
const workflowsMock = {
  stepsOf: (request: { approvalSteps?: ApprovalStepState[] | null }) =>
    request.approvalSteps?.length ? request.approvalSteps : legacySteps(),
  startFlow: () => Promise.resolve(legacySteps()),
  notifyApprovers: jest.fn(),
};

/** Calendrier par défaut (lundi–vendredi, sans jour férié) pour ces tests. */
const workCalendarMock = {
  countWorkingDays: (startDate: Date, endDate: Date) =>
    Promise.resolve(countWorkingDays(startDate, endDate, [], [])),
};

const TODAY = new Date('2026-12-16T09:00:00.000Z');

const annualType = {
  id: 'type-annual',
  code: 'ANNUAL',
  tracksBalance: true,
  isActive: true,
  accrualMethod: LeaveAccrualMethod.MONTHLY,
  accrualDays: 1.5,
  accrueAtPeriodStart: true,
  prorateOnHire: true,
  maxDaysPerYear: null,
  carryOverMaxDays: 5,
};

function balance(overrides: Record<string, unknown>) {
  return {
    id: 'balance-2026',
    employeeId: 'emp-1',
    leaveTypeId: 'type-annual',
    year: 2026,
    entitledDays: 0,
    accruedDays: 0,
    carriedOverDays: 0,
    adjustmentDays: 0,
    usedDays: 0,
    ...overrides,
  };
}

describe('LeavesService — calcul automatique des soldes', () => {
  let service: LeavesService;
  const prismaMock = {
    leaveType: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    leaveTypeCompanySetting: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    company: { findMany: jest.fn().mockResolvedValue([]) },
    employee: { findMany: jest.fn(), findUnique: jest.fn() },
    leaveBalance: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    jest
      .spyOn(LeavesService.prototype as unknown as { now: () => Date }, 'now')
      .mockReturnValue(TODAY);
    prismaMock.leaveType.findMany.mockResolvedValue([annualType]);
    prismaMock.leaveTypeCompanySetting.findMany.mockResolvedValue([]);
    prismaMock.employee.findMany.mockResolvedValue([
      { id: 'emp-1', hiredAt: new Date('2025-01-10T00:00:00.000Z') },
    ]);
    prismaMock.leaveBalance.update.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(balance({ year: 2025, ...data })),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeavesService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: {} },
        { provide: WorkCalendarService, useValue: workCalendarMock },
        { provide: WorkflowsService, useValue: workflowsMock },
      ],
    }).compile();
    service = module.get(LeavesService);
  });

  afterEach(() => jest.restoreAllMocks());

  it('solde initial : 5 j saisis au 23/06 + juillet à décembre calculés, sans report antérieur', async () => {
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        hiredAt: new Date('2025-01-10T00:00:00.000Z'),
        balanceStartDate: new Date('2026-06-23T00:00:00.000Z'),
      },
    ]);
    prismaMock.leaveBalance.findMany.mockResolvedValue([
      // Ancien solde 2025 : ignoré, le solde initial couvre le reliquat.
      balance({ id: 'balance-2025', year: 2025, entitledDays: 18 }),
      balance({ openingDays: 5, entitledDays: 5 }),
    ]);

    await service.syncAccruedBalances(2026);

    expect(prismaMock.leaveBalance.update).toHaveBeenCalledTimes(1);
    expect(prismaMock.leaveBalance.update).toHaveBeenCalledWith({
      where: { id: 'balance-2026' },
      data: { accruedDays: 9, carriedOverDays: 0, entitledDays: 14 },
    });
  });

  it('crée le solde manquant : 12 mois × 1,5 = 18 jours', async () => {
    prismaMock.leaveBalance.findMany.mockResolvedValue([]);

    await service.syncAccruedBalances(2026);

    expect(prismaMock.leaveBalance.create).toHaveBeenCalledWith({
      data: {
        employeeId: 'emp-1',
        leaveTypeId: 'type-annual',
        year: 2026,
        accruedDays: 18,
        carriedOverDays: 0,
        entitledDays: 18,
      },
    });
  });

  it('applique la personnalisation de l’entreprise à ses seuls employés (2 j / mois)', async () => {
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        companyId: 'co-a',
        hiredAt: new Date('2025-01-10T00:00:00.000Z'),
      },
      {
        id: 'emp-2',
        companyId: 'co-b',
        hiredAt: new Date('2025-01-10T00:00:00.000Z'),
      },
    ]);
    prismaMock.leaveBalance.findMany.mockResolvedValue([]);
    prismaMock.leaveTypeCompanySetting.findMany.mockResolvedValue([
      {
        ...annualType,
        leaveTypeId: 'type-annual',
        companyId: 'co-a',
        name: 'Congé annuel A',
        description: null,
        isPaid: true,
        accrualDays: 2,
        balanceDeadlineDay: null,
        balanceDeadlineMonth: null,
        reminderDaysBefore: null,
      },
    ]);

    await service.syncAccruedBalances(2026);

    const created = prismaMock.leaveBalance.create.mock.calls.map(
      ([arg]: [{ data: { employeeId: string; accruedDays: number } }]) => [
        arg.data.employeeId,
        arg.data.accruedDays,
      ],
    );
    expect(created).toEqual(
      expect.arrayContaining([
        ['emp-1', 24],
        ['emp-2', 18],
      ]),
    );
  });

  it('une entreprise qui désactive un type commun ne reçoit plus de solde', async () => {
    prismaMock.employee.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        companyId: 'co-a',
        hiredAt: new Date('2025-01-10T00:00:00.000Z'),
      },
    ]);
    prismaMock.leaveBalance.findMany.mockResolvedValue([]);
    prismaMock.leaveTypeCompanySetting.findMany.mockResolvedValue([
      {
        ...annualType,
        leaveTypeId: 'type-annual',
        companyId: 'co-a',
        name: 'Congé annuel',
        description: null,
        isPaid: true,
        isActive: false,
      },
    ]);

    await service.syncAccruedBalances(2026);

    expect(prismaMock.leaveBalance.create).not.toHaveBeenCalled();
  });

  it('ajoute le report de l’an dernier (max 5) et garde l’ajustement RH', async () => {
    prismaMock.leaveBalance.findMany.mockResolvedValue([
      balance({
        id: 'balance-2025',
        year: 2025,
        accruedDays: 18,
        entitledDays: 18,
        usedDays: 10,
      }),
      balance({ accruedDays: 12, entitledDays: 14, adjustmentDays: 2 }),
    ]);

    await service.syncAccruedBalances(2026);

    expect(prismaMock.leaveBalance.update).toHaveBeenCalledWith({
      where: { id: 'balance-2026' },
      data: { accruedDays: 18, carriedOverDays: 5, entitledDays: 25 },
    });
  });

  it('n’écrit rien quand le solde est déjà à jour', async () => {
    prismaMock.leaveBalance.findMany.mockResolvedValue([
      balance({ accruedDays: 18, entitledDays: 18 }),
    ]);

    await service.syncAccruedBalances(2026);

    expect(prismaMock.leaveBalance.update).not.toHaveBeenCalled();
    expect(prismaMock.leaveBalance.create).not.toHaveBeenCalled();
  });

  it('ignore les années au-delà de l’année suivante et les types manuels', async () => {
    await service.syncAccruedBalances(2028);
    expect(prismaMock.leaveType.findMany).not.toHaveBeenCalled();

    prismaMock.leaveType.findMany.mockResolvedValue([]);
    await service.syncAccruedBalances(2026);
    expect(prismaMock.employee.findMany).not.toHaveBeenCalled();
  });

  it('année suivante : crée le droit fixe des types manuels, pas les calculs automatiques', async () => {
    const maternity = {
      ...annualType,
      id: 'type-maternity',
      accrualMethod: LeaveAccrualMethod.MANUAL,
      accrualDays: 90,
    };
    prismaMock.leaveType.findMany.mockResolvedValueOnce([maternity]);
    prismaMock.leaveBalance.findMany.mockResolvedValue([]);

    await service.syncAccruedBalances(2027);

    expect(prismaMock.leaveBalance.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.leaveBalance.create).toHaveBeenCalledWith({
      data: {
        employeeId: 'emp-1',
        leaveTypeId: 'type-maternity',
        year: 2027,
        entitledDays: 90,
        adjustmentDays: 90,
      },
    });
    // Une seule recherche de types : celle des types manuels.
    expect(prismaMock.leaveType.findMany).toHaveBeenCalledTimes(1);
  });

  it('une saisie RH sur un type automatique devient un ajustement', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'emp-1',
      status: 'ACTIVE',
    });
    prismaMock.leaveType.findUnique.mockResolvedValue(annualType);
    prismaMock.leaveBalance.findMany.mockResolvedValue([
      balance({ accruedDays: 18, entitledDays: 18 }),
    ]);
    prismaMock.leaveBalance.findUnique.mockResolvedValue(
      balance({ accruedDays: 18, entitledDays: 18 }),
    );
    prismaMock.leaveBalance.updateMany.mockResolvedValue({ count: 1 });

    await service.setBalance({
      employeeId: 'emp-1',
      leaveTypeId: 'type-annual',
      year: 2026,
      entitledDays: 20.5,
    });

    expect(prismaMock.leaveBalance.updateMany).toHaveBeenCalledWith({
      where: { id: 'balance-2026', usedDays: { lte: 20.5 } },
      data: { entitledDays: 20.5, adjustmentDays: 2.5 },
    });
  });

  describe('règles des types', () => {
    it('refuse un calcul automatique sans jours ou sur un type sans solde', async () => {
      await expect(
        service.createType({
          name: 'Test',
          isPaid: true,
          tracksBalance: true,
          accrualMethod: LeaveAccrualMethod.MONTHLY,
          accrualDays: 0,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.createType({
          name: 'Test',
          isPaid: false,
          tracksBalance: false,
          accrualMethod: LeaveAccrualMethod.ANNUAL,
          accrualDays: 3,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.createType({
          name: 'Test',
          isPaid: true,
          tracksBalance: true,
          accrualMethod: LeaveAccrualMethod.MONTHLY,
          accrualDays: 40,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prismaMock.leaveType.create).not.toHaveBeenCalled();
    });

    it('crée un type maladie à 3 jours par an, avec le code suivant', async () => {
      prismaMock.leaveType.findMany.mockResolvedValue([
        { code: 'CONG-001' },
        { code: 'CONG-007' },
      ]);
      prismaMock.leaveType.create.mockResolvedValue({ id: 'type-sick' });

      await service.createType({
        name: ' Maladie ',
        isPaid: true,
        tracksBalance: true,
        accrualMethod: LeaveAccrualMethod.ANNUAL,
        accrualDays: 3,
      });

      expect(prismaMock.leaveType.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          code: 'CONG-008',
          name: 'Maladie',
          accrualMethod: LeaveAccrualMethod.ANNUAL,
          accrualDays: 3,
        }) as unknown,
      });
    });

    it('passage manuel → mensuel : les droits saisis à la main sont remplacés', async () => {
      prismaMock.leaveType.findUnique.mockResolvedValue({
        ...annualType,
        accrualMethod: LeaveAccrualMethod.MANUAL,
        accrualDays: 0,
      });
      prismaMock.leaveType.update.mockResolvedValue(annualType);

      await service.updateType('type-annual', {
        accrualMethod: LeaveAccrualMethod.MONTHLY,
        accrualDays: 2.2,
      });

      expect(prismaMock.leaveBalance.updateMany).toHaveBeenCalledWith({
        where: { leaveTypeId: 'type-annual', year: { gte: 2026 } },
        data: { adjustmentDays: 0 },
      });
    });

    it('passage mensuel → manuel : le droit actuel est figé', async () => {
      prismaMock.leaveType.findUnique.mockResolvedValue(annualType);
      prismaMock.leaveType.update.mockResolvedValue(annualType);
      prismaMock.leaveBalance.findMany.mockResolvedValue([
        { id: 'balance-2026', entitledDays: 21 },
      ]);

      await service.updateType('type-annual', {
        accrualMethod: LeaveAccrualMethod.MANUAL,
      });

      expect(prismaMock.leaveBalance.update).toHaveBeenCalledWith({
        where: { id: 'balance-2026' },
        data: { accruedDays: 0, carriedOverDays: 0, adjustmentDays: 21 },
      });
    });
  });
});
