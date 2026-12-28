import {
  CalendarHoliday,
  CalendarSchedule,
  DEFAULT_WORKING_DAYS,
  isHoliday,
  scheduleForDate,
  schedulesForCompany,
  WEEK_DAYS,
} from '../configuration/working-calendar';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CompanyHoliday extends CalendarHoliday {
  companyId?: string | null;
}

/** Jour de repos de l'horaire (« Day Off »), hachuré dans le calendrier. */
export interface CalendarDayOff {
  date: string;
  /** Repos pour une partie seulement des entreprises affichées. */
  partial: boolean;
  label: string;
}

interface CompanyDays {
  /** Jours de repos de l'horaire. */
  rest: Set<string>;
  /** Jours non décomptés d'un congé : repos de l'horaire et jours fériés. */
  off: Set<string>;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Calendrier de travail d'un mois, par entreprise (chacune a ses horaires et ses jours
 * fériés), avec les mêmes règles que le décompte des congés (WorkCalendarService).
 */
export class MonthWorkCalendar {
  private readonly days: Date[] = [];
  private readonly cache = new Map<string, CompanyDays>();

  constructor(
    start: Date,
    end: Date,
    private readonly schedules: CalendarSchedule[],
    private readonly holidays: CompanyHoliday[],
  ) {
    const first = Date.UTC(
      start.getUTCFullYear(),
      start.getUTCMonth(),
      start.getUTCDate(),
    );
    for (let time = first; time <= end.getTime(); time += DAY_MS) {
      this.days.push(new Date(time));
    }
  }

  /**
   * Jours du congé (dans le mois) qui ne sont pas décomptés de son solde : repos de
   * l'horaire de son entreprise et jours fériés. Ils n'apparaissent pas comme jours de congé.
   */
  offDays(start: Date, end: Date, companyId: string | null): string[] {
    const from = iso(start);
    const to = iso(end);
    const { off } = this.of(companyId);
    return [...off].filter((day) => day >= from && day <= to);
  }

  /**
   * Jours de repos de l'horaire pour les entreprises affichées. Un jour de repos d'une partie
   * seulement d'entre elles est « partiel », avec leurs noms.
   */
  daysOff(companies: { id: string | null; name: string }[]): CalendarDayOff[] {
    const list = companies.length ? companies : [{ id: null, name: '' }];
    const result: CalendarDayOff[] = [];
    for (const date of this.days) {
      const day = iso(date);
      const resting = list.filter((company) =>
        this.of(company.id).rest.has(day),
      );
      if (!resting.length) continue;
      const partial = resting.length < list.length;
      result.push({
        date: day,
        partial,
        label: partial
          ? `Jour de repos : ${resting.map((company) => company.name).join(', ')}`
          : 'Jour de repos',
      });
    }
    return result;
  }

  private of(companyId: string | null): CompanyDays {
    const key = companyId ?? '';
    const cached = this.cache.get(key);
    if (cached) return cached;
    const schedules = schedulesForCompany(this.schedules, companyId);
    const holidays = this.holidays.filter(
      (holiday) => !holiday.companyId || holiday.companyId === companyId,
    );
    const rest = new Set<string>();
    const off = new Set<string>();
    for (const date of this.days) {
      const working =
        scheduleForDate(date, schedules)?.workingDays ?? DEFAULT_WORKING_DAYS;
      const isRest = !working.includes(WEEK_DAYS[date.getUTCDay()]);
      if (isRest) rest.add(iso(date));
      if (isRest || isHoliday(date, holidays)) off.add(iso(date));
    }
    const days = { rest, off };
    this.cache.set(key, days);
    return days;
  }
}
