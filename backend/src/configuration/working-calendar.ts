/**
 * Calendrier de travail : quels jours sont travaillés, d'après le plan d'horaire
 * et les jours fériés. Fonctions pures, testées sans base de données.
 */

export const WEEK_DAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

/** Sans plan d'horaire configuré : du lundi au vendredi. */
export const DEFAULT_WORKING_DAYS: WeekDay[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
];

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CalendarSchedule {
  id: string;
  companyId?: string | null;
  isStandard: boolean;
  /** Horaire spécifique : ne s'applique qu'aux employés qui y sont affectés. */
  isSpecific?: boolean | null;
  startDate: Date | null;
  endDate: Date | null;
  workingDays: string[];
  priority: number;
}

/**
 * Horaires qui s'appliquent aux employés d'une entreprise (jours de repos propres à chacune) :
 * - l'entreprise n'a aucun horaire : horaires généraux ;
 * - elle a son horaire standard : uniquement ses horaires ;
 * - elle n'a que des horaires spéciaux : les siens, et l'horaire standard général le reste du temps.
 */
export function schedulesForCompany<T extends CalendarSchedule>(
  all: T[],
  companyId: string | null | undefined,
): T[] {
  // Les horaires spécifiques ne valent que pour leurs employés (schedulesForEmployee).
  const schedules = all.filter((schedule) => !schedule.isSpecific);
  const own = companyId
    ? schedules.filter((schedule) => schedule.companyId === companyId)
    : [];
  const general = schedules.filter((schedule) => !schedule.companyId);
  if (own.length === 0) return general;
  if (own.some((schedule) => schedule.isStandard)) return own;
  return [...own, ...general.filter((schedule) => schedule.isStandard)];
}

/**
 * Horaires qui s'appliquent à un employé : son horaire spécifique actif s'il en a un (il remplace
 * toute l'année l'horaire de son entreprise, horaires spéciaux datés compris), sinon ceux de son
 * entreprise. `schedules` : horaires actifs.
 */
export function schedulesForEmployee<T extends CalendarSchedule>(
  schedules: T[],
  companyId: string | null | undefined,
  workScheduleId?: string | null,
): T[] {
  const specific = workScheduleId
    ? schedules.find(
        (schedule) => schedule.id === workScheduleId && schedule.isSpecific,
      )
    : undefined;
  return specific
    ? [{ ...specific, isStandard: true }]
    : schedulesForCompany(schedules, companyId);
}

export interface CalendarHoliday {
  date: Date;
  isRecurring: boolean;
}

/**
 * Horaire applicable un jour donné : l'horaire spécial actif qui couvre ce jour
 * (le plus prioritaire, puis le plus récent), sinon l'horaire standard.
 */
export function scheduleForDate<T extends CalendarSchedule>(
  date: Date,
  schedules: T[],
): T | null {
  const special = schedules
    .filter(
      (schedule) =>
        !schedule.isStandard &&
        schedule.startDate &&
        schedule.endDate &&
        schedule.startDate <= date &&
        date <= schedule.endDate,
    )
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        (b.startDate?.getTime() ?? 0) - (a.startDate?.getTime() ?? 0),
    )[0];
  return special ?? schedules.find((schedule) => schedule.isStandard) ?? null;
}

export function isHoliday(date: Date, holidays: CalendarHoliday[]): boolean {
  return holidays.some((holiday) =>
    holiday.isRecurring
      ? holiday.date.getUTCMonth() === date.getUTCMonth() &&
        holiday.date.getUTCDate() === date.getUTCDate()
      : holiday.date.getTime() === date.getTime(),
  );
}

export function isWorkingDay(
  date: Date,
  schedules: CalendarSchedule[],
  holidays: CalendarHoliday[],
): boolean {
  const workingDays =
    scheduleForDate(date, schedules)?.workingDays ?? DEFAULT_WORKING_DAYS;
  return (
    workingDays.includes(WEEK_DAYS[date.getUTCDay()]) &&
    !isHoliday(date, holidays)
  );
}

/** Jours travaillés entre deux dates incluses (minuit UTC). */
export function countWorkingDays(
  startDate: Date,
  endDate: Date,
  schedules: CalendarSchedule[],
  holidays: CalendarHoliday[],
): number {
  let count = 0;
  for (
    let time = startDate.getTime();
    time <= endDate.getTime();
    time += DAY_MS
  ) {
    if (isWorkingDay(new Date(time), schedules, holidays)) {
      count += 1;
    }
  }
  return count;
}
