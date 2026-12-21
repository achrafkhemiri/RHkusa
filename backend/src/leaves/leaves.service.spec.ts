import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { LeaveDecision } from './dto/leave.dto';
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

describe('LeavesService', () => {
  let service: LeavesService;
  const createRequestMock: jest.MockedFunction<
    (args: { data: { requestedDays: number } }) => Promise<{ id: string }>
  > = jest.fn();
  const transactionMock = {
    leaveRequest: {
      create: createRequestMock,
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
  };
  const notificationsMock = {
    notifyRole: jest.fn(),
    notifyUser: jest.fn(),
  };
  const prismaMock = {
    employee: {
      findUnique: jest.fn(),
    },
    leaveType: {
      findUnique: jest.fn(),
    },
    leaveRequest: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: createRequestMock,
    },
    leaveBalance: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(
      (callback: (transaction: typeof transactionMock) => unknown) =>
        callback(transactionMock),
    ),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      status: 'ACTIVE',
    });
    prismaMock.leaveType.findUnique.mockResolvedValue({
      id: 'leave-type-id',
      isActive: true,
      tracksBalance: false,
    });
    prismaMock.leaveRequest.findFirst.mockResolvedValue(null);
    createRequestMock.mockResolvedValue({
      id: 'request-id',
      employee: { firstName: 'Ada', lastName: 'Lovelace' },
      leaveType: { name: 'Annual leave' },
    } as never);
    transactionMock.leaveRequest.findUnique.mockReset();
    transactionMock.leaveRequest.updateMany.mockReset();
    transactionMock.leaveRequest.findUniqueOrThrow.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeavesService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: WorkCalendarService, useValue: workCalendarMock },
        { provide: WorkflowsService, useValue: workflowsMock },
      ],
    }).compile();

    service = module.get(LeavesService);
  });

  it('counts weekdays inclusively across a weekend', async () => {
    await expect(
      service.createRequest('user-id', {
        leaveTypeId: 'leave-type-id',
        startDate: '2026-12-11',
        endDate: '2026-12-14',
        reason: 'Annual leave',
      }),
    ).resolves.toMatchObject({ id: 'request-id' });
    expect(createRequestMock.mock.calls[0]?.[0].data.requestedDays).toBe(2);
    // Circuit par défaut : l'étape RH est prévenue.
    expect(workflowsMock.notifyApprovers).toHaveBeenCalledWith(
      transactionMock,
      expect.objectContaining({ role: 'HR' }),
      expect.objectContaining({ entityId: 'request-id' }),
    );
  });

  it('accepte une demande au-delà du solde et prévient les valideurs du dépassement', async () => {
    prismaMock.leaveType.findUnique.mockResolvedValue({
      id: 'leave-type-id',
      code: 'MATERNITY',
      isActive: true,
      tracksBalance: true,
    });
    jest.spyOn(service, 'syncAccruedBalances').mockResolvedValue(undefined);
    // 2 jours ouvrés demandés (11 et 14 décembre), 1,5 disponible.
    prismaMock.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-id',
      entitledDays: 3,
      usedDays: 1.5,
    });

    await service.createRequest('user-id', {
      leaveTypeId: 'leave-type-id',
      startDate: '2026-12-11',
      endDate: '2026-12-14',
      reason: 'Dépassement',
    });

    expect(createRequestMock.mock.calls[0]?.[0].data).toEqual(
      expect.objectContaining({ requestedDays: 2, overBalanceDays: 0.5 }),
    );
    expect(workflowsMock.notifyApprovers).toHaveBeenCalledWith(
      transactionMock,
      expect.anything(),
      expect.objectContaining({
        message: expect.stringContaining(
          'dépasse son solde de 0,5 j',
        ) as string,
      }),
    );
  });

  it('rejects a period containing only weekend days', async () => {
    await expect(
      service.createRequest('user-id', {
        leaveTypeId: 'leave-type-id',
        startDate: '2026-12-12',
        endDate: '2026-12-13',
        reason: 'Weekend only',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(createRequestMock).not.toHaveBeenCalled();
  });

  it('notifies the linked employee when HR decides a request', async () => {
    transactionMock.leaveRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      status: 'PENDING',
      employeeId: 'employee-id',
      employee: { id: 'employee-id', userId: 'employee-user-id' },
      leaveTypeId: 'leave-type-id',
      leaveType: { tracksBalance: false, name: 'Annual leave' },
      startDate: new Date('2026-12-11T00:00:00.000Z'),
      endDate: new Date('2026-12-14T00:00:00.000Z'),
    });
    transactionMock.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    transactionMock.leaveRequest.findUniqueOrThrow.mockResolvedValue({
      id: 'request-id',
      status: 'APPROVED',
    });

    await service.decideRequest(
      'request-id',
      {
        id: 'manager-id',
        email: 'rh@kusa.local',
        roles: ['HR_MANAGER'],
        permissions: ['leave.manage'],
        mustChangePassword: false,
      },
      {
        decision: LeaveDecision.APPROVE,
      },
    );

    expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
      transactionMock,
      'employee-user-id',
      expect.objectContaining({ entityId: 'request-id' }),
    );
  });
});
