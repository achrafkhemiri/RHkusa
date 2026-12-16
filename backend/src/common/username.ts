/**
 * Règles du nom d'utilisateur (identifiant de connexion).
 *
 * Comme dans kusa-erp, il est généré à partir du nom et du prénom :
 * « nom.prenom », sans accents ni caractères spéciaux, en minuscules.
 * En cas de doublon, un suffixe numérique est ajouté : « nom.prenom.2 ».
 */
export const USERNAME_MAX_LENGTH = 40;
export const USERNAME_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

/** Retire accents, espaces et caractères spéciaux d'une partie de nom. */
export function sanitizeUsernamePart(value: string | null | undefined): string {
  return `${value ?? ''}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Base « nom.prenom » (ou la seule partie disponible). Chaîne vide si rien d'exploitable. */
export function usernameBase(lastName: string, firstName: string): string {
  const parts = [
    sanitizeUsernamePart(lastName),
    sanitizeUsernamePart(firstName),
  ]
    .filter(Boolean)
    .join('.');
  return parts.slice(0, USERNAME_MAX_LENGTH).replace(/\.+$/, '');
}

/** Base dérivée d'une adresse e-mail (partie avant le @), pour les comptes sans fiche employé. */
export function usernameBaseFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const parts = local
    .split(/[._-]+/)
    .map(sanitizeUsernamePart)
    .filter(Boolean)
    .join('.');
  return (
    parts.slice(0, USERNAME_MAX_LENGTH).replace(/\.+$/, '') || 'utilisateur'
  );
}

/**
 * Candidats successifs pour une base : « base », « base.2 », « base.3 »...
 * La base est raccourcie si besoin pour respecter la longueur maximale.
 */
export function usernameCandidate(base: string, attempt: number): string {
  if (attempt <= 1) {
    return base.slice(0, USERNAME_MAX_LENGTH);
  }
  const suffix = `.${attempt}`;
  const trimmed = base
    .slice(0, USERNAME_MAX_LENGTH - suffix.length)
    .replace(/\.+$/, '');
  return `${trimmed}${suffix}`;
}

/** Premier nom d'utilisateur libre pour une base, selon le test de disponibilité fourni. */
export async function firstAvailableUsername(
  base: string,
  isTaken: (candidate: string) => Promise<boolean>,
  maxAttempts = 500,
): Promise<string> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const candidate = usernameCandidate(base, attempt);
    if (!(await isTaken(candidate))) {
      return candidate;
    }
  }
  throw new Error(`No available username for base "${base}"`);
}

/** Normalise une saisie utilisateur (espaces, majuscules). */
export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}
