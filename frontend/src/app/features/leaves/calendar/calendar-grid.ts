import {
  CALENDAR_EVENT_LABELS,
  CalendarEvent,
  PlanningLeave,
  PlanningMonth,
  ReviewDay,
  SpecificScheduleDay,
} from '../../../core/leaves/leave-planning-api.service';

/** Nature d'une pastille dans une case : sa couleur vient de là (voir la légende). */
export type CalendarItemKind =
  | 'focus'
  | 'approved'
  | 'pending'
  | 'event'
  | 'project-start'
  | 'project-end'
  | 'holiday';

export interface CalendarItem {
  kind: CalendarItemKind;
  label: string;
  /** Infobulle : le détail complet. */
  title: string;
  /** Pastille de la demande examinée (même une fois approuvée). */
  highlight?: boolean;
  event?: CalendarEvent;
}

/** Alerte d'équipe d'un jour de la demande examinée. */
export type CalendarAlert = 'none' | 'pending' | 'conflict' | 'critical';

export interface CalendarCell {
  date: string | null;
  day: number | null;
  weekend: boolean;
  /** Jour de repos de l'horaire : pour toutes les entreprises affichées, ou une partie. */
  dayOff: 'full' | 'partial' | null;
  dayOffLabel: string;
  today: boolean;
  holiday: string | null;
  inFocus: boolean;
  alert: CalendarAlert;
  alertLabel: string;
  items: CalendarItem[];
  /** Employés à horaire spécifique au repos (l'entreprise travaille) ou au travail (jour de repos). */
  specific: SpecificScheduleDay | null;
}

