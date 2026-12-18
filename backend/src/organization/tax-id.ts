import { BadRequestException } from '@nestjs/common';

/**
 * Matricule fiscal tunisien : 7 chiffres + lettre clé, puis, en forme complète,
 * code TVA (A, P, B, D, N), code catégorie (M, P, C, N, E) et 3 chiffres
 * d'établissement secondaire. Ex. « 1234567A/A/M/000 » ou « 1234567A ».
 * Espaces, points, tirets et barres obliques sont ignorés à la saisie.
 */
const TAX_ID = /^(\d{7})([A-HJ-NP-TV-Z])(?:([ABDNP])([MPCNE])(\d{3}))?$/;

export function normalizeTaxId(raw: string): string {
  const compact = raw.toUpperCase().replace(/[\s./-]/g, '');
  const match = TAX_ID.exec(compact);
  if (!match) {
    throw new BadRequestException(
      'Matricule fiscal invalide : attendu 7 chiffres et une lettre clé, par exemple 1234567A/A/M/000.',
    );
  }
  const [, digits, key, vat, category, establishment] = match;
  return vat
    ? `${digits}${key}/${vat}/${category}/${establishment}`
    : `${digits}${key}`;
}

/** Identifiant unique (7 chiffres + clé) : deux matricules qui le partagent désignent la même entreprise. */
export function taxIdRoot(taxId: string): string {
  return taxId.slice(0, 8);
}
