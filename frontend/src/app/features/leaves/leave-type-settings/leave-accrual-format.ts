import { LeaveAccrualRule, LeaveType } from '../../../core/leaves/leaves-api.service';

const dayFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

/** 1.5 → « 1,5 j » ; 18 → « 18 j ». */
export function formatDays(value: number | null | undefined): string {
  return `${dayFormat.format(value ?? 0)} j`;
}

/** Résumé lisible de la règle d'un type : « 1,5 j / mois », « 3 j / an », « Saisie manuelle ». */
export function accrualRuleLabel(type: LeaveType): string {
  if (!type.tracksBalance) return 'Sans solde';
  switch (type.accrualMethod) {
    case 'MONTHLY':
      return `${formatDays(type.accrualDays)} / mois`;
    case 'ANNUAL':
      return `${formatDays(type.accrualDays)} / an`;
    default:
      return type.accrualDays ? `Manuel · ${formatDays(type.accrualDays)} / an` : 'Saisie manuelle';
  }
}

/** Jours acquis sur une année complète (employé présent toute l'année). */
export function fullYearDays(rule: LeaveAccrualRule): number {
  if (rule.accrualMethod === 'MANUAL') return 0;
  const days = rule.accrualMethod === 'MONTHLY' ? rule.accrualDays * 12 : rule.accrualDays;
  const capped = rule.maxDaysPerYear === null ? days : Math.min(days, rule.maxDaysPerYear);
  return Math.round(capped * 100) / 100;
}
