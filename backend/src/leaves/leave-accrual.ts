import { LeaveAccrualMethod } from '@prisma/client';

/** Règle d'acquisition configurée sur un type de congé. */
export interface AccrualRule {
  accrualMethod: LeaveAccrualMethod;
  accrualDays: number;
  accrueAtPeriodStart: boolean;
  prorateOnHire: boolean;
  maxDaysPerYear: number | null;
  carryOverMaxDays: number | null;
}

/** Arrondi à 2 décimales (1,5 × 7 = 10,5 ; 2,2 × 3 = 6,6). */
export function roundDays(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function utcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function isLastDayOfMonth(date: Date): boolean {
  const next = new Date(date.getTime() + 24 * 60 * 60 * 1000);
  return next.getUTCMonth() !== date.getUTCMonth();
}

/**
 * Jours acquis sur `year` à la date `today`, selon la règle du type et la date d'embauche.
 * - MONTHLY : accrualDays × nombre de mois acquis (depuis le mois d'embauche).
 *   Début de période : un mois compte dès son premier jour ; fin de période : à son dernier jour.
 * - ANNUAL : accrualDays pour l'année (au début ou à la fin de l'année),
 *   au prorata des mois restants l'année d'embauche si prorateOnHire.
 * Le total est plafonné par maxDaysPerYear. MANUAL renvoie 0 (solde saisi par les RH).
 */
export function accruedDaysForYear(
  rule: AccrualRule,
  hiredAt: Date | null,
  year: number,
  today: Date,
): number {
  if (rule.accrualMethod === LeaveAccrualMethod.MANUAL) return 0;
  const now = utcDay(today);
  const hire = hiredAt ? utcDay(hiredAt) : null;
  if (year > now.getUTCFullYear()) return 0;
  if (hire && (hire.getUTCFullYear() > year || hire > now)) return 0;

  const firstMonth =
    hire && hire.getUTCFullYear() === year ? hire.getUTCMonth() : 0;
  const yearIsOver = year < now.getUTCFullYear();
  let days = 0;

  if (rule.accrualMethod === LeaveAccrualMethod.MONTHLY) {
    let lastMonth: number;
    if (yearIsOver) {
      lastMonth = 11;
    } else if (rule.accrueAtPeriodStart) {
      lastMonth = now.getUTCMonth();
    } else {
      lastMonth = isLastDayOfMonth(now)
        ? now.getUTCMonth()
        : now.getUTCMonth() - 1;
    }
    const months = Math.max(0, lastMonth - firstMonth + 1);
    days = months * rule.accrualDays;
  } else {
    const isDecember31 = now.getUTCMonth() === 11 && now.getUTCDate() === 31;
    const credited = yearIsOver || rule.accrueAtPeriodStart || isDecember31;
    if (credited) {
      const factor = rule.prorateOnHire ? (12 - firstMonth) / 12 : 1;
      days = rule.accrualDays * factor;
    }
  }

  if (rule.maxDaysPerYear !== null && rule.maxDaysPerYear !== undefined) {
    days = Math.min(days, rule.maxDaysPerYear);
  }
  return roundDays(Math.max(0, days));
}

/** Reliquat de l'année précédente reporté, limité par carryOverMaxDays (null = pas de report). */
export function carriedOverDays(
  rule: Pick<AccrualRule, 'carryOverMaxDays'>,
  previous: { entitledDays: number; usedDays: number } | null,
): number {
  if (!previous || rule.carryOverMaxDays === null) return 0;
  const remaining = previous.entitledDays - previous.usedDays;
  return roundDays(Math.max(0, Math.min(rule.carryOverMaxDays, remaining)));
}
