import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Rôles de responsabilité : toujours présents (créés au démarrage de l'application),
 * renommables, permissions réglables dans « Rôles et permissions », jamais supprimés.
 *
 * Ils ne s'attribuent pas dans la fiche employé : un employé les reçoit automatiquement
 * quand il dirige une branche, un département ou une équipe (organigramme), et ses droits
 * sont alors ceux de son poste (ex. Développeur) + ceux de ces rôles.
 */
export const LEADERSHIP_ROLES = [
  { code: 'COMPANY_DIRECTOR', name: 'Directeur d’entreprise' },
  { code: 'BRANCH_DIRECTOR', name: 'Directeur de branche' },
  { code: 'DEPARTMENT_HEAD', name: 'Chef de département' },
  { code: 'TEAM_LEAD', name: 'Chef d’équipe' },
] as const;

export type LeadershipRoleCode = (typeof LEADERSHIP_ROLES)[number]['code'];

export const LEADERSHIP_ROLE_CODES: readonly string[] = LEADERSHIP_ROLES.map(
  (role) => role.code,
);

/** Permissions posées à la création du rôle ; l'administrateur les règle ensuite. */
export const LEADERSHIP_DEFAULT_PERMISSIONS = [
  'organization.read',
  'employee.read',
  'leave.read',
  'project.read',
  'training.read',
] as const;

export function isLeadershipRole(code: string): boolean {
  return LEADERSHIP_ROLE_CODES.includes(code);
}

/** Unités dirigées par l'employé (relations de la fiche). */
export interface LeadershipLinks {
  directedCompanies?: unknown[];
  directedBranches?: unknown[];
  managedDepartments?: unknown[];
  ledTeams?: unknown[];
}

/** Codes des rôles de responsabilité que l'employé détient d'après l'organigramme. */
export function leadershipCodesOf(
  employee: LeadershipLinks | null | undefined,
): LeadershipRoleCode[] {
  if (!employee) return [];
  const codes: LeadershipRoleCode[] = [];
  if (employee.directedCompanies?.length) codes.push('COMPANY_DIRECTOR');
  if (employee.directedBranches?.length) codes.push('BRANCH_DIRECTOR');
  if (employee.managedDepartments?.length) codes.push('DEPARTMENT_HEAD');
  if (employee.ledTeams?.length) codes.push('TEAM_LEAD');
  return codes;
}

/**
 * Crée les rôles de responsabilité manquants (avec leurs permissions par défaut).
 * Un rôle existant n'est pas modifié : son nom et ses permissions restent ceux réglés par l'administrateur.
 */
export async function ensureLeadershipRoles(
  prisma: PrismaClient | Prisma.TransactionClient,
): Promise<number> {
  const existing = await prisma.role.findMany({
    where: { code: { in: [...LEADERSHIP_ROLE_CODES] } },
    select: { code: true },
  });
  const known = new Set(existing.map((role) => role.code));
  const missing = LEADERSHIP_ROLES.filter((role) => !known.has(role.code));
  if (missing.length === 0) return 0;

  const permissions = await prisma.permission.findMany({
    where: { code: { in: [...LEADERSHIP_DEFAULT_PERMISSIONS] } },
    select: { id: true },
  });
  let created = 0;
  for (const role of missing) {
    try {
      await prisma.role.create({
        data: {
          code: role.code,
          name: role.name,
          permissions: {
            create: permissions.map((permission) => ({
              permission: { connect: { id: permission.id } },
            })),
          },
        },
      });
      created++;
    } catch (error) {
      // Créé entre-temps par une autre instance : rien à faire.
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
    }
  }
  return created;
}
