import { Component, computed, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  CALENDAR_EVENT_LABELS,
  LeavePlanningApiService,
  ReviewCalendar,
  ReviewFocus,
} from '../../../core/leaves/leave-planning-api.service';
import { LeaveRequest, LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { BuildOptions, formatShortDate, shiftMonth, todayIso } from './calendar-grid';
import { LeaveCalendarComponent } from './leave-calendar.component';

type Verdict = 'critical' | 'conflict' | 'pending' | 'ok';

/**
 * Examen d'une demande de congé avant décision : le calendrier du mois (congés validés,
 * souhaités, événements, projets) avec la demande mise en avant et les jours où l'équipe
 * serait réduite, puis Approuver / Refuser.
 */
@Component({
  selector: 'app-leave-review-dialog',
  imports: [FormsModule, LeaveCalendarComponent],
  templateUrl: './leave-review-dialog.component.html',
  styleUrls: ['../../../shared/page.scss', './leave-review-dialog.component.scss'],
})
export class LeaveReviewDialogComponent {
  private readonly planningApi = inject(LeavePlanningApiService);
  private readonly leavesApi = inject(LeavesApiService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  /** Demande à examiner ; null = fenêtre fermée. */
  readonly request = input<LeaveRequest | null>(null);
  /** Une décision a été enregistrée : le parent recharge ses listes. */
  readonly decided = output<void>();
  readonly closed = output<void>();

  readonly data = signal<ReviewCalendar | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly done = signal<'APPROVE' | 'REJECT' | null>(null);
  note = '';

  readonly formatDate = formatShortDate;
  readonly eventLabels = CALENDAR_EVENT_LABELS;

  readonly focus = computed(() => this.data()?.focus ?? null);

  readonly options = computed<BuildOptions>(() => {
    const focus = this.focus();
    return focus
      ? {
          focusId: focus.request.id,
          focusStart: focus.request.startDate,
          focusEnd: focus.request.endDate,
          days: focus.days,
          today: todayIso(),
        }
      : { today: todayIso() };
  });

  readonly criticalDays = computed(() => this.focus()?.days.filter((day) => day.critical) ?? []);
  readonly conflictDays = computed(() => this.focus()?.days.filter((day) => day.absent.length > 0) ?? []);
  readonly pendingDays = computed(
    () => this.focus()?.days.filter((day) => day.pending.length > 0 && day.absent.length === 0) ?? [],
  );

  readonly verdict = computed<Verdict>(() => {
    if (this.criticalDays().length) return 'critical';
    if (this.conflictDays().length) return 'conflict';
    if (this.pendingDays().length) return 'pending';
    return 'ok';
  });

  /** Événements et jalons de projet (du mois affiché) qui tombent pendant la demande. */
  readonly noticeable = computed(() => {
    const data = this.data();
    const focus = this.focus();
    if (!data || !focus) return [];
    const start = focus.request.startDate.slice(0, 10);
    const end = focus.request.endDate.slice(0, 10);
    const items: { kind: 'event' | 'project'; label: string; when: string }[] = [];
    for (const event of data.events) {
      if (event.startDate.slice(0, 10) <= end && event.endDate.slice(0, 10) >= start) {
        items.push({
          kind: 'event',
          label: `${this.eventLabels[event.type]} : ${event.title}`,
          when: this.range(event.startDate, event.endDate),
        });
      }
    }
    for (const project of data.projects) {
      for (const [date, label] of [
        [project.startDate, `Début du projet ${project.name}`],
        [project.endDate, `Fin du projet ${project.name}`],
      ] as const) {
        const day = date.slice(0, 10);
        if (day >= start && day <= end) {
          items.push({ kind: 'project', label, when: formatShortDate(day) });
        }
      }
    }
    return items;
  });

  constructor() {
    effect(() => {
      const request = this.request();
      const element = this.dialog()?.nativeElement;
      if (!element) return;
      if (request && !element.open) {
        this.reset();
        element.showModal();
        this.load(request.id);
      } else if (!request && element.open) {
        element.close();
      }
    });
  }

  range(start: string, end: string): string {
    return start.slice(0, 10) === end.slice(0, 10)
      ? formatShortDate(start)
      : `${formatShortDate(start)} → ${formatShortDate(end)}`;
  }

  absentText(day: { absent: string[]; pending: string[] }): string {
    return day.absent.length ? day.absent.join(', ') : day.pending.join(', ');
  }

  shift(offset: number): void {
    const data = this.data();
    const request = this.request();
    if (!data || !request) return;
    const next = shiftMonth(data.year, data.month, offset);
    this.load(request.id, next.year, next.month);
  }

  decide(decision: 'APPROVE' | 'REJECT'): void {
    const request = this.request();
    if (!request) return;
    if (decision === 'REJECT' && this.note.trim().length < 3) {
      this.error.set('Expliquez le refus en quelques mots (3 caractères minimum) : l’employé le verra.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.leavesApi.decideRequest(request.id, decision, this.note.trim() || undefined).subscribe({
      next: () => {
        this.saving.set(false);
        this.done.set(decision);
        this.decided.emit();
        // Recharge le mois : la demande approuvée prend la couleur des congés validés.
        const data = this.data();
        this.load(request.id, data?.year, data?.month);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(
          apiErrorMessage(error, 'La décision n’a pas pu être enregistrée. Vérifiez le solde et que la demande est encore en attente.'),
        );
      },
    });
  }

  /** « Équipe web » ou « Département Ventes », sans répéter le mot s'il est déjà dans le nom. */
  groupLabel(group: ReviewFocus['group']): string {
    const prefix = group.kind === 'TEAM' ? 'Équipe' : 'Département';
    const name = group.name ?? '';
    return name.toLowerCase().startsWith(prefix.toLowerCase()) ? name : `${prefix} ${name}`.trim();
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }

  onClosed(): void {
    this.closed.emit();
  }

  private load(requestId: string, year?: number, month?: number): void {
    this.loading.set(true);
    this.planningApi.reviewCalendar(requestId, year, month).subscribe({
      next: (data) => {
        this.data.set(data);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Le calendrier de la demande n’a pas pu être chargé.'));
      },
    });
  }

  private reset(): void {
    this.data.set(null);
    this.error.set('');
    this.done.set(null);
    this.saving.set(false);
    this.note = '';
  }
}
