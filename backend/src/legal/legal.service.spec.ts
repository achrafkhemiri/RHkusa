import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { LegalService } from './legal.service';

describe('LegalService', () => {
  let service: LegalService;
  const transactionMock = {
    legalDeadline: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
  };
  const prismaMock = {
    $transaction: jest.fn(),
    legalDeadline: {
      findMany: jest.fn(),
      update: jest.fn(),
    },
  };
  const notificationsMock = { notifyRole: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      (callback: (transaction: typeof transactionMock) => Promise<unknown>) =>
        callback(transactionMock),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LegalService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
      ],
    }).compile();
    service = module.get(LegalService);
  });

  it('notifies HR managers once for open deadlines within seven days', async () => {
    const now = new Date('2026-03-01T08:00:00.000Z');
    let deadlineQuery: { where: { dueDate: { lte: Date } } } | undefined;
    let claim:
      | {
          where: { id: string };
          data: { alertSentAt: Date };
        }
      | undefined;
    let notification: { entityId: string } | undefined;
    transactionMock.legalDeadline.findMany.mockImplementation(
      (query: typeof deadlineQuery) => {
        deadlineQuery = query;
        return Promise.resolve([
          {
            id: 'deadline-id',
            title: 'Renouveler le contrat',
            dueDate: new Date('2026-03-05T00:00:00.000Z'),
            record: { reference: 'CTR-01', title: 'Contrat fournisseur' },
          },
        ]);
      },
    );
    transactionMock.legalDeadline.updateMany.mockImplementation(
      (args: typeof claim) => {
        claim = args;
        return Promise.resolve({ count: 1 });
      },
    );
    notificationsMock.notifyRole.mockImplementation(
      (_transaction: unknown, _role: string, payload: typeof notification) => {
        notification = payload;
        return Promise.resolve(1);
      },
    );

    await service.notifyUpcomingDeadlines(now);

    expect(deadlineQuery?.where.dueDate.lte).toEqual(
      new Date('2026-03-08T08:00:00.000Z'),
    );
    expect(claim?.where.id).toBe('deadline-id');
    expect(claim?.data.alertSentAt).toBe(now);
    expect(notification?.entityId).toBe('deadline-id');
    expect(transactionMock.legalDeadline.update).not.toHaveBeenCalled();
  });

  it('leaves an alert pending when there are no HR manager recipients', async () => {
    transactionMock.legalDeadline.findMany.mockResolvedValue([
      {
        id: 'deadline-id',
        title: 'Échéance sans destinataire',
        dueDate: new Date('2026-03-05T00:00:00.000Z'),
        record: null,
      },
    ]);
    transactionMock.legalDeadline.updateMany.mockResolvedValue({ count: 1 });
    notificationsMock.notifyRole.mockResolvedValue(0);
    const now = new Date('2026-03-01T08:00:00.000Z');

    await service.notifyUpcomingDeadlines(now);

    expect(transactionMock.legalDeadline.update).toHaveBeenCalledWith({
      where: { id: 'deadline-id' },
      data: { alertSentAt: null },
    });
  });
});
