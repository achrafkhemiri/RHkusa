import { LeaveType, LeaveTypeCompanySetting } from '@prisma/client';

/** Champs d'un type commun qu'une entreprise peut personnaliser. */
export const OVERRIDABLE_FIELDS = [
  'name',
  'description',
  'isPaid',
  'isActive',
  'accrualMethod',
  'accrualDays',
  'accrueAtPeriodStart',
  'prorateOnHire',
  'maxDaysPerYear',
  'carryOverMaxDays',
  'carryOverEnabled',
  'prorateOpeningPeriod',
  'balanceDeadlineDay',
  'balanceDeadlineMonth',
  'reminderDaysBefore',
] as const;

export type OverridableField = (typeof OVERRIDABLE_FIELDS)[number];
export type CompanySetting = Pick<
  LeaveTypeCompanySetting,
  OverridableField | 'companyId' | 'leaveTypeId'
>;

export const settingKey = (leaveTypeId: string, companyId: string) =>
  `${leaveTypeId}|${companyId}`;

/** Règle effective d'un type pour une entreprise : la personnalisation remplace la règle commune. */
export function effectiveType<T extends Partial<LeaveType>>(
  type: T,
  setting?: Partial<CompanySetting> | null,
): T {
  if (!setting) return type;
  const merged: Record<string, unknown> = { ...type };
  for (const field of OVERRIDABLE_FIELDS) {
    if (field in setting) merged[field] = setting[field];
  }
  return merged as T;
}

/** Les règles d'acquisition ou d'échéance diffèrent-elles ? */
export function sameDeadline(
  a: Pick<
    LeaveType,
    | 'balanceDeadlineDay'
    | 'balanceDeadlineMonth'
    | 'reminderDaysBefore'
    | 'isActive'
  >,
  b: Pick<
    LeaveType,
    | 'balanceDeadlineDay'
    | 'balanceDeadlineMonth'
    | 'reminderDaysBefore'
    | 'isActive'
  >,
): boolean {
  return (
    (a.balanceDeadlineDay ?? null) === (b.balanceDeadlineDay ?? null) &&
    (a.balanceDeadlineMonth ?? null) === (b.balanceDeadlineMonth ?? null) &&
    (a.reminderDaysBefore ?? null) === (b.reminderDaysBefore ?? null) &&
    a.isActive === b.isActive
  );
}
