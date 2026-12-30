import { LeaveAccrualMethod } from '@prisma/client';

/** Règle d'acquisition configurée sur un type de congé. */
export interface AccrualRule {
  accrualMethod: LeaveAccrualMethod;
  accrualDays: number;
  accrueAtPeriodStart: boolean;
  prorateOnHire: boolean;
  maxDaysPerYear: number | null;
  carryOverMaxDays: number | null;
  /**
   * Report du reliquat activé. Sans carryOverMaxDays, tout le reliquat est reporté.
   * Vide (types créés auparavant) : report seulement si carryOverMaxDays est renseigné.
   */
  carryOverEnabled?: boolean | null;
  /**
   * Période (mois ou année) de la date d'initialisation des soldes :
   * false/vide = comprise dans le solde initial, le calcul reprend à la période suivante ;
   * true = prorata des jours qui restent après la date d'initialisation.
   */
  prorateOpeningPeriod?: boolean | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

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
  const next = new Date(date.getTime() + DAY_MS);
  return next.getUTCMonth() !== date.getUTCMonth();
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function daysInYear(year: number): number {
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
}

/** Dernier mois de `year` déjà crédité à la date `now` (-1 : aucun). */
function lastCreditedMonth(rule: AccrualRule, year: number, now: Date): number {
  if (year < now.getUTCFullYear()) return 11;
  if (rule.accrueAtPeriodStart) return now.getUTCMonth();
  return isLastDayOfMonth(now) ? now.getUTCMonth() : now.getUTCMonth() - 1;
}

/** Droit annuel crédité à la date `now` (début d'année, fin d'année ou année écoulée). */
function yearCredited(rule: AccrualRule, year: number, now: Date): boolean {
  const isDecember31 = now.getUTCMonth() === 11 && now.getUTCDate() === 31;
  return (
    year < now.getUTCFullYear() || rule.accrueAtPeriodStart || isDecember31
  );
}

function capped(rule: AccrualRule, days: number, alreadyAcquired = 0): number {
  if (rule.maxDaysPerYear !== null && rule.maxDaysPerYear !== undefined) {
    days = Math.min(days, Math.max(0, rule.maxDaysPerYear - alreadyAcquired));
  }
  return roundDays(Math.max(0, days));
}

/**
 * Jours acquis sur `year` à la date `today`, selon la règle du type et la date d'embauche.
 * - MONTHLY : accrualDays × nombre de mois acquis (depuis le mois d'embauche).
 *   Début de période : un mois compte dès son premier jour ; fin de période : à son dernier jour.
 * - ANNUAL : accrualDays pour l'année (au début ou à la fin de l'année),
 *   au prorata des mois restants l'année d'embauche si prorateOnHire.
 * Le total est plafonné par maxDaysPerYear. MANUAL renvoie 0 (solde saisi par les RH).
 *
 * `balanceStart` (date d'initialisation des soldes) : le calcul part de cette date et non de
 * l'embauche ; rien n'est acquis avant (le solde initial saisi le couvre). Voir openingYearDays.
 */
export function accruedDaysForYear(
  rule: AccrualRule,
  hiredAt: Date | null,
  year: number,
  today: Date,
  balanceStart: Date | null = null,
): number {
  if (rule.accrualMethod === LeaveAccrualMethod.MANUAL) return 0;
  const now = utcDay(today);
  if (year > now.getUTCFullYear()) return 0;
  if (balanceStart) {
    const start = utcDay(balanceStart);
    if (start.getUTCFullYear() > year || start > now) return 0;
    if (start.getUTCFullYear() === year) {
      return openingYearDays(rule, hiredAt, start, now);
    }
  }
  const hire = hiredAt ? utcDay(hiredAt) : null;
  if (hire && (hire.getUTCFullYear() > year || hire > now)) return 0;

  const firstMonth =
    hire && hire.getUTCFullYear() === year ? hire.getUTCMonth() : 0;
  let days = 0;

  if (rule.accrualMethod === LeaveAccrualMethod.MONTHLY) {
    const months = Math.max(
      0,
      lastCreditedMonth(rule, year, now) - firstMonth + 1,
    );
    days = months * rule.accrualDays;
  } else if (yearCredited(rule, year, now)) {
    const factor = rule.prorateOnHire ? (12 - firstMonth) / 12 : 1;
    days = rule.accrualDays * factor;
  }
  return capped(rule, days);
}

/**
 * Année de la date d'initialisation : le solde initial couvre ce qui précède cette date.
 * - MONTHLY : les mois qui suivent le mois d'initialisation sont acquis normalement ; le mois
 *   lui-même est compris dans le solde initial (option A) ou acquis au prorata des jours qui
 *   restent après la date (option B : 23 juin → 7/30 × 1,5 = 0,35 j, crédité selon la règle).
 * - ANNUAL : l'année est comprise dans le solde initial (A), ou acquise au prorata des jours qui
 *   restent dans l'année (B).
 * Plafond annuel : la part déjà acquise avant l'initialisation (comprise dans le solde initial)
 * est déduite, pour ne pas dépasser le plafond sur l'année.
 */
function openingYearDays(
  rule: AccrualRule,
  hiredAt: Date | null,
  start: Date,
  now: Date,
): number {
  const year = start.getUTCFullYear();
  const prorate = rule.prorateOpeningPeriod === true;
  const hire = hiredAt ? utcDay(hiredAt) : null;
  const firstMonth =
    hire && hire.getUTCFullYear() === year && hire <= start
      ? hire.getUTCMonth()
      : 0;

  if (rule.accrualMethod === LeaveAccrualMethod.MONTHLY) {
    const startMonth = start.getUTCMonth();
    const monthDays = daysInMonth(year, startMonth);
    // Part du mois qui reste après la date d'initialisation (23 juin : 7/30).
    const remaining = (monthDays - start.getUTCDate()) / monthDays;
    const lastMonth = lastCreditedMonth(rule, year, now);
    let days = Math.max(0, lastMonth - startMonth) * rule.accrualDays;
    if (prorate && startMonth <= lastMonth) {
      days += remaining * rule.accrualDays;
    }
    const before =
      (startMonth - firstMonth + (prorate ? 1 - remaining : 1)) *
      rule.accrualDays;
    return capped(rule, days, before);
  }

  if (!prorate) return 0;
  const yearDays = daysInYear(year);
  // Jours de l'année qui restent après la date d'initialisation.
  const elapsed = (start.getTime() - Date.UTC(year, 0, 1)) / DAY_MS + 1;
  const remaining = (yearDays - elapsed) / yearDays;
  const full =
    rule.accrualDays * (rule.prorateOnHire ? (12 - firstMonth) / 12 : 1);
  const days = yearCredited(rule, year, now) ? rule.accrualDays * remaining : 0;
  return capped(rule, days, Math.max(0, full - rule.accrualDays * remaining));
}

/** Le report du reliquat est-il activé ? (anciens types : seulement avec un maximum). */
export function carriesOver(
  rule: Pick<AccrualRule, 'carryOverMaxDays' | 'carryOverEnabled'>,
): boolean {
  return (
    rule.carryOverEnabled ??
    (rule.carryOverMaxDays !== null && rule.carryOverMaxDays !== undefined)
  );
}

/**
 * Reliquat de l'année précédente reporté : tout le reliquat, ou au plus carryOverMaxDays
 * s'il est renseigné ; rien si le report n'est pas activé.
 */
export function carriedOverDays(
  rule: Pick<AccrualRule, 'carryOverMaxDays' | 'carryOverEnabled'>,
  previous: { entitledDays: number; usedDays: number } | null,
): number {
  if (!previous || !carriesOver(rule)) return 0;
  const remaining = previous.entitledDays - previous.usedDays;
  const max = rule.carryOverMaxDays;
  const carried =
    max === null || max === undefined ? remaining : Math.min(max, remaining);
  return roundDays(Math.max(0, carried));
}
