/**
 * Moteur des workflows de validation (repris de kusa-erp) : fonctions pures,
 * sans base de données, pour construire le circuit d'une demande et le faire avancer.
 */
import { ApprovalStepStatus, WorkflowStepRole } from '@prisma/client';

/** Ordre fixe des rôles : un rôle plus bas valide avant. */
export const ROLE_ORDER: WorkflowStepRole[] = [
  WorkflowStepRole.TEAM_LEAD,
  WorkflowStepRole.MANAGER,
  WorkflowStepRole.HR,
  WorkflowStepRole.ADMIN,
];

export const ROLE_LABELS: Record<WorkflowStepRole, string> = {
  TEAM_LEAD: 'Chef d’équipe',
  MANAGER: 'Manager',
  HR: 'Ressources humaines',
  ADMIN: 'Administrateur',
};

/**
 * Sans configuration : validation par les RH seuls, comme avant les workflows.
 * (kusa-erp utilise Manager puis RH ; ici on garde le fonctionnement existant.)
 */
export const DEFAULT_ROLES: WorkflowStepRole[] = [WorkflowStepRole.HR];

export interface ApprovalStepState {
  role: WorkflowStepRole;
  approverUserId: string | null;
  status: ApprovalStepStatus;
  decidedById: string | null;
  decidedAt: Date | null;
  note: string | null;
}

/** Ce qu'il faut savoir du valideur connecté. */
export interface Actor {
  id: string;
  permissions: string[];
}

/** Sans doublon, dans l'ordre fixe des rôles. */
export function normalizeRoles(roles: WorkflowStepRole[]): WorkflowStepRole[] {
  return ROLE_ORDER.filter((role) => roles.includes(role));
}

/**
 * Circuit d'une demande. Chef d'équipe et manager sont des personnes nommées :
 * sans titulaire (ou si c'est le demandeur lui-même), l'étape est sautée.
 * RH et administrateur sont des groupes. Si tout est sauté, les RH valident.
 */
export function buildApprovalSteps(
  roles: WorkflowStepRole[],
  approvers: { teamLeadUserId: string | null; managerUserId: string | null },
  requesterUserId: string,
): ApprovalStepState[] {
  const named = (userId: string | null) =>
    userId && userId !== requesterUserId ? userId : null;
  const steps = normalizeRoles(roles).map((role): ApprovalStepState => {
    const approverUserId =
      role === WorkflowStepRole.TEAM_LEAD
        ? named(approvers.teamLeadUserId)
        : role === WorkflowStepRole.MANAGER
          ? named(approvers.managerUserId)
          : null;
    const skipped =
      (role === WorkflowStepRole.TEAM_LEAD ||
        role === WorkflowStepRole.MANAGER) &&
      !approverUserId;
    return {
      role,
      approverUserId,
      status: skipped ? ApprovalStepStatus.SKIPPED : ApprovalStepStatus.PENDING,
      decidedById: null,
      decidedAt: null,
      note: null,
    };
  });
  if (!steps.some((step) => step.status === ApprovalStepStatus.PENDING)) {
    steps.push({
      role: WorkflowStepRole.HR,
      approverUserId: null,
      status: ApprovalStepStatus.PENDING,
      decidedById: null,
      decidedAt: null,
      note: null,
    });
  }
  return steps;
}

/** Étape en attente (index), ou -1 si le circuit est terminé. */
export function currentStepIndex(steps: ApprovalStepState[]): number {
  return steps.findIndex((step) => step.status === ApprovalStepStatus.PENDING);
}

/**
 * Le valideur peut-il décider à cette étape ? Jamais sur sa propre demande.
 * `managePermission` : permission des RH pour ce type de demande (leave.manage, training.manage).
 */
export function canActOnStep(
  step: ApprovalStepState | undefined,
  actor: Actor,
  requesterUserId: string,
  managePermission: string,
): boolean {
  if (!step || step.status !== ApprovalStepStatus.PENDING) return false;
  if (actor.id === requesterUserId) return false;
  switch (step.role) {
    case WorkflowStepRole.TEAM_LEAD:
    case WorkflowStepRole.MANAGER:
      return step.approverUserId === actor.id;
    case WorkflowStepRole.HR:
      return actor.permissions.includes(managePermission);
    case WorkflowStepRole.ADMIN:
      return actor.permissions.includes('config.manage');
  }
}

export interface DecisionResult {
  steps: ApprovalStepState[];
  /** APPROVED / REJECTED quand le circuit se termine, sinon null (étape suivante). */
  outcome: 'APPROVED' | 'REJECTED' | null;
  /** Étape suivante en attente, si le circuit continue. */
  next: ApprovalStepState | null;
}

/** Applique la décision à l'étape en cours : un refus arrête tout, un accord passe à la suite. */
export function applyDecision(
  steps: ApprovalStepState[],
  actorId: string,
  approve: boolean,
  note: string | null,
  now = new Date(),
): DecisionResult {
  const index = currentStepIndex(steps);
  if (index === -1) {
    throw new Error('Le circuit de validation est déjà terminé.');
  }
  const updated = steps.map((step, position) =>
    position === index
      ? {
          ...step,
          status: approve
            ? ApprovalStepStatus.APPROVED
            : ApprovalStepStatus.REJECTED,
          decidedById: actorId,
          decidedAt: now,
          note,
        }
      : step,
  );
  if (!approve) {
    return { steps: updated, outcome: 'REJECTED', next: null };
  }
  const nextIndex = currentStepIndex(updated);
  return nextIndex === -1
    ? { steps: updated, outcome: 'APPROVED', next: null }
    : { steps: updated, outcome: null, next: updated[nextIndex] };
}

/** Demande créée avant les workflows : une seule étape, les RH. */
export function legacySteps(): ApprovalStepState[] {
  return [
    {
      role: WorkflowStepRole.HR,
      approverUserId: null,
      status: ApprovalStepStatus.PENDING,
      decidedById: null,
      decidedAt: null,
      note: null,
    },
  ];
}
