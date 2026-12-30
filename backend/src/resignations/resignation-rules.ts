/**
 * Règles de démission par type de contrat : durée du préavis et de la passation des
 * responsabilités, en jours calendaires. Réglables dans Configuration › Démissions ;
 * sans réglage, les valeurs par défaut ci-dessous s'appliquent. Fonctions pures.
 */

export interface ResignationRule {
  noticeDays: number;
  handoverDays: number;
}

export const MAX_NOTICE_DAYS = 180;

/** Sans type de contrat reconnu : préavis d'un mois, dont 15 jours de passation. */
export const FALLBACK_RULE: ResignationRule = {
  noticeDays: 30,
  handoverDays: 15,
};

/** Valeurs par défaut, selon le libellé du type de contrat (sans accents ni casse). */
const DEFAULT_RULES: { match: RegExp; rule: ResignationRule }[] = [
  // SIVP, stage : aucun préavis, départ possible le jour même de la démission.
  {
    match: /\bsivp\b|\bstage\b|\bstagiaire\b/,
    rule: { noticeDays: 0, handoverDays: 0 },
  },
  { match: /\bcdi\b/, rule: { noticeDays: 30, handoverDays: 15 } },
  { match: /\bcdd\b|karama/, rule: { noticeDays: 15, handoverDays: 7 } },
  { match: /freelance|independant/, rule: { noticeDays: 7, handoverDays: 3 } },
];

const normalize = (label: string) =>
  label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function defaultRuleFor(
  label: string | null | undefined,
): ResignationRule {
  if (!label) return FALLBACK_RULE;
  const text = normalize(label);
  return (
    DEFAULT_RULES.find((item) => item.match.test(text))?.rule ?? FALLBACK_RULE
  );
}

/** Règle d'un type de contrat : son réglage, sinon la valeur par défaut. */
export function ruleFor(
  contractType:
    | {
        label: string;
        resignationNoticeDays?: number | null;
        resignationHandoverDays?: number | null;
      }
    | null
    | undefined,
): ResignationRule & { configured: boolean } {
  const fallback = defaultRuleFor(contractType?.label);
  const noticeDays = contractType?.resignationNoticeDays ?? fallback.noticeDays;
  const handoverDays = Math.min(
    noticeDays,
    contractType?.resignationHandoverDays ?? fallback.handoverDays,
  );
  return {
    noticeDays,
    handoverDays,
    configured: contractType?.resignationNoticeDays != null,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Minuit UTC du jour donné. */
export function startOfDay(date: Date): Date {
  return new Date(date.toISOString().slice(0, 10));
}

/**
 * Dates de la procédure : le préavis court du jour de la démission ; le dernier jour est la
 * fin du préavis (ou le jour souhaité, s'il est plus tard) ; la passation occupe les derniers
 * jours du préavis.
 */
export function resignationSchedule(
  noticeStart: Date,
  rule: ResignationRule,
  desiredLastDay?: Date | null,
): {
  lastWorkingDay: Date;
  handoverStartDate: Date | null;
  handoverEndDate: Date | null;
} {
  const earliest = addDays(noticeStart, rule.noticeDays);
  const lastWorkingDay =
    desiredLastDay && desiredLastDay > earliest ? desiredLastDay : earliest;
  if (rule.handoverDays <= 0) {
    return { lastWorkingDay, handoverStartDate: null, handoverEndDate: null };
  }
  const start = addDays(lastWorkingDay, -rule.handoverDays);
  return {
    lastWorkingDay,
    handoverStartDate: start < noticeStart ? noticeStart : start,
    handoverEndDate: lastWorkingDay,
  };
}

/** Tâches de passation proposées à l'ouverture du préavis (modifiables ensuite). */
export function defaultHandoverTasks(handoverDays: number): string[] {
  const restitution = [
    'Restituer le matériel, les badges et les clés',
    'Désactiver les accès informatiques',
  ];
  if (handoverDays <= 0) return restitution;
  return [
    'Transmettre les dossiers en cours',
    'Documenter les tâches, procédures et accès',
    'Former le remplaçant',
    ...restitution,
  ];
}
