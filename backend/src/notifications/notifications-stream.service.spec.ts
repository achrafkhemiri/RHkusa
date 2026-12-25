import {
  NOTIFICATION_CREATED,
  NOTIFICATIONS_CHANGED,
  toRealtimeEvent,
} from './notifications-stream.service';

describe('toRealtimeEvent', () => {
  const createdAt = new Date('2026-12-25T10:00:00.000Z');
  const doc = {
    _id: 'n1',
    userId: 'u1',
    type: 'LEAVE_REQUEST_DECIDED',
    title: 'Congé approuvé',
    message: 'Votre demande a été approuvée.',
    entityId: 'r1',
    createdAt,
  };

  it('envoie la nouvelle notification à son destinataire', () => {
    expect(
      toRealtimeEvent({ operationType: 'insert', fullDocument: doc } as never),
    ).toEqual({
      userId: 'u1',
      event: NOTIFICATION_CREATED,
      payload: {
        id: 'n1',
        type: 'LEAVE_REQUEST_DECIDED',
        title: 'Congé approuvé',
        message: 'Votre demande a été approuvée.',
        entityId: 'r1',
        readAt: null,
        createdAt: createdAt.toISOString(),
      },
    });
  });

  it('signale une lecture (mise à jour) sans renvoyer le contenu', () => {
    expect(
      toRealtimeEvent({
        operationType: 'update',
        fullDocument: { ...doc, readAt: createdAt },
      } as never),
    ).toEqual({ userId: 'u1', event: NOTIFICATIONS_CHANGED, payload: {} });
  });

  it('ignore les suppressions et les documents sans destinataire', () => {
    expect(toRealtimeEvent({ operationType: 'delete' } as never)).toBeNull();
    expect(
      toRealtimeEvent({
        operationType: 'insert',
        fullDocument: { _id: 'x' },
      } as never),
    ).toBeNull();
  });
});
