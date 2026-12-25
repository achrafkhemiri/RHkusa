import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Non lue : readAt vaut null ou n'existe pas. Avec MongoDB, Prisma n'écrit pas les champs
 * facultatifs absents à la création, et « readAt: null » seul ne trouve pas ces documents.
 */
const UNREAD = {
  OR: [{ readAt: null }, { readAt: { isSet: false } }],
} satisfies Prisma.NotificationWhereInput;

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
      where: { userId, ...UNREAD },
    });
  }

  async markRead(notificationId: string, userId: string) {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId, ...UNREAD },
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
      where: { userId, ...UNREAD },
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
    /** Garde seulement certains destinataires (ex. ceux dont le périmètre couvre le demandeur). */
    keep?: (userIds: string[], roleCode: string) => Promise<string[]>,
  ): Promise<number> {
    let usedCode = roleCode;
    let recipients = await transaction.userRole.findMany({
      where: {
        role: { is: { code: roleCode } },
        user: { is: { status: UserStatus.ACTIVE } },
      },
      select: { userId: true },
    });
    // Tant qu'aucun compte RH actif n'existe, le super administrateur reçoit ses notifications.
    if (recipients.length === 0 && roleCode === 'HR_MANAGER') {
      usedCode = 'ADMIN';
      recipients = await transaction.userRole.findMany({
        where: {
          role: { is: { code: 'ADMIN' } },
          user: { is: { status: UserStatus.ACTIVE } },
        },
        select: { userId: true },
      });
    }
    let userIds = recipients.map((recipient) => recipient.userId);
    if (keep) userIds = await keep(userIds, usedCode);
    for (const userId of userIds) {
      await transaction.notification.create({
        data: { ...notification, userId },
      });
    }
    return userIds.length;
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
