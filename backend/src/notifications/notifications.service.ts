import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  unreadCount(userId: string) {
    return this.prisma.notification.count({
      where: { userId, readAt: null },
    });
  }

  async markRead(notificationId: string, userId: string) {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId, readAt: null },
      data: { readAt: new Date() },
    });
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!notification) {
      throw new NotFoundException('Notification not found');
    }
    return notification;
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  async notifyRole(
    transaction: Prisma.TransactionClient,
    roleCode: string,
    notification: {
      type: NotificationType;
      title: string;
      message: string;
      entityId: string;
    },
  ): Promise<number> {
    const recipients = await transaction.userRole.findMany({
      where: {
        role: { is: { code: roleCode } },
        user: { is: { status: UserStatus.ACTIVE } },
      },
      select: { userId: true },
    });
    for (const recipient of recipients) {
      await transaction.notification.create({
        data: { ...notification, userId: recipient.userId },
      });
    }
    return recipients.length;
  }

  notifyUser(
    transaction: Prisma.TransactionClient,
    userId: string | null,
    notification: {
      type: NotificationType;
      title: string;
      message: string;
      entityId: string;
    },
  ) {
    if (!userId) {
      return Promise.resolve(null);
    }
    return transaction.notification.create({
      data: { ...notification, userId },
    });
  }
}
