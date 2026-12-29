import { Prisma } from '@prisma/client';

/**
 * Binômes d'intérim : deux employés qui se remplacent l'un l'autre pendant leurs congés.
 * Une seule relation InterimLink par paire, rangée dans l'ordre (employeeAId < employeeBId) :
 * elle apparaît dans les deux profils et se gère une seule fois.
 */

/** Collègue d'un binôme, tel qu'il est montré dans un profil. */
export const interimPartnerSelect = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  status: true,
} satisfies Prisma.EmployeeSelect;

export type InterimPartner = Prisma.EmployeeGetPayload<{
  select: typeof interimPartnerSelect;
}>;

/** Binômes d'un employé, des deux côtés de la relation. */
export const interimLinksInclude = {
  interimLinksA: { select: { employeeB: { select: interimPartnerSelect } } },
  interimLinksB: { select: { employeeA: { select: interimPartnerSelect } } },
} satisfies Prisma.EmployeeInclude;

/** Clé unique d'un binôme : les deux identifiants dans l'ordre, quel que soit le sens choisi. */
export function interimPair(
  first: string,
  second: string,
): { employeeAId: string; employeeBId: string } {
  return first < second
    ? { employeeAId: first, employeeBId: second }
    : { employeeAId: second, employeeBId: first };
}

/** Filtre des binômes d'un employé (où qu'il soit dans la paire). */
export function interimLinksOf(
  employeeId: string,
): Prisma.InterimLinkWhereInput {
  return { OR: [{ employeeAId: employeeId }, { employeeBId: employeeId }] };
}

/** L'autre employé de chaque binôme. */
export function partnerIdsOf(
  employeeId: string,
  links: { employeeAId: string; employeeBId: string }[],
): string[] {
  return links.map((link) =>
    link.employeeAId === employeeId ? link.employeeBId : link.employeeAId,
  );
}

const byName = (a: InterimPartner, b: InterimPartner) =>
  `${a.firstName} ${a.lastName}`.localeCompare(
    `${b.firstName} ${b.lastName}`,
    'fr',
  );

/** Remplace les deux listes de liens par « interims » : ses binômes, triés par nom. */
export function withInterims<
  T extends {
    interimLinksA: { employeeB: InterimPartner }[];
    interimLinksB: { employeeA: InterimPartner }[];
  },
>(
  employee: T,
): Omit<T, 'interimLinksA' | 'interimLinksB'> & { interims: InterimPartner[] } {
  const { interimLinksA, interimLinksB, ...rest } = employee;
  return {
    ...rest,
    // Absents d'un objet partiel (ex. tests) : aucun binôme.
    interims: [
      ...(interimLinksA ?? []).map((link) => link.employeeB),
      ...(interimLinksB ?? []).map((link) => link.employeeA),
    ].sort(byName),
  };
}
