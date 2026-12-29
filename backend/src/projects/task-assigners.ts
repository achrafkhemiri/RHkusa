import { ALL_MEMBERS, KEY_PATTERN } from './project-types';

/**
 * Qui crée et assigne les tâches d'un projet : des cadres du type de projet (par leur clé,
 * ex. SCRUM_MASTER, PROJECT_MANAGER) ou MEMBER pour tous les membres.
 */
export type TaskAssignerRole = string;
/** Valeurs historiques (avant les types de projets). */
export const TASK_ASSIGNER_ROLES = [
  'SCRUM_MASTER',
  'PRODUCT_OWNER',
  ALL_MEMBERS,
] as const;
export const DEFAULT_TASK_ASSIGNERS: TaskAssignerRole[] = [
  'SCRUM_MASTER',
  'PRODUCT_OWNER',
];

/** Valeur enregistrée → liste utilisable (vide ou invalide = SM et PO, comme avant). */
export function taskAssigners(
  stored: string[] | null | undefined,
): TaskAssignerRole[] {
  const valid = (stored ?? []).filter((role) => KEY_PATTERN.test(role));
  return valid.length ? [...new Set(valid)] : [...DEFAULT_TASK_ASSIGNERS];
}

/** Un membre qui tient ces cadres / rôles dans le projet peut-il assigner les tâches ? */
export function canAssignTasks(
  assigners: string[] | null | undefined,
  memberRoles: string[],
): boolean {
  if (memberRoles.length === 0) return false;
  const allowed = taskAssigners(assigners);
  return (
    allowed.includes(ALL_MEMBERS) ||
    memberRoles.some((role) => allowed.includes(role))
  );
}

/** Clé de cadre d'un membre : son cadre, sinon son ancien rôle (SCRUM_MASTER, DEVELOPER…). */
export function memberKey(member: {
  role: string;
  frameKey?: string | null;
}): string {
  return member.frameKey ?? member.role;
}
