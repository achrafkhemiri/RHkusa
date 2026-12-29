import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of, Subject } from 'rxjs';
import {
  AppNotification,
  NotificationsApiService,
} from '../../core/notifications/notifications-api.service';
import { NotificationsRealtimeService } from '../../core/notifications/notifications-realtime.service';
import { NotificationCenterComponent, notificationTarget } from './notification-center.component';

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
  it('se ferme au défilement de la page, au clic en dehors et avec Échap', async () => {
    const fixture = TestBed.createComponent(NotificationCenterComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const element = fixture.nativeElement as HTMLElement;
    document.body.appendChild(element);

    component.toggle();
    await fixture.whenStable();
    // Défilement dans le panneau : il reste ouvert.
    element.querySelector('.notification-panel')!.dispatchEvent(new Event('scroll'));
    expect(component.open()).toBeTrue();
    document.dispatchEvent(new Event('scroll'));
    expect(component.open()).toBeFalse();

    component.toggle();
    element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(component.open()).toBeTrue();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(component.open()).toBeFalse();

    component.toggle();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(component.open()).toBeFalse();
    element.remove();
  });

});

describe('notificationTarget', () => {
  it('mène à l’élément concerné de chaque notification', () => {
    const target = (type: string) => notificationTarget({ type, entityId: 'x1' });
    expect(target('LEAVE_REQUEST_SUBMITTED')).toEqual({
      path: '/requests/leaves',
      queryParams: { focus: 'x1' },
    });
    expect(target('LEAVE_BALANCE_EXPIRING')).toEqual({
      path: '/requests/leaves',
      queryParams: { echeances: '1', focus: 'x1' },
    });
    expect(target('CALENDAR_EVENT').queryParams).toEqual({ calendrier: '1', focus: 'x1' });
    expect(target('CERTIFICATE_REQUEST_DECIDED').path).toBe('/requests/certificates');
    expect(target('TRAINING_REQUEST_UPDATED').path).toBe('/training/requests');
    expect(target('TRAINING_ENROLLED').path).toBe('/training/enrollments');
    expect(target('PROJECT_TASK_ASSIGNED').path).toBe('/projects/my-work');
    expect(target('LEGAL_DEADLINE_DUE').path).toBe('/administration/legal');
    expect(target('LEAVE_INTERIM_ASSIGNED')).toEqual({ path: '/requests/leaves', queryParams: {} });
    expect(
      notificationTarget({ type: 'LEAVE_REQUEST_DECIDED', entityId: null }).queryParams,
    ).toEqual({});
  });
});