/** Infobulle de l'indication « horaire spécifique » d'une case. */
export function specificTitle(day: SpecificScheduleDay): string {
  const list = (people: SpecificScheduleDay['resting']) =>
    people.map((person) => `${person.name} (${person.schedule})`).join(', ');
  return [
    day.resting.length ? `Au repos (horaire spécifique) : ${list(day.resting)}` : '',
    day.working.length ? `Au travail (horaire spécifique) : ${list(day.working)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Texte court de l'indication : « 1 repos », « 2 au travail », « 1 repos · 2 trav. ». */
export function specificShort(day: SpecificScheduleDay): string {
  const resting = day.resting.length;
  const working = day.working.length;
  if (resting && working) return `${resting} repos · ${working} trav.`;
  return resting ? `${resting} repos` : `${working} au travail`;
}

export interface BuildOptions {
  /** Demande examinée : mise en avant, et ses jours colorés selon l'équipe. */
  focusId?: string;
  focusStart?: string;
  focusEnd?: string;
  days?: ReviewDay[];
  today?: string;
}

const day = (value: string) => value.slice(0, 10);

/** Le congé couvre-t-il ce jour comme jour de congé (hors repos et fériés non décomptés) ? */
function leaveCovers(leave: PlanningLeave, iso: string): boolean {
  return day(leave.startDate) <= iso && day(leave.endDate) >= iso && !leave.offDays?.includes(iso);
}

export function formatShortDate(value: string): string {
  const [year, month, date] = day(value).split('-');
  return `${date}/${month}/${year}`;
}

function period(start: string, end: string): string {
  return day(start) === day(end)
    ? `le ${formatShortDate(start)}`
    : `du ${formatShortDate(start)} au ${formatShortDate(end)}`;
}

/** Cases du mois, du lundi au dimanche ; les cases hors du mois sont vides. */
export function buildMonth(data: PlanningMonth, options: BuildOptions = {}): CalendarCell[] {
  const { year, month } = data;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const holidays = new Map(data.holidays.map((holiday) => [holiday.date, holiday.name]));
  const analysis = new Map((options.days ?? []).map((item) => [item.date, item]));
  const daysOff = data.daysOff ? new Map(data.daysOff.map((item) => [item.date, item])) : null;
  const specificDays = new Map((data.specificDays ?? []).map((item) => [item.date, item]));
  const focusLeave = options.focusId ? data.leaves.find((leave) => leave.id === options.focusId) : undefined;
  const empty = (): CalendarCell => ({
    date: null,
    day: null,
    weekend: false,
    dayOff: null,
    dayOffLabel: '',
    today: false,
    holiday: null,
    inFocus: false,
    alert: 'none',
    alertLabel: '',
    items: [],
    specific: null,
  });

  const cells: CalendarCell[] = Array.from({ length: firstWeekday }, empty);
  for (let date = 1; date <= daysInMonth; date += 1) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
    const weekday = (firstWeekday + date - 1) % 7;
    // Les jours de repos et fériés de la demande ne sont pas des jours de congé.
    const inFocus =
      !!options.focusStart &&
      !!options.focusEnd &&
      iso >= day(options.focusStart) &&
      iso <= day(options.focusEnd) &&
      !focusLeave?.offDays?.includes(iso);
    const review = inFocus ? analysis.get(iso) : undefined;
    const cell: CalendarCell = {
      ...empty(),
      date: iso,
      day: date,
      weekend: weekday >= 5,
      ...dayOffOf(iso, weekday, daysOff),
      today: iso === options.today,
      holiday: holidays.get(iso) ?? null,
      inFocus,
      ...alertOf(review),
      items: [],
      specific: specificDays.get(iso) ?? null,
    };
    cell.items = itemsFor(iso, data, options, cell.holiday);
    cells.push(cell);
  }
  while (cells.length % 7 !== 0) {
    cells.push(empty());
  }
  return cells;
}

/** Repos d'après l'horaire de la société ; sans cette information : samedi et dimanche. */
function dayOffOf(
  iso: string,
  weekday: number,
  daysOff: Map<string, { partial: boolean; label: string }> | null,
): { dayOff: CalendarCell['dayOff']; dayOffLabel: string } {
  if (!daysOff) {
    return weekday >= 5 ? { dayOff: 'full', dayOffLabel: 'Jour de repos' } : { dayOff: null, dayOffLabel: '' };
  }
  const off = daysOff.get(iso);
  return off ? { dayOff: off.partial ? 'partial' : 'full', dayOffLabel: off.label } : { dayOff: null, dayOffLabel: '' };
}

function alertOf(review: ReviewDay | undefined): { alert: CalendarAlert; alertLabel: string } {
  if (!review) {
    return { alert: 'none', alertLabel: '' };
  }
  if (review.critical) {
    return { alert: 'critical', alertLabel: `Équipe vide : ${review.absent.join(', ')} absent(s)` };
  }
  if (review.absent.length) {
    return {
      alert: 'conflict',
      alertLabel: `${review.absent.length} collègue(s) absent(s) : ${review.absent.join(', ')}`,
    };
  }
  if (review.pending.length) {
    return {
      alert: 'pending',
      alertLabel: `${review.pending.length} autre(s) demande(s) en attente : ${review.pending.join(', ')}`,
    };
  }
  return { alert: 'none', alertLabel: '' };
}

function itemsFor(iso: string, data: PlanningMonth, options: BuildOptions, holiday: string | null): CalendarItem[] {
  const items: CalendarItem[] = [];
  if (holiday) {
    items.push({ kind: 'holiday', label: holiday, title: `Jour férié : ${holiday}` });
  }
  const leaves = data.leaves.filter((leave) => leaveCovers(leave, iso));
  const focus = leaves.find((leave) => leave.id === options.focusId);
  if (focus) {
    const approved = focus.status === 'APPROVED';
    items.push({
      kind: approved ? 'approved' : 'focus',
      highlight: true,
      label: focus.employee.name,
      title: `${focus.employee.name} — ${focus.leaveType} ${period(focus.startDate, focus.endDate)} (${
        approved ? 'congé validé' : 'demande examinée'
      })`,
    });
  }
  for (const event of data.events) {
    if (day(event.startDate) <= iso && day(event.endDate) >= iso) {
      items.push({
        kind: 'event',
        label: event.startTime ? `${event.startTime} · ${event.title}` : event.title,
        title: `${CALENDAR_EVENT_LABELS[event.type]} : ${event.title} ${period(event.startDate, event.endDate)}${
          event.startTime ? ` à ${event.startTime}` : ''
        }${
          event.description ? ` — ${event.description}` : ''
        }${event.audienceLabel ? ` · Pour : ${event.audienceLabel}` : ''}`,
        event,
      });
    }
  }
  for (const project of data.projects) {
    if (day(project.startDate) === iso) {
      items.push({ kind: 'project-start', label: `Début · ${project.name}`, title: `Début du projet ${project.name}` });
    }
    if (day(project.endDate) === iso) {
      items.push({ kind: 'project-end', label: `Fin · ${project.name}`, title: `Fin du projet ${project.name}` });
    }
  }
  for (const leave of leaves) {
    if (leave.id === options.focusId) {
      continue;
    }
    const approved = leave.status === 'APPROVED';
    items.push({
      kind: approved ? 'approved' : 'pending',
      label: leave.employee.name,
      title: `${leave.employee.name}${leave.employee.team ? ` (${leave.employee.team})` : ''} — ${leave.leaveType} ${period(
        leave.startDate,
        leave.endDate,
      )} (${approved ? 'congé validé' : 'congé souhaité, en attente'})`,
    });
  }
  return items;
}

export function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Mois voisin : { year, month } décalé de `offset` mois. */
export function shiftMonth(year: number, month: number, offset: number): { year: number; month: number } {
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}
