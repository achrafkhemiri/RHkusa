import { Component, DestroyRef, ElementRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { EMPTY, catchError, debounceTime, filter, fromEvent, merge, switchMap, timer } from 'rxjs';
import {
  AppNotification,
  NotificationsApiService,
} from '../../core/notifications/notifications-api.service';
import { NotificationsRealtimeService } from '../../core/notifications/notifications-realtime.service';
import { FOCUS_PARAM } from '../../shared/focus-target';

/** Page d'une notification et élément à y montrer (?focus=), d'après son type. */
export function notificationTarget(item: Pick<AppNotification, 'type' | 'entityId'>): {
  path: string;
  queryParams: Record<string, string>;
} {
  const focus: Record<string, string> = item.entityId ? { [FOCUS_PARAM]: item.entityId } : {};
  switch (item.type) {
    // Alerte d'échéance des soldes (RH) : « Soldes à échéance », sur le type de congé.
    case 'LEAVE_BALANCE_EXPIRING':
      return { path: '/requests/leaves', queryParams: { echeances: '1', ...focus } };
    // Rappel à l'employé : ses soldes du type de congé concerné.
    case 'LEAVE_BALANCE_REMINDER':
      return { path: '/requests/leaves', queryParams: focus };
    // Événement du calendrier : le calendrier s'ouvre au mois de l'événement.
    case 'CALENDAR_EVENT':
      return { path: '/requests/leaves', queryParams: { calendrier: '1', ...focus } };
    // Remplacement à assurer : le congé est celui d'un collègue, pas une demande à montrer.
    // Fiche fonctionnelle attribuée ou mise à jour : l'employé la lit dans son espace.
    case 'JOB_SHEET_ASSIGNED':
    case 'JOB_SHEET_UPDATED':
      return { path: '/job-sheets', queryParams: focus };
    case 'LEAVE_INTERIM_ASSIGNED':
      return { path: '/requests/leaves', queryParams: {} };
    case 'LEGAL_DEADLINE_DUE':
      return { path: '/administration/legal', queryParams: focus };
    // Demande soumise, étape validée, décision : la demande dans « Demandes » / « Mes demandes ».
    case 'TRAINING_REQUEST_SUBMITTED':
    case 'TRAINING_REQUEST_DECIDED':
    case 'TRAINING_REQUEST_UPDATED':
      return { path: '/training/requests', queryParams: focus };
    // Formation à présence obligatoire : sa carte dans le catalogue.
    case 'TRAINING_REQUIRED':
      return { path: '/training/catalog', queryParams: focus };
    // Inscription à un cours : l'inscription à ce cours.
    case 'TRAINING_ENROLLED':
      return { path: '/training/enrollments', queryParams: focus };
    // Tâche assignée (la tâche) ou ajout à un projet (la carte du projet).
    case 'PROJECT_MEMBER_ADDED':
    case 'PROJECT_TASK_ASSIGNED':
      return { path: '/projects/my-work', queryParams: focus };
    case 'CERTIFICATE_REQUEST_SUBMITTED':
    case 'CERTIFICATE_REQUEST_DECIDED':
      return { path: '/requests/certificates', queryParams: focus };
    case 'ABSENCE_REQUEST_SUBMITTED':
    case 'ABSENCE_REQUEST_DECIDED':
      return { path: '/requests/absences', queryParams: focus };
    case 'RESIGNATION_SUBMITTED':
    case 'RESIGNATION_DECIDED':
    case 'RESIGNATION_UPDATED':
      return { path: '/requests/resignations', queryParams: focus };
    // Demandes de congé : soumise, décidée, annulée.
    default:
      return { path: '/requests/leaves', queryParams: focus };
  }
}

@Component({
  selector: 'app-notification-center',
  host: {
    '(document:pointerdown)': 'closeOnOutside($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
  template: `
    <div class="notification-center">
      <button
        class="notification-toggle"
        type="button"
        [attr.aria-label]="
          unreadCount() > 0 ? 'Notifications : ' + unreadCount() + ' non lue(s)' : 'Notifications'
        "
        [title]="
          unreadCount() > 0 ? unreadCount() + ' notification(s) non lue(s)' : 'Notifications'
        "
        [attr.aria-expanded]="open()"
        [class.has-unread]="unreadCount() > 0"
        [class.ringing]="ringing()"
        (click)="toggle()"
      >
        <svg class="bell" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        @if (unreadCount() > 0) {
          <span class="badge" aria-hidden="true">{{
            unreadCount() > 99 ? '99+' : unreadCount()
          }}</span>
        }
      </button>

      @if (open()) {
        <section class="notification-panel" aria-label="Notifications">
          <div class="panel-heading">
            <strong>Notifications</strong>
            @if (newCount() > 0) {
              <span class="unread-label"
                >{{ newCount() }} nouvelle{{ newCount() > 1 ? 's' : '' }}</span
              >
            }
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
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 0.6rem;
      color: var(--text-2);
      cursor: pointer;
      display: inline-flex;
      height: 2.6rem;
      justify-content: center;
      position: relative;
      transition:
        background 0.15s,
        border-color 0.15s,
        color 0.15s;
      width: 2.6rem;
    }
    .notification-toggle:hover,
    .notification-toggle[aria-expanded='true'] {
      background: var(--accent-soft);
      border-color: var(--accent-line);
      color: var(--accent-text);
    }
    .bell {
      fill: none;
      height: 1.3rem;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 1.9;
      width: 1.3rem;
    }
    .has-unread .bell,
    .ringing .bell {
      animation: ring 0.9s ease-in-out 1;
      transform-origin: 50% 10%;
    }
    @keyframes ring {
      0%,
      100% {
        transform: rotate(0);
      }
      20% {
        transform: rotate(14deg);
      }
      40% {
        transform: rotate(-12deg);
      }
      60% {
        transform: rotate(8deg);
      }
      80% {
        transform: rotate(-4deg);
      }
    }
    .badge {
      align-items: center;
      background: var(--danger);
      border: 2px solid var(--surface);
      border-radius: 999px;
      color: #fff;
      display: inline-flex;
      font-size: 0.68rem;
      font-weight: 700;
      height: 1.25rem;
      justify-content: center;
      line-height: 1;
      min-width: 1.25rem;
      padding: 0 0.3rem;
      position: absolute;
      right: -0.45rem;
      top: -0.45rem;
    }
    .unread-label {
      background: var(--danger-soft);
      border-radius: 999px;
      color: var(--danger-text);
      font-size: 0.72rem;
      margin-left: 0.4rem;
      padding: 0.1rem 0.5rem;
    }
    .notification-panel {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 0.7rem;
      box-shadow: var(--shadow-md);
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
      border-bottom: 1px solid var(--divider);
      display: flex;
      justify-content: space-between;
      padding: 0.8rem 0.9rem;
    }
    .notification-list {
      display: grid;
    }
    .notification-item {
      background: var(--surface);
      border: 0;
      border-bottom: 1px solid var(--divider);
      color: var(--text);
      cursor: pointer;
      display: grid;
      gap: 0.3rem;
      padding: 0.8rem 0.9rem;
      text-align: left;
      width: 100%;
    }
    .notification-item:hover {
      background: var(--surface-2);
    }
    .notification-item.unread {
      background: var(--accent-soft);
    }
    .notification-item span {
      font-size: 0.85rem;
      line-height: 1.4;
    }
    .notification-item small,
    .empty {
      color: var(--text-3);
      font-size: 0.75rem;
    }
    .empty {
      padding: 0.7rem 0.9rem;
    }
    .notification-error {
      color: var(--danger-text);
      font-size: 0.8rem;
      padding: 0 0.9rem;
    }
  `,
})
export class NotificationCenterComponent implements OnInit {
  private readonly api = inject(NotificationsApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly realtime = inject(NotificationsRealtimeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private ringTimer?: ReturnType<typeof setTimeout>;

  readonly unreadCount = signal(0);
  /** Non lues au moment de l'ouverture du panneau (surlignées « nouvelles »). */
  readonly newCount = signal(0);
  readonly items = signal<AppNotification[]>([]);
  readonly open = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  /** Secoue la cloche à l’arrivée d’une notification en temps réel. */
  readonly ringing = signal(false);

  ngOnInit(): void {
    // Le WebSocket prévient dès qu'une notification arrive ou est lue ailleurs. En secours,
    // le compteur est relu toutes les 30 s sans WebSocket (toutes les 2 min avec), à chaque
    // changement de page et quand l'onglet redevient visible.
    merge(
      timer(0, 30_000).pipe(filter((tick) => tick % 4 === 0 || !this.realtime.connected())),
      this.realtime.created$,
      this.realtime.changed$,
      this.router.events.pipe(filter((event) => event instanceof NavigationEnd)),
      fromEvent(document, 'visibilitychange').pipe(
        filter(() => document.visibilityState === 'visible'),
      ),
    )
      .pipe(
        debounceTime(300),
        // Une erreur passagère ne doit pas arrêter l'actualisation du compteur.
        switchMap(() => this.api.unreadCount().pipe(catchError(() => EMPTY))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (count) => this.unreadCount.set(count),
        error: () => this.error.set('Le nombre de notifications n’a pas pu être actualisé.'),
      });

    // Défilement de la page (ou d'une zone de la page) : le panneau se ferme.
    // Capture : l'événement « scroll » ne remonte pas depuis les zones qui défilent.
    fromEvent<Event>(document, 'scroll', { capture: true, passive: true })
      .pipe(
        filter(() => this.open()),
        filter((event) => !this.isInside(event.target)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.open.set(false));

    this.realtime.created$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.ring();
      // Panneau ouvert : la nouvelle notification s'affiche tout de suite.
      if (this.open()) this.load();
    });
    this.destroyRef.onDestroy(() => clearTimeout(this.ringTimer));
  }

  private ring(): void {
    clearTimeout(this.ringTimer);
    this.ringing.set(false);
    // Laisse le navigateur retirer la classe pour rejouer l'animation.
    setTimeout(() => this.ringing.set(true));
    this.ringTimer = setTimeout(() => this.ringing.set(false), 1_000);
  }

  /** Clic ou appui en dehors de la cloche et du panneau : le panneau se ferme. */
  closeOnOutside(event: Event): void {
    if (this.open() && !this.isInside(event.target)) this.open.set(false);
  }

  private isInside(target: EventTarget | null): boolean {
    return target instanceof Node && this.host.nativeElement.contains(target);
  }

  toggle(): void {
    const shouldOpen = !this.open();
    this.open.set(shouldOpen);
    if (shouldOpen) this.load();
  }

  /**
   * Ouvrir le panneau vaut lecture : les notifications non lues sont marquées comme lues
   * côté serveur et le compteur repasse à 0. Elles restent surlignées « nouvelles »
   * le temps de cette ouverture.
   */
  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.list().subscribe({
      next: (items) => {
        this.items.set(items);
        const unread = items.filter((item) => !item.readAt).length;
        this.newCount.set(unread);
        if (unread > 0 || this.unreadCount() > 0) this.markAllRead();
      },
      error: () => this.error.set('Les notifications n’ont pas pu être chargées.'),
      complete: () => this.loading.set(false),
    });
  }

  openNotification(item: AppNotification): void {
    this.open.set(false);
    const target = notificationTarget(item);
    void this.router.navigate([target.path], { queryParams: target.queryParams });
  }

  private markAllRead(): void {
    this.api.markAllRead().subscribe({
      next: () => this.unreadCount.set(0),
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
