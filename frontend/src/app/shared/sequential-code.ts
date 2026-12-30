/**
 * Aperçu du prochain code automatique (même règle que le serveur, qui attribue le code à
 * l'enregistrement : en cas de création simultanée, le code final peut être le suivant).
 */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Plus grand numéro existant pour ce préfixe, + 1 (ex. CONG-007 → CONG-008). */
export function nextSequentialCode(
  prefix: string,
  existing: Iterable<string | null | undefined>,
  width = 4,
): string {
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`);
  let max = 0;
  for (const code of existing) {
    const match = code ? pattern.exec(code) : null;
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${prefix}-${String(max + 1).padStart(width, '0')}`;
}

/** Premier numéro de chaque classe du plan comptable, par catégorie de compte. */
export const ACCOUNT_CLASS_BASE = {
  EQUITY: 1000,
  LIABILITY: 4000,
  ASSET: 5000,
  EXPENSE: 6000,
  REVENUE: 7000,
} as const;

/** Numéro de compte suivant dans la classe (ex. 5300 → 5301). */
export function nextAccountCode(base: number, existing: Iterable<string | null | undefined>): string {
  const classDigit = String(base)[0];
  let max = base - 1;
  for (const code of existing) {
    if (code && /^\d+$/.test(code) && code.startsWith(classDigit)) {
      max = Math.max(max, Number(code));
    }
  }
  return String(max + 1);
}

/** Préfixes des codes automatiques (identiques au serveur). */
export const CODE_PREFIXES = {
  role: { prefix: 'ROLE', width: 3 },
  leaveType: { prefix: 'CONG', width: 3 },
  certificateTemplate: { prefix: 'ATT', width: 3 },
  journal: { prefix: 'JNL', width: 3 },
  journalEntry: { prefix: 'ECR', width: 4 },
  movement: { prefix: 'MVT', width: 4 },
  legalRecord: { prefix: 'JUR', width: 4 },
  contract: { prefix: 'CTR', width: 4 },
  course: { prefix: 'FOR', width: 4 },
  jobSheet: { prefix: 'FCH', width: 3 },
} as const;

export type CodeKind = keyof typeof CODE_PREFIXES;

/** Aperçu du prochain code d'un type d'enregistrement. */
export function previewCode(kind: CodeKind, existing: Iterable<string | null | undefined>): string {
  const { prefix, width } = CODE_PREFIXES[kind];
  return nextSequentialCode(prefix, existing, width);
}
