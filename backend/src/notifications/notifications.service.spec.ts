import { Test, TestingModule } from '@nestjs/testing';
import { NotificationType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  const transactionMock = {
    userRole: {
      findMany: jest.fn(),
    },
    notification: {
      create: jest.fn(),
    },
  };
  const prismaMock = {
    notification: {
      findMany: jest.fn(),
      count: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(NotificationsService);
  });

  it('returns only the current user notifications', async () => {
    prismaMock.notification.findMany.mockResolvedValue([]);

    await service.list('recipient-id');

    expect(prismaMock.notification.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'recipient-id' },
        take: 50,
      }),
    );
  });

  it('notifies active users assigned to the requested role', async () => {
    transactionMock.userRole.findMany.mockResolvedValue([
      { userId: 'hr-user-id' },
    ]);

    await service.notifyRole(transactionMock as never, 'HR_MANAGER', {
      type: NotificationType.LEAVE_REQUEST_SUBMITTED,
      title: 'Nouvelle demande',
      message: 'Demande de congé',
      entityId: 'request-id',
    });

    expect(transactionMock.userRole.findMany).toHaveBeenCalledWith({
      where: {
        role: { is: { code: 'HR_MANAGER' } },
        user: { is: { status: 'ACTIVE' } },
      },
      select: { userId: true },
    });
    expect(transactionMock.notification.create).toHaveBeenCalledWith({
      data: {
        type: NotificationType.LEAVE_REQUEST_SUBMITTED,
        title: 'Nouvelle demande',
        message: 'Demande de congé',
        entityId: 'request-id',
        userId: 'hr-user-id',
      },
    });
  });
});
