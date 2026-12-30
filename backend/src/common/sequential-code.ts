import { Prisma } from '@prisma/client';

/**
 * Codes générés automatiquement et incrémentaux (ex. CONG-001, MVT-0042).
 * Le serveur choisit le code à l'enregistrement : le formulaire n'a rien à saisir.
 */

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Code suivant : plus grand numéro existant pour ce préfixe, + 1. */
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

/** Numéro de compte suivant dans une classe (ex. 5300 → 5301), sinon le premier de la classe. */
export function nextAccountCode(
  base: number,
  existing: Iterable<string | null | undefined>,
): string {
  const classDigit = String(base)[0];
  let max = base - 1;
  for (const code of existing) {
    if (code && /^\d+$/.test(code) && code.startsWith(classDigit)) {
      max = Math.max(max, Number(code));
    }
  }
  return String(max + 1);
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/**
 * Crée un enregistrement avec le code suivant. Si deux créations simultanées prennent le
 * même code (contrainte d'unicité), on recalcule et on réessaie.
 */
export async function createWithSequentialCode<T>(options: {
  nextCode: () => Promise<string>;
  create: (code: string) => Promise<T>;
  attempts?: number;
}): Promise<T> {
  const attempts = options.attempts ?? 5;
  for (let attempt = 1; ; attempt++) {
    const code = await options.nextCode();
    try {
      return await options.create(code);
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= attempts) throw error;
    }
  }
}

/** Préfixes des codes automatiques, par type d'enregistrement. */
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
