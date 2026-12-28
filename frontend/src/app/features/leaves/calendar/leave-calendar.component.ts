import { Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { CALENDAR_EVENT_LABELS, CalendarEvent, PlanningMonth } from '../../../core/leaves/leave-planning-api.service';
import {
  BuildOptions,
  buildMonth,
  CalendarCell,
  CalendarItem,
  monthLabel,
  specificShort,
  specificTitle,
} from './calendar-grid';

/**
 * Calendrier mensuel des congés : congés validés et souhaités, demande examinée, alertes
 * d'équipe, événements, début et fin des projets, jours fériés — avec sa légende.
 */
@Component({
  selector: 'app-leave-calendar',
  templateUrl: './leave-calendar.component.html',
  styleUrls: ['../../../shared/page.scss', './leave-calendar.component.scss'],
})
export class LeaveCalendarComponent {
  readonly data = input<PlanningMonth | null>(null);
  readonly options = input<BuildOptions>({});
  readonly loading = input(false);
  /** Mode examen d'une demande : la légende montre la demande et les alertes d'équipe. */
  readonly review = input(false);
  /** Cases et événements cliquables (gestion des événements par les RH). */
  readonly editable = input(false);
  readonly maxItems = input(3);

  readonly shift = output<number>();
  readonly dayClick = output<string>();
  readonly eventClick = output<CalendarEvent>();

  private readonly dayDialog = viewChild<ElementRef<HTMLDialogElement>>('dayDialog');
  /** Case ouverte dans la fenêtre « tout le détail du jour » (lien « +N autres »). */
  readonly openedDay = signal<CalendarCell | null>(null);

  readonly weekdays = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  readonly cells = computed(() => {
    const data = this.data();
    return data ? buildMonth(data, this.options()) : [];
  });
  /** Légende : repos partiels (une partie des entreprises) présents ce mois-ci. */
  readonly hasPartialDaysOff = computed(() => this.cells().some((cell) => cell.dayOff === 'partial'));
  /** Légende : employés à horaire spécifique ce mois-ci. */
  readonly hasSpecific = computed(() => this.cells().some((cell) => !!cell.specific));
  readonly specificShort = specificShort;
  readonly specificTitle = specificTitle;
  readonly label = computed(() => {
    const data = this.data();
    return data ? monthLabel(data.year, data.month) : '';
  });

  cellClass(cell: CalendarCell): string {
    const classes = ['cell', `alert-${cell.alert}`];
    if (cell.day === null) classes.push('outside');
    if (cell.dayOff) classes.push(cell.dayOff === 'full' ? 'day-off' : 'day-off-partial');
    if (cell.today) classes.push('today');
    if (cell.holiday) classes.push('holiday');
    if (cell.inFocus) classes.push('in-focus');
    if (this.editable() && cell.day !== null) classes.push('clickable');
    return classes.join(' ');
  }

  chipClass(item: CalendarItem): string {
    return `chip chip-${item.kind}${item.highlight ? ' highlight' : ''}${item.event && this.editable() ? ' clickable' : ''}`;
  }

  visible(cell: CalendarCell): CalendarItem[] {
    return cell.items.slice(0, this.maxItems());
  }

  hidden(cell: CalendarCell): CalendarItem[] {
    return cell.items.slice(this.maxItems());
  }

  hiddenTitle(cell: CalendarCell): string {
    return this.hidden(cell)
      .map((item) => item.title)
      .join('\n');
  }

  /** Infobulle de la case : alerte d'équipe, sinon jour de repos. */
  cellTitle(cell: CalendarCell): string {
    return [cell.alertLabel, cell.dayOffLabel].filter(Boolean).join('\n');
  }

  alertText(cell: CalendarCell): string {
    switch (cell.alert) {
      case 'critical':
        return 'Équipe vide';
      case 'conflict':
        return 'Absence';
      case 'pending':
        return 'En attente';
      default:
        return '';
    }
  }

  /** « +N autres » : toutes les informations du jour dans une fenêtre. */
  openDay(cell: CalendarCell, event: Event): void {
    event.stopPropagation();
    this.openedDay.set(cell);
    this.dayDialog()?.nativeElement.showModal();
  }

  closeDay(): void {
    this.dayDialog()?.nativeElement.close();
  }

  /** Depuis la fenêtre du jour : modifier un événement (RH). */
  editFromDay(item: CalendarItem): void {
    if (this.editable() && item.event) {
      this.closeDay();
      this.eventClick.emit(item.event);
    }
  }

  addFromDay(date: string): void {
    this.closeDay();
    this.dayClick.emit(date);
  }

  dayTitle(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    const label = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, day)));
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  kindLabel(item: CalendarItem): string {
    switch (item.kind) {
      case 'focus':
        return 'Demande examinée';
      case 'approved':
        return item.highlight ? 'Demande examinée · validée' : 'Congé validé';
      case 'pending':
        return 'Congé souhaité';
      case 'event':
        return item.event ? CALENDAR_EVENT_LABELS[item.event.type] : 'Événement';
      case 'project-start':
        return 'Début de projet';
      case 'project-end':
        return 'Fin de projet';
      case 'holiday':
        return 'Jour férié';
    }
  }

  onDay(cell: CalendarCell): void {
    if (this.editable() && cell.date) {
      this.dayClick.emit(cell.date);
    }
  }

  onChip(item: CalendarItem, event: MouseEvent): void {
    if (this.editable() && item.event) {
      event.stopPropagation();
      this.eventClick.emit(item.event);
    }
  }
}
