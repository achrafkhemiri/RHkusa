import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { switchMap, timer } from 'rxjs';
import {
  AppNotification,
  NotificationsApiService,
} from '../../core/notifications/notifications-api.service';

@Component({
  selector: 'app-notification-center',
  template: `
    <div class="notification-center">
      <button
        class="notification-toggle"
        type="button"
        aria-label="Ouvrir les notifications"
        [attr.aria-expanded]="open()"
        (click)="toggle()"
      >
        Notifications
        @if (unreadCount() > 0) {
          <span class="badge">{{ unreadCount() > 99 ? '99+' : unreadCount() }}</span>
        }
      </button>

      @if (open()) {
        <section class="notification-panel" aria-label="Notifications">
          <div class="panel-heading">
            <strong>Notifications</strong>
            <button
              type="button"
              class="text-button"
              (click)="markAllRead()"
              [disabled]="unreadCount() === 0"
            >
              Tout marquer comme lu
            </button>
          </div>
          @if (error()) {
            <p class="notification-error" role="alert">{{ error() }}</p>
          }
          @if (loading()) {
            <p class="empty">Chargement...</p>
          } @else if (items().length === 0) {
            <p class="empty">Aucune notification.</p>
          } @else {
            <div class="notification-list">
              @for (item of items(); track item.id) {
                <button
                  type="button"
                  class="notification-item"
                  [class.unread]="!item.readAt"
                  (click)="openNotification(item)"
                >
                  <strong>{{ item.title }}</strong>
                  <span>{{ item.message }}</span>
                  <small>{{ formatDate(item.createdAt) }}</small>
                </button>
              }
            </div>
          }
        </section>
      }
    </div>
  `,
  styles: `
    .notification-center {
      position: relative;
    }
    .notification-toggle {
      align-items: center;
      background: #fff;
      border: 1px solid #dce1eb;
      border-radius: 0.5rem;
      color: #34405a;
      cursor: pointer;
      display: flex;
      font: inherit;
      gap: 0.45rem;
      min-height: 2.45rem;
      padding: 0.45rem 0.7rem;
    }
    .badge {
      align-items: center;
      background: #b42318;
      border-radius: 999px;
      color: #fff;
      display: inline-flex;
      font-size: 0.72rem;
      font-weight: 700;
      justify-content: center;
      min-height: 1.25rem;
      min-width: 1.25rem;
      padding: 0 0.25rem;
    }
    .notification-panel {
      background: #fff;
      border: 1px solid #e1e5ed;
      border-radius: 0.7rem;
      box-shadow: 0 12px 32px rgb(23 33 58 / 16%);
      max-height: 28rem;
      overflow: auto;
      position: absolute;
      right: 0;
      top: calc(100% + 0.55rem);
      width: min(25rem, calc(100vw - 2rem));
      z-index: 20;
    }
    .panel-heading {
      align-items: center;
      border-bottom: 1px solid #edf0f5;
      display: flex;
      justify-content: space-between;
      padding: 0.8rem 0.9rem;
    }
    .text-button {
      background: transparent;
      border: 0;
      color: #3658d4;
      cursor: pointer;
      font: inherit;
      font-size: 0.78rem;
    }
    .text-button:disabled {
      cursor: default;
      opacity: 0.5;
    }
    .notification-list {
      display: grid;
    }
    .notification-item {
      background: #fff;
      border: 0;
      border-bottom: 1px solid #edf0f5;
      color: #26324b;
      cursor: pointer;
      display: grid;
      gap: 0.3rem;
      padding: 0.8rem 0.9rem;
      text-align: left;
      width: 100%;
    }
    .notification-item:hover {
      background: #f8f9fc;
    }
    .notification-item.unread {
      background: #f1f4ff;
    }
    .notification-item span {
      font-size: 0.85rem;
      line-height: 1.4;
    }
    .notification-item small,
    .empty {
      color: #6b7488;
      font-size: 0.75rem;
    }
    .empty {
      padding: 0.7rem 0.9rem;
    }
    .notification-error {
      color: #b42318;
      font-size: 0.8rem;
      padding: 0 0.9rem;
    }
  `,
})
export class NotificationCenterComponent implements OnInit {
  private readonly api = inject(NotificationsApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly unreadCount = signal(0);
  readonly items = signal<AppNotification[]>([]);
  readonly open = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    timer(0, 30_000)
      .pipe(
        switchMap(() => this.api.unreadCount()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (count) => this.unreadCount.set(count),
        error: () => this.error.set('Le nombre de notifications n’a pas pu être actualisé.'),
      });
  }

  toggle(): void {
    const shouldOpen = !this.open();
    this.open.set(shouldOpen);
    if (shouldOpen) this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.list().subscribe({
      next: (items) => this.items.set(items),
      error: () => this.error.set('Les notifications n’ont pas pu être chargées.'),
      complete: () => this.loading.set(false),
    });
  }

  openNotification(item: AppNotification): void {
    this.api.markRead(item.id).subscribe({
      next: () => {
        this.items.update((items) =>
          items.map((notification) =>
            notification.id === item.id
              ? { ...notification, readAt: new Date().toISOString() }
              : notification,
          ),
        );
        this.unreadCount.update((count) => Math.max(0, count - (item.readAt ? 0 : 1)));
        this.open.set(false);
        void this.router.navigateByUrl(this.targetUrl(item.type));
      },
      error: () => this.error.set('Cette notification n’a pas pu être marquée comme lue.'),
    });
  }

  /** Page a notification leads to, from its type. */
  private targetUrl(type: string): string {
    if (type === 'LEGAL_DEADLINE_DUE') {
      return '/administration/legal';
    }
    if (type === 'TRAINING_REQUEST_SUBMITTED') {
      return '/training/requests';
    }
    if (type === 'TRAINING_REQUEST_DECIDED') {
      return '/training/enrollments';
    }
    if (type === 'PROJECT_MEMBER_ADDED') {
      return '/projects/list';
    }
    if (type === 'CERTIFICATE_REQUEST_SUBMITTED' || type === 'CERTIFICATE_REQUEST_DECIDED') {
      return '/requests/certificates';
    }
    return '/requests/leaves';
  }

  markAllRead(): void {
    this.api.markAllRead().subscribe({
      next: () => {
        const now = new Date().toISOString();
        this.items.update((items) =>
          items.map((item) => (item.readAt ? item : { ...item, readAt: now })),
        );
        this.unreadCount.set(0);
      },
      error: () => this.error.set('Les notifications n’ont pas pu être marquées comme lues.'),
    });
  }

  formatDate(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }
}
