/**
 * Détection des doublons dès la saisie, avec les mêmes règles que le serveur :
 * la casse, les accents et les espaces multiples ne comptent pas.
 */
export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function sameName(a: string, b: string): boolean {
  return normalizeName(a) === normalizeName(b);
}

/** Comparaison sans casse seulement (les accents comptent), pour les listes qui suivent cette règle côté serveur. */
export function sameText(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Élément (autre que celui en cours de modification) qui porte déjà cette valeur.
 * Une valeur vide n'est jamais un doublon.
 */
export function findDuplicate<T extends { id: string }>(
  items: readonly T[],
  value: string,
  valueOf: (item: T) => string | null | undefined,
  exceptId?: string | null,
  same: (a: string, b: string) => boolean = sameName,
): T | undefined {
  if (!value.trim()) return undefined;
  return items.find((item) => {
    const other = valueOf(item);
    return item.id !== exceptId && Boolean(other) && same(other as string, value);
  });
}
