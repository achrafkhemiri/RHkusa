import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NotificationType } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { deadlineFor, LeaveExpiryService } from './leave-expiry.service';
import { LeavesService } from './leaves.service';

const type = (overrides: Record<string, unknown> = {}) => ({
  id: 'type-id',
  code: 'CA',
  name: 'Congé annuel',
  isActive: true,
  tracksBalance: true,
  balanceDeadlineDay: 31,
  balanceDeadlineMonth: 12,
  reminderDaysBefore: 30,
  reminderSentYear: null,
  employeesRemindedAt: null,
  ...overrides,
});

const balance = (
  id: string,
  entitledDays: number,
  usedDays: number,
  extra: Record<string, unknown> = {},
) => ({
  entitledDays,
  usedDays,
  employee: {
    id,
    employeeNumber: `E-${id}`,
    firstName: 'Emp',
    lastName: id.toUpperCase(),
    userId: `user-${id}`,
    status: 'ACTIVE',
    team: { name: 'Équipe web' },
    ...extra,
  },
});

describe('LeaveExpiryService', () => {
  let service: LeaveExpiryService;
  const prismaMock = {
    leaveType: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    leaveTypeCompanySetting: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    company: { findMany: jest.fn().mockResolvedValue([]) },
    leaveBalance: { findMany: jest.fn() },
    leaveRequest: { findMany: jest.fn() },
    notification: { createMany: jest.fn() },
  };
  const notificationsMock = { notifyRole: jest.fn() };
  const leavesMock = { syncAccruedBalances: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.leaveRequest.findMany.mockResolvedValue([]);
    prismaMock.leaveBalance.findMany.mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeaveExpiryService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: LeavesService, useValue: leavesMock },
      ],
    }).compile();
    service = module.get(LeaveExpiryService);
  });

  it('calcule la date limite de l’année (29 février ramené au 28)', () => {
    expect(deadlineFor(type(), 2026)?.toISOString()).toBe(
      '2026-12-31T00:00:00.000Z',
    );
    expect(
      deadlineFor(
        type({ balanceDeadlineDay: 29, balanceDeadlineMonth: 2 }),
        2026,
      )?.toISOString(),
    ).toBe('2026-02-28T00:00:00.000Z');
    expect(deadlineFor(type({ balanceDeadlineDay: null }), 2026)).toBeNull();
  });

  it('liste les jours restants, en attente et à planifier des employés actifs', async () => {
    prismaMock.leaveBalance.findMany.mockResolvedValue([
      balance('a', 20, 12),
      balance('b', 10, 10),
      balance('c', 15, 2),
      balance('d', 30, 0, { status: 'INACTIVE' }),
    ]);
    prismaMock.leaveRequest.findMany.mockResolvedValue([
      { employeeId: 'a', requestedDays: 3 },
    ]);

    const rows = await service.expiringBalances(type(), 2026);

    expect(leavesMock.syncAccruedBalances).toHaveBeenCalledWith(2026, {
      leaveTypeIds: ['type-id'],
    });
    expect(
      rows.map((row) => [
        row.employeeId,
        row.remainingDays,
        row.pendingDays,
        row.unplannedDays,
      ]),
    ).toEqual([
      ['c', 13, 0, 13],
      ['a', 8, 3, 5],
    ]);
  });

  it('alerte les RH une seule fois, au début de la période de rappel', async () => {
    prismaMock.leaveType.findMany.mockResolvedValue([type()]);
    prismaMock.leaveType.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.leaveBalance.findMany.mockResolvedValue([balance('a', 20, 12)]);

    // Trop tôt : la période de rappel (30 j) commence le 01/12.
    expect(await service.alertHr(new Date('2026-11-20T09:00:00Z'))).toBe(0);
    expect(prismaMock.leaveType.updateMany).not.toHaveBeenCalled();

    expect(await service.alertHr(new Date('2026-12-05T09:00:00Z'))).toBe(1);
    const [, role, notification] = notificationsMock.notifyRole.mock
      .calls[0] as [unknown, string, { type: string; message: string }];
    expect(role).toBe('HR_MANAGER');
    expect(notification.type).toBe(NotificationType.LEAVE_BALANCE_EXPIRING);
    expect(notification.message).toContain('échéance le 31/12/2026');
    expect(notification.message).toContain('1 employé(s) ont encore 8 j');

    // Déjà envoyée cette année.
    prismaMock.leaveType.findMany.mockResolvedValue([
      type({ reminderSentYear: 2026 }),
    ]);
    expect(await service.alertHr(new Date('2026-12-06T09:00:00Z'))).toBe(0);
  });

  it('prévient les employés choisis qui ont un compte, avec le mot des RH', async () => {
    prismaMock.leaveType.findUnique.mockResolvedValue(type());
    prismaMock.leaveBalance.findMany.mockResolvedValue([
      balance('a', 20, 12),
      balance('c', 15, 2, { userId: null }),
      balance('e', 9, 0),
    ]);
    prismaMock.leaveRequest.findMany.mockResolvedValue([
      { employeeId: 'a', requestedDays: 3 },
    ]);

    const result = await service.remindEmployees(
      'type-id',
      { employeeIds: ['a', 'c'], message: ' Merci de planifier. ' },
      new Date('2026-12-05T09:00:00Z'),
    );

    expect(result).toEqual({ notified: 1, withoutAccount: ['Emp C'] });
    const call = prismaMock.notification.createMany.mock.calls[0] as [
      { data: { userId: string; type: string; message: string }[] },
    ];
    expect(call[0].data).toHaveLength(1);
    expect(call[0].data[0].userId).toBe('user-a');
    expect(call[0].data[0].type).toBe(NotificationType.LEAVE_BALANCE_REMINDER);
    expect(call[0].data[0].message).toBe(
      'Il vous reste 8 j de Congé annuel à prendre avant le 31/12/2026 (dont 3 j déjà demandés, en attente de validation). Pensez à les planifier. Message des RH : Merci de planifier.',
    );
    expect(prismaMock.leaveType.update).toHaveBeenCalled();
  });

  it('refuse un rappel pour un type sans date limite', async () => {
    const noDeadline = type({
      balanceDeadlineDay: null,
      balanceDeadlineMonth: null,
    });
    prismaMock.leaveType.findUnique.mockResolvedValue(noDeadline);
    prismaMock.leaveType.findMany.mockResolvedValue([noDeadline]);
    await expect(service.remindEmployees('type-id', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
