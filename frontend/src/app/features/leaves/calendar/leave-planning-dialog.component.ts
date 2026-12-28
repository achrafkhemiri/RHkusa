import { Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  CALENDAR_EVENT_LABELS,
  CalendarAudience,
  CalendarEvent,
  EventAudiences,
  CalendarEventType,
  LeavePlanningApiService,
  PlanningMonth,
} from '../../../core/leaves/leave-planning-api.service';
import { BuildOptions, formatShortDate, shiftMonth, todayIso } from './calendar-grid';
import { AudienceTreeComponent } from './audience-tree.component';
import { LeaveCalendarComponent } from './leave-calendar.component';
import { FocusTargetDirective } from '../../../shared/focus-target';

interface EventDraft {
  id: string | null;
  title: string;
  type: CalendarEventType;
  startDate: string;
  endDate: string;
  description: string;
  audience: CalendarAudience;
  targetIds: string[];
  notify: boolean;
}

/**
 * Calendrier (bouton « Calendrier ») : congés validés et souhaités,
 * événements, début et fin des projets, jours fériés. Les RH y ajoutent les événements
 * (livraison, réunion, fermeture…) : clic sur un jour pour créer, sur un événement pour modifier.
 */
@Component({
  selector: 'app-leave-planning-dialog',
  imports: [FormsModule, LeaveCalendarComponent, AudienceTreeComponent, FocusTargetDirective],
  templateUrl: './leave-planning-dialog.component.html',
  styleUrls: ['../../../shared/page.scss', './leave-planning-dialog.component.scss'],
})
export class LeavePlanningDialogComponent {
  private readonly api = inject(LeavePlanningApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly eventDialog = viewChild<ElementRef<HTMLDialogElement>>('eventDialog');

  /** Créer, modifier et supprimer les événements (leave.event.manage). */
  readonly canManage = input(false);
  /** Voit les congés de tous (leave.all.read) : filtre par équipe. */
  readonly seesAll = input(false);

  readonly data = signal<PlanningMonth | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly eventError = signal('');
  readonly success = signal('');
  readonly teamFilter = signal('');
  /** Branches, départements, équipes et employés (chargés à la première ouverture du formulaire). */
  readonly audienceLists = signal<EventAudiences | null>(null);
  /** Public choisi dans le formulaire. */
  readonly draftAudience = signal<CalendarAudience>('ALL');
  readonly draftTargets = signal<string[]>([]);
  draft: EventDraft = this.emptyDraft(todayIso());

  readonly eventTypes: CalendarEventType[] = ['EVENT', 'DELIVERY', 'MEETING', 'CLOSURE', 'TRAINING'];
  readonly eventLabels = CALENDAR_EVENT_LABELS;
  readonly formatDate = formatShortDate;
  readonly options: BuildOptions = { today: todayIso() };

  /** Équipes présentes dans les congés et les horaires spécifiques du mois (filtre des RH). */
  readonly teams = computed(() => {
    const data = this.data();
    const specific = (data?.specificDays ?? []).flatMap((day) => [...day.resting, ...day.working]);
    return [
      ...new Set(
        [...(data?.leaves ?? []).map((leave) => leave.employee.team), ...specific.map((person) => person.team)].filter(
          (team): team is string => !!team,
        ),
      ),
    ].sort();
  });

  readonly shown = computed<PlanningMonth | null>(() => {
    const data = this.data();
    const team = this.teamFilter();
    if (!data || !team) return data;
    const inTeam = (person: { team: string | null }) => person.team === team;
    return {
      ...data,
      leaves: data.leaves.filter((leave) => leave.employee.team === team),
      specificDays: (data.specificDays ?? [])
        .map((day) => ({ ...day, resting: day.resting.filter(inTeam), working: day.working.filter(inTeam) }))
        .filter((day) => day.resting.length || day.working.length),
    };
  });

  readonly approvedCount = computed(() => this.shown()?.leaves.filter((leave) => leave.status === 'APPROVED').length ?? 0);
  readonly pendingCount = computed(() => this.shown()?.leaves.filter((leave) => leave.status === 'PENDING').length ?? 0);

  open(at?: { year: number; month: number }): void {
    const element = this.dialog()?.nativeElement;
    if (!element) return;
    this.error.set('');
    this.success.set('');
    if (!element.open) element.showModal();
    const now = new Date();
    this.load(
      at?.year ?? this.data()?.year ?? now.getFullYear(),
      at?.month ?? this.data()?.month ?? now.getMonth() + 1,
    );
  }

  /** Ouvre le calendrier au mois de l'événement (clic sur une notification), qui y est surligné. */
  openOnEvent(id: string): void {
    this.api.locateEvent(id).subscribe({
      next: (located) => this.open(located),
      error: () => {
        this.open();
        this.error.set('Cet événement n’existe plus ou ne vous concerne plus.');
      },
    });
  }

  /**
   * Clic hors de la fenêtre (sur le fond assombri) : elle se ferme. Le clic sur le fond
   * vise l'élément <dialog> lui-même, un clic dans la fenêtre vise son contenu.
   */
  closeOnBackdrop(event: MouseEvent): void {
    const dialog = event.currentTarget;
    if (!(dialog instanceof HTMLDialogElement) || event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const outside =
      event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (outside) dialog.close();
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }

  shift(offset: number): void {
    const data = this.data();
    if (!data) return;
    const next = shiftMonth(data.year, data.month, offset);
    this.load(next.year, next.month);
  }

  range(start: string, end: string): string {
    return start.slice(0, 10) === end.slice(0, 10)
      ? formatShortDate(start)
      : `${formatShortDate(start)} → ${formatShortDate(end)}`;
  }

  // ── Événements ──

  newEvent(date?: string): void {
    if (!this.canManage()) return;
    this.draft = this.emptyDraft(date ?? this.defaultDay());
    this.openEventForm();
  }

  editEvent(event: CalendarEvent): void {
    if (!this.canManage()) return;
    this.draft = {
      id: event.id,
      title: event.title,
      type: event.type,
      startDate: event.startDate.slice(0, 10),
      endDate: event.endDate.slice(0, 10),
      description: event.description ?? '',
      // Anciens événements (par branche, équipe…) : repris comme une sélection.
      audience: !event.audience || event.audience === 'ALL' ? 'ALL' : 'GROUPS',
      targetIds: [...(event.targetIds ?? [])],
      notify: false,
    };
    this.openEventForm();
  }

  setAudience(audience: CalendarAudience): void {
    if (audience === this.draft.audience) return;
    this.draft.audience = audience;
    this.draftAudience.set(audience);
  }

  /** Sélection de l'arbre (branches, départements, équipes, personnes mêlés). */
  onTargets(ids: string[]): void {
    this.setTargets(ids);
  }

  closeEvent(): void {
    this.eventDialog()?.nativeElement.close();
  }

  onStartChange(value: string): void {
    this.draft.startDate = value;
    if (!this.draft.endDate || this.draft.endDate < value) {
      this.draft.endDate = value;
    }
  }

  saveEvent(): void {
    const draft = this.draft;
    if (draft.title.trim().length < 2) {
      this.eventError.set('Donnez un titre à l’événement (2 caractères minimum).');
      return;
    }
    if (!draft.startDate || !draft.endDate || draft.endDate < draft.startDate) {
      this.eventError.set('La date de fin doit être le même jour ou après la date de début.');
      return;
    }
    if (draft.audience !== 'ALL' && !draft.targetIds.length) {
      this.eventError.set('Choisissez au moins une branche, un département, une équipe ou une personne.');
      return;
    }
    const payload = {
      title: draft.title.trim(),
      type: draft.type,
      startDate: draft.startDate,
      endDate: draft.endDate,
      description: draft.description.trim() || undefined,
      audience: draft.audience,
      targetIds: draft.audience === 'ALL' ? [] : draft.targetIds,
      notify: draft.id ? undefined : draft.notify,
    };
    this.saving.set(true);
    const request = draft.id ? this.api.updateEvent(draft.id, payload) : this.api.createEvent(payload);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.closeEvent();
        const notified = (saved as { notified?: number }).notified ?? 0;
        this.success.set(
          draft.id
            ? `Événement « ${payload.title} » modifié.`
            : `Événement « ${payload.title} » ajouté au calendrier${notified ? ` : ${notified} personne(s) prévenue(s)` : ''}.`,
        );
        this.reload();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.eventError.set(apiErrorMessage(error, 'L’événement n’a pas pu être enregistré.'));
      },
    });
  }

  async deleteEvent(): Promise<void> {
    const id = this.draft.id;
    if (!id) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer cet événement ?',
      details: [{ label: 'Événement', value: this.draft.title }],
    });
    if (!confirmed) return;
    this.saving.set(true);
    this.api.deleteEvent(id).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeEvent();
        this.success.set('Événement supprimé.');
        this.reload();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.eventError.set(apiErrorMessage(error, 'L’événement n’a pas pu être supprimé.'));
      },
    });
  }

  private setTargets(ids: string[]): void {
    this.draft.targetIds = ids;
    this.draftTargets.set(ids);
  }

  private openEventForm(): void {
    this.eventError.set('');
    this.draftAudience.set(this.draft.audience);
    this.draftTargets.set(this.draft.targetIds);
    this.eventDialog()?.nativeElement.showModal();
    if (!this.audienceLists()) {
      this.api.audiences().subscribe({
        next: (lists) => this.audienceLists.set(lists),
        error: (error: unknown) =>
          this.eventError.set(apiErrorMessage(error, 'Impossible de charger les équipes, départements et employés.')),
      });
    }
  }

  private reload(): void {
    const data = this.data();
    if (data) this.load(data.year, data.month);
  }

  private load(year: number, month: number): void {
    this.loading.set(true);
    this.error.set('');
    this.api.planning(year, month).subscribe({
      next: (data) => {
        this.data.set(data);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger le calendrier des congés.'));
      },
    });
  }

  /** Premier jour du mois affiché, ou aujourd'hui s'il est dans ce mois. */
  private defaultDay(): string {
    const data = this.data();
    const today = todayIso();
    if (!data) return today;
    const prefix = `${data.year}-${String(data.month).padStart(2, '0')}`;
    return today.startsWith(prefix) ? today : `${prefix}-01`;
  }

  private emptyDraft(date: string): EventDraft {
    return {
      id: null,
      title: '',
      type: 'EVENT',
      startDate: date,
      endDate: date,
      description: '',
      audience: 'ALL',
      targetIds: [],
      notify: true,
    };
  }
}
