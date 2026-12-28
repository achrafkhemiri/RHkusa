/**
 * Régimes horaires (Code du travail tunisien) : 48 h sur 6 jours (régime général),
 * 40 h sur 5 jours, temps partiel, ou personnalisé (sans plafond contrôlé ici).
 */
export const WORK_REGIMES = [
  'REGIME_48H',
  'REGIME_40H',
  'PART_TIME',
  'CUSTOM',
] as const;
export type WorkRegime = (typeof WORK_REGIMES)[number];

/** Durée hebdomadaire maximale, en heures, pour chaque régime ; null = pas de plafond. */
export const REGIME_MAX_WEEKLY_HOURS: Record<WorkRegime, number | null> = {
  REGIME_48H: 48,
  REGIME_40H: 40,
  // Temps partiel : en dessous de la durée normale (40 h au minimum des régimes à temps plein).
  PART_TIME: 40,
  CUSTOM: null,
};

export const REGIME_LABELS: Record<WorkRegime, string> = {
  REGIME_48H: 'Régime 48 h (6 jours)',
  REGIME_40H: 'Régime 40 h (5 jours)',
  PART_TIME: 'Temps partiel',
  CUSTOM: 'Personnalisé',
};

type Session = {
  startTime: string;
  endTime: string;
  hasDoubleSession: boolean;
  afternoonStartTime?: string | null;
  afternoonEndTime?: string | null;
};

const minutes = (time: string) => {
  const [hours, mins] = time.split(':').map(Number);
  return hours * 60 + mins;
};

/** Minutes travaillées dans une journée (une ou deux séances). */
export function sessionMinutes(session: Session): number {
  let total = minutes(session.endTime) - minutes(session.startTime);
  if (
    session.hasDoubleSession &&
    session.afternoonStartTime &&
    session.afternoonEndTime
  ) {
    total +=
      minutes(session.afternoonEndTime) - minutes(session.afternoonStartTime);
  }
  return Math.max(0, total);
}

/** Minutes travaillées sur la semaine : horaire du jour particulier, sinon horaire général. */
export function weeklyMinutes(
  schedule: Session & {
    workingDays: string[];
    dayOverrides?: (Session & { day: string })[];
  },
): number {
  return schedule.workingDays.reduce((total, day) => {
    const override = schedule.dayOverrides?.find((item) => item.day === day);
    return total + sessionMinutes(override ?? schedule);
  }, 0);
}

/** « 47 h 30 » */
export function formatHours(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const rest = totalMinutes % 60;
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`;
}
