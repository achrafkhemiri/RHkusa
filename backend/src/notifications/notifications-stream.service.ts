import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  ChangeStream,
  ChangeStreamDocument,
  Document,
  MongoClient,
  ResumeToken,
} from 'mongodb';
import { NotificationsGateway } from './notifications.gateway';

/** Événements envoyés au navigateur. */
export const NOTIFICATION_CREATED = 'notification';
export const NOTIFICATIONS_CHANGED = 'notifications:changed';

export interface RealtimeNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

type RealtimeEvent =
  | {
      userId: string;
      event: typeof NOTIFICATION_CREATED;
      payload: RealtimeNotification;
    }
  | {
      userId: string;
      event: typeof NOTIFICATIONS_CHANGED;
      payload: Record<string, never>;
    };

const iso = (value: unknown): string | null =>
  value instanceof Date
    ? value.toISOString()
    : typeof value === 'string'
      ? value
      : null;

/** Traduit un changement de la collection Notification en événement pour un compte. */
export function toRealtimeEvent(
  change: ChangeStreamDocument<Document>,
): RealtimeEvent | null {
  if (
    change.operationType !== 'insert' &&
    change.operationType !== 'update' &&
    change.operationType !== 'replace'
  ) {
    return null;
  }
  const doc = change.fullDocument;
  if (!doc || typeof doc.userId !== 'string') return null;
  if (change.operationType !== 'insert') {
    return { userId: doc.userId, event: NOTIFICATIONS_CHANGED, payload: {} };
  }
  return {
    userId: doc.userId,
    event: NOTIFICATION_CREATED,
    payload: {
      id: String(doc._id),
      type: String(doc.type),
      title: String(doc.title),
      message: String(doc.message),
      entityId: typeof doc.entityId === 'string' ? doc.entityId : null,
      readAt: iso(doc.readAt),
      createdAt: iso(doc.createdAt) ?? new Date().toISOString(),
    },
  };
}

const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 60_000;

/**
 * Surveille la collection Notification de MongoDB (change stream) et pousse chaque
 * nouveauté au navigateur concerné. Seules les écritures validées sont vues (une
 * transaction annulée n'envoie rien) et celles des autres backends branchés sur la
 * même base (collègues) arrivent aussi. Sans replica set, le temps réel est coupé et
 * l'interrogation périodique du navigateur prend le relais.
 */
@Injectable()
export class NotificationsStreamService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(NotificationsStreamService.name);
  private client?: MongoClient;
  private stream?: ChangeStream<Document>;
  private resumeToken?: ResumeToken;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryDelay = RETRY_MIN_MS;
  private stopped = false;

  constructor(private readonly gateway: NotificationsGateway) {}

  onModuleInit(): void {
    const url = process.env.DATABASE_URL;
    // Pas de connexion pendant les tests automatiques.
    if (!url || process.env.NODE_ENV === 'test') return;
    this.client = new MongoClient(url);
    void this.start();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    await this.stream?.close().catch(() => undefined);
    await this.client?.close().catch(() => undefined);
  }

  private async start(): Promise<void> {
    if (this.stopped || !this.client) return;
    try {
      await this.client.connect();
      const stream = this.client
        .db()
        .collection('Notification')
        .watch(
          [
            {
              $match: {
                operationType: { $in: ['insert', 'update', 'replace'] },
              },
            },
          ],
          {
            fullDocument: 'updateLookup',
            ...(this.resumeToken ? { resumeAfter: this.resumeToken } : {}),
          },
        );
      this.stream = stream;
      stream.on('change', (change: ChangeStreamDocument<Document>) => {
        this.resumeToken = change._id;
        this.retryDelay = RETRY_MIN_MS;
        const event = toRealtimeEvent(change);
        if (event)
          this.gateway.emitToUser(event.userId, event.event, event.payload);
      });
      stream.on('error', (error: Error) => this.retry(error));
      this.logger.log(
        'Notifications temps réel actives (change stream MongoDB).',
      );
    } catch (error) {
      this.retry(error);
    }
  }

  private retry(error: unknown): void {
    if (this.stopped) return;
    this.logger.warn(
      `Notifications temps réel indisponibles, nouvel essai dans ${this.retryDelay / 1000} s : ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    void this.stream?.close().catch(() => undefined);
    this.stream = undefined;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => void this.start(), this.retryDelay);
    this.retryTimer.unref?.();
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
  }
}
