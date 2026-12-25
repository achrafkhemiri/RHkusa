import { Logger } from '@nestjs/common';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import jwt from 'jsonwebtoken';
import type { Namespace, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';

/** Données gardées sur chaque connexion authentifiée. */
interface SocketData {
  userId?: string;
  expiresAt?: number;
  expiryTimer?: ReturnType<typeof setTimeout>;
}

export const userRoom = (userId: string) => `user:${userId}`;

/**
 * Canal temps réel des notifications. Le navigateur se connecte avec son jeton d'accès ;
 * chaque compte rejoint sa propre salle et ne reçoit que ses notifications.
 */
@WebSocketGateway({
  namespace: '/notifications',
  cors: {
    // Lu à chaque connexion : la même origine que l'API HTTP (FRONTEND_ORIGIN).
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => callback(null, !origin || origin === process.env.FRONTEND_ORIGIN),
    credentials: true,
  },
})
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(NotificationsGateway.name);

  @WebSocketServer()
  private server?: Namespace;

  constructor(private readonly prisma: PrismaService) {}

  afterInit(namespace: Namespace): void {
    // Refus avant la connexion : sans jeton valide, aucune salle n'est rejointe.
    namespace.use((socket, next) => {
      this.authenticate(socket)
        .then((data) => {
          Object.assign(socket.data as SocketData, data);
          next();
        })
        .catch(() => next(new Error('unauthorized')));
    });
  }

  async handleConnection(socket: Socket): Promise<void> {
    const data = socket.data as SocketData;
    if (!data.userId) {
      socket.disconnect(true);
      return;
    }
    await socket.join(userRoom(data.userId));
    // Jeton expiré : la connexion est coupée ; le navigateur revient avec un jeton renouvelé.
    if (data.expiresAt) {
      const delay = Math.max(0, data.expiresAt - Date.now());
      data.expiryTimer = setTimeout(() => socket.disconnect(true), delay);
      data.expiryTimer.unref?.();
    }
  }

  handleDisconnect(socket: Socket): void {
    const data = socket.data as SocketData;
    if (data.expiryTimer) clearTimeout(data.expiryTimer);
  }

  /** Envoie un événement à toutes les connexions (onglets, appareils) d'un compte. */
  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server?.to(userRoom(userId)).emit(event, payload);
  }

  /** Vérifie le jeton d'accès et que le compte est actif. */
  async authenticate(
    socket: Pick<Socket, 'handshake'>,
  ): Promise<Required<Pick<SocketData, 'userId'>> & SocketData> {
    const auth = socket.handshake.auth as { token?: unknown } | undefined;
    const token = typeof auth?.token === 'string' ? auth.token : undefined;
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!token || !secret) throw new Error('unauthorized');

    const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof payload === 'string' || typeof payload.sub !== 'string') {
      throw new Error('unauthorized');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') throw new Error('unauthorized');
    this.logger.debug(`Notifications temps réel : connexion de ${user.id}`);
    return {
      userId: user.id,
      expiresAt: payload.exp ? payload.exp * 1000 : undefined,
    };
  }
}
