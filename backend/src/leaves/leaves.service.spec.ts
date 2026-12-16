import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { LeaveDecision } from './dto/leave.dto';
import { LeavesService } from './leaves.service';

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
    expect(notificationsMock.notifyRole).toHaveBeenCalledWith(
      transactionMock,
      'HR_MANAGER',
      expect.objectContaining({ entityId: 'request-id' }),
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

    await service.decideRequest('request-id', 'manager-id', {
      decision: LeaveDecision.APPROVE,
    });

    expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
      transactionMock,
      'employee-user-id',
      expect.objectContaining({ entityId: 'request-id' }),
    );
  });
});
