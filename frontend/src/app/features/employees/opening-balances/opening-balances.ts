import { OpeningLeaveRule, OpeningLeaveType } from '../../../core/employees/employees-api.service';
import { formatDays } from '../../leaves/leave-type-settings/leave-accrual-format';

/** Valeur saisie par type de congé (texte du champ ; vide = rien de saisi). */
export type OpeningValues = Partial<Record<string, string>>;

/** Type de congé tel qu'il s'applique à l'entreprise de l'employé (personnalisation comprise). */
export type EffectiveOpeningType = OpeningLeaveRule & { id: string; code: string };

/** Types à solde de l'entreprise : communs (règle personnalisée s'il y en a une) et propres. */
export function openingTypesFor(
  types: readonly OpeningLeaveType[],
  companyId: string,
): EffectiveOpeningType[] {
  if (!companyId) return [];
  return types
    .filter((type) => !type.companyId || type.companyId === companyId)
    .map((type) => {
      const setting = type.companyId
        ? null
        : type.companySettings?.find((item) => item.companyId === companyId);
      const { companySettings: _settings, companyId: _company, ...rule } = type;
      return { ...rule, ...(setting ? pickRule(setting) : {}) };
    })
    .filter((type) => type.isActive);
}

function pickRule(setting: Partial<OpeningLeaveRule>): Partial<OpeningLeaveRule> {
  const {
    name,
    isActive,
    accrualMethod,
    accrualDays,
    accrueAtPeriodStart,
    prorateOpeningPeriod,
    maxDaysPerYear,
  } = setting;
  return Object.fromEntries(
    Object.entries({
      name,
      isActive,
      accrualMethod,
      accrualDays,
      accrueAtPeriodStart,
      prorateOpeningPeriod,
      maxDaysPerYear,
    }).filter(([, value]) => value !== undefined),
  );
}

/** « 1,5 j / mois », « 3 j / an », « Manuel · 26 j / an », « Saisie manuelle ». */
export function openingRuleLabel(rule: OpeningLeaveRule): string {
  switch (rule.accrualMethod) {
    case 'MONTHLY':
      return `${formatDays(rule.accrualDays)} / mois`;
    case 'ANNUAL':
      return `${formatDays(rule.accrualDays)} / an`;
    default:
      return rule.accrualDays ? `Manuel · ${formatDays(rule.accrualDays)} / an` : 'Saisie manuelle';
  }
}

/** Erreur d'une saisie (vide = rien de saisi, accepté). */
export function openingValueError(raw: string | undefined): string {
  const value = (raw ?? '').trim().replace(',', '.');
  if (!value) return '';
  const days = Number(value);
  if (!Number.isFinite(days) || days < 0 || days > 366) return 'Entre 0 et 366 jours.';
  if (Math.abs(days * 100 - Math.round(days * 100)) > 1e-6) {
    return 'Deux décimales au plus.';
  }
  return '';
}

/** Saisie convertie en jours (null si vide ou invalide). */
export function openingValueDays(raw: string | undefined): number | null {
  const value = (raw ?? '').trim().replace(',', '.');
  if (!value || openingValueError(raw)) return null;
  return Math.round(Number(value) * 100) / 100;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const pad = (value: number) => String(value).padStart(2, '0');
const dateLabel = (year: number, month: number, day: number) =>
  `${pad(day)}/${pad(month + 1)}/${year}`;
const lastDay = (year: number, month: number) =>
  new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/**
 * Aperçu du calcul de l'année d'initialisation (même règle que le serveur) :
 * prochain droit acquis et solde estimé au 31/12, hors congés pris.
 */
export function openingPreview(
  rule: OpeningLeaveRule,
  startIso: string,
  hiredIso: string,
  opening: number | null,
): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso);
  if (!match) return '';
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const rate = rule.accrualDays;
  const base = opening ?? 0;
  const prorate = rule.prorateOpeningPeriod === true;

  if (rule.accrualMethod === 'MANUAL') {
    const fallback =
      opening === null && rate
        ? `Vide : droit par défaut de ${formatDays(rate)} pour ${year}. `
        : '';
    return rate
      ? `${fallback}Puis ${formatDays(rate)} le 01/01/${year + 1}.`
      : `${fallback}Solde saisi ensuite par les RH.`;
  }

  const hired = /^(\d{4})-(\d{2})/.exec(hiredIso);
  const firstMonth = hired && Number(hired[1]) === year ? Number(hired[2]) - 1 : 0;
  const cap = rule.maxDaysPerYear ?? null;
  const limit = (days: number, before: number) =>
    round(cap === null ? days : Math.min(days, Math.max(0, cap - before)));

  if (rule.accrualMethod === 'MONTHLY') {
    const monthDays = lastDay(year, month);
    const remaining = (monthDays - day) / monthDays;
    const before = (month - firstMonth + (prorate ? 1 - remaining : 1)) * rate;
    const days = limit((11 - month) * rate + (prorate ? remaining * rate : 0), before);
    let next = '';
    if (prorate && remaining > 0) {
      const when = rule.accrueAtPeriodStart
        ? dateLabel(year, month, day)
        : dateLabel(year, month, monthDays);
      next = `+${formatDays(round(remaining * rate))} (prorata) le ${when}`;
    } else if (month < 11) {
      const when = rule.accrueAtPeriodStart
        ? dateLabel(year, month + 1, 1)
        : dateLabel(year, month + 1, lastDay(year, month + 1));
      next = `+${formatDays(rate)} le ${when}`;
    } else {
      next = `+${formatDays(rate)} en janvier ${year + 1}`;
    }
    return `Puis ${next} · ${formatDays(round(base + days))} estimés au 31/12/${year} (hors congés pris).`;
  }

  // ANNUAL : année comprise dans le solde initial, ou prorata des jours restants.
  if (!prorate) {
    const when = rule.accrueAtPeriodStart ? `01/01/${year + 1}` : `31/12/${year + 1}`;
    return `Rien de plus en ${year} · ${formatDays(rate)} le ${when}.`;
  }
  const yearDays = (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
  const elapsed = (Date.UTC(year, month, day) - Date.UTC(year, 0, 1)) / DAY_MS + 1;
  const share = (yearDays - elapsed) / yearDays;
  const full = rate * ((12 - firstMonth) / 12);
  const days = limit(rate * share, Math.max(0, full - rate * share));
  const when = rule.accrueAtPeriodStart ? dateLabel(year, month, day) : `31/12/${year}`;
  return `Puis +${formatDays(days)} (prorata) le ${when} · ${formatDays(round(base + days))} au 31/12/${year}.`;
}
