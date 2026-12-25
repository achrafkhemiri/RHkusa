import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import {
  AppNotification,
  NotificationsApiService,
} from '../../core/notifications/notifications-api.service';
import { NotificationsRealtimeService } from '../../core/notifications/notifications-realtime.service';
import { NotificationCenterComponent } from './notification-center.component';

describe('NotificationCenterComponent', () => {
  const created = new Subject<AppNotification>();
  const changed = new Subject<void>();
  let count = 0;
  const api = {
    unreadCount: jasmine.createSpy('unreadCount').and.callFake(() => of(count)),
    list: jasmine.createSpy('list').and.returnValue(of([])),
    markAllRead: jasmine.createSpy('markAllRead').and.returnValue(of({ updated: 0 })),
    markRead: jasmine.createSpy('markRead'),
  };

  beforeEach(async () => {
    count = 0;
    api.unreadCount.calls.reset();
    await TestBed.configureTestingModule({
      imports: [NotificationCenterComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: NotificationsApiService, useValue: api },
        {
          provide: NotificationsRealtimeService,
          useValue: {
            connected: signal(true),
            created$: created.asObservable(),
            changed$: changed.asObservable(),
          },
        },
      ],
    }).compileComponents();
  });

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('met à jour le compteur et sonne dès qu’une notification arrive par WebSocket', async () => {
    const fixture = TestBed.createComponent(NotificationCenterComponent);
    fixture.detectChanges();
    await wait(350);
    expect(fixture.componentInstance.unreadCount()).toBe(0);

    count = 1;
    created.next({
      id: 'n1',
      type: 'LEAVE_REQUEST_DECIDED',
      title: 'Congé approuvé',
      message: 'Votre demande a été approuvée.',
      createdAt: new Date().toISOString(),
    });
    await wait(350);
    expect(fixture.componentInstance.unreadCount()).toBe(1);
    expect(fixture.componentInstance.ringing()).toBeTrue();
  });

  it('relit le compteur quand les notifications sont lues ailleurs', async () => {
    count = 2;
    const fixture = TestBed.createComponent(NotificationCenterComponent);
    fixture.detectChanges();
    await wait(350);
    expect(fixture.componentInstance.unreadCount()).toBe(2);

    count = 0;
    changed.next();
    await wait(350);
    expect(fixture.componentInstance.unreadCount()).toBe(0);
  });
});
