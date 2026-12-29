import { WEEK_DAYS } from '../configuration/working-calendar';
import { weeklyMinutes } from '../configuration/work-regimes';

/** Plage de travail d'une journée, en minutes depuis minuit. */
export interface WorkSession {
  start: number;
  end: number;
}

/** Horaire d'un jour (horaire général, ou jour particulier). */
interface DaySession {
  startTime: string;
  endTime: string;
  hasDoubleSession: boolean;
  afternoonStartTime?: string | null;
  afternoonEndTime?: string | null;
}

export interface AbsenceSchedule extends DaySession {
  workingDays: string[];
  dayOverrides?: (DaySession & { day: string })[];
}

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Sans horaire configuré : 8 h – 12 h et 13 h – 17 h, du lundi au vendredi. */
export const FALLBACK_SESSIONS: WorkSession[] = [
  { start: 8 * 60, end: 12 * 60 },
  { start: 13 * 60, end: 17 * 60 },
];

/** Régime général (48 h par semaine) quand l'employé n'a pas d'horaire. */
export const FALLBACK_WEEKLY_MINUTES = 48 * 60;

export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function toTime(total: number): string {
  const hours = Math.floor(total / 60);
  return `${String(hours).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Séances travaillées le jour donné (minuit UTC) selon l'horaire ; null si le jour
 * n'est pas travaillé. Une séance unique compte comme une seule plage.
 */
export function daySessions(
  schedule: AbsenceSchedule | null,
  date: Date,
): WorkSession[] | null {
  const day = WEEK_DAYS[date.getUTCDay()];
  if (!schedule) {
    return day === 'SATURDAY' || day === 'SUNDAY' ? null : FALLBACK_SESSIONS;
  }
  if (!schedule.workingDays.includes(day)) return null;
  const session =
    schedule.dayOverrides?.find((override) => override.day === day) ?? schedule;
  const sessions = [
    { start: toMinutes(session.startTime), end: toMinutes(session.endTime) },
  ];
  if (
    session.hasDoubleSession &&
    session.afternoonStartTime &&
    session.afternoonEndTime
  ) {
    sessions.push({
      start: toMinutes(session.afternoonStartTime),
      end: toMinutes(session.afternoonEndTime),
    });
  }
  return sessions.filter((item) => item.end > item.start);
}

/** Temps de travail manqué entre deux heures : la pause entre deux séances ne compte pas. */
export function workedMinutesBetween(
  sessions: WorkSession[],
  start: number,
  end: number,
): number {
  return sessions.reduce(
    (total, session) =>
      total +
      Math.max(0, Math.min(end, session.end) - Math.max(start, session.start)),
    0,
  );
}

/**
 * Créneaux proposés pour une demi-journée : avec deux séances, chacune d'elles ;
 * avec une séance unique, sa première et sa seconde moitié.
 */
export function halfDays(sessions: WorkSession[]): {
  morning: WorkSession;
  afternoon: WorkSession;
} | null {
  if (sessions.length === 0) return null;
  if (sessions.length > 1) {
    return { morning: sessions[0], afternoon: sessions[sessions.length - 1] };
  }
  const [only] = sessions;
  const middle = only.start + Math.round((only.end - only.start) / 120) * 60;
  return {
    morning: { start: only.start, end: middle },
    afternoon: { start: middle, end: only.end },
  };
}

/** Minutes de travail dans un mois moyen (52 semaines / 12), base du taux horaire. */
export function monthlyWorkMinutes(schedule: AbsenceSchedule | null): number {
  const weekly = schedule ? weeklyMinutes(schedule) : 0;
  return ((weekly > 0 ? weekly : FALLBACK_WEEKLY_MINUTES) * 52) / 12;
}

/** Retenue d'une absence, en millimes : salaire mensuel × temps manqué / temps mensuel. */
export function absenceDeductionMillimes(
  monthlySalaryMillimes: number,
  missedMinutes: number,
  schedule: AbsenceSchedule | null,
): number {
  return Math.round(
    (monthlySalaryMillimes * missedMinutes) / monthlyWorkMinutes(schedule),
  );
}

/** « 2 h », « 1 h 30 », « 45 min » */
export function formatDuration(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return `${minutes} min`;
  return minutes
    ? `${hours} h ${String(minutes).padStart(2, '0')}`
    : `${hours} h`;
}
