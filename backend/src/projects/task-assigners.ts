/** Qui crée et assigne les tâches d'un projet : un rôle, ou MEMBER pour tous les membres. */
export const TASK_ASSIGNER_ROLES = [
  'SCRUM_MASTER',
  'PRODUCT_OWNER',
  'MEMBER',
] as const;
export type TaskAssignerRole = (typeof TASK_ASSIGNER_ROLES)[number];
export const DEFAULT_TASK_ASSIGNERS: TaskAssignerRole[] = [
  'SCRUM_MASTER',
  'PRODUCT_OWNER',
];

/** Valeur enregistrée → liste utilisable (vide ou inconnue = SM et PO, comme avant). */
export function taskAssigners(
  stored: string[] | null | undefined,
): TaskAssignerRole[] {
  const valid = (stored ?? []).filter((role): role is TaskAssignerRole =>
    (TASK_ASSIGNER_ROLES as readonly string[]).includes(role),
  );
  return valid.length ? [...new Set(valid)] : [...DEFAULT_TASK_ASSIGNERS];
}

/** Un membre avec ces rôles dans le projet peut-il assigner les tâches ? */
export function canAssignTasks(
  assigners: string[] | null | undefined,
  memberRoles: string[],
): boolean {
  if (memberRoles.length === 0) return false;
  const allowed = taskAssigners(assigners);
  return (
    allowed.includes('MEMBER') ||
    memberRoles.some((role) => (allowed as string[]).includes(role))
  );
}
