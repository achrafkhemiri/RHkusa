/**
 * Moteur des workflows de validation (repris de kusa-erp) : fonctions pures,
 * sans base de données, pour construire le circuit d'une demande et le faire avancer.
 *
 * Une étape désigne un rôle de « Rôles et permissions », dans l'ordre choisi :
 * - rôles de responsabilité (chef d'équipe, chef de département, directeur de branche) :
 *   le responsable du demandeur dans l'organigramme valide (personne nommée) ;
 * - autres rôles (ex. Manager, RH) : tout compte actif qui a ce rôle peut valider ;
 * - administrateur : les comptes ayant la configuration (config.manage).
 */
import { ApprovalStepStatus, WorkflowStepRole } from '@prisma/client';
import {
  employeeInScope,
  PlacementSource,
  scopeFor,
  scopeForRole,
  UnitScope,
  UserAccess,
} from '../auth/data-scope';

export const ROLE_LABELS: Record<WorkflowStepRole, string> = {
  TEAM_LEAD: 'Chef d’équipe',
  MANAGER: 'Chef de département',
  BRANCH_DIRECTOR: 'Directeur de branche',
  HR: 'Ressources humaines',
  ROLE: 'Rôle',
  ADMIN: 'Administrateur',
};

/** Code du rôle administrateur : étape « Administrateur ». */
export const ADMIN_STEP_CODE = 'ADMIN';
/** Ancien groupe « RH » (permission de gestion du type de demande), sans rôle associé. */
export const LEGACY_HR_CODE = 'HR';

/** Rôles de responsabilité : un responsable nommé, trouvé dans l'organigramme du demandeur. */
const LEADER_KINDS: Record<string, WorkflowStepRole> = {
  TEAM_LEAD: WorkflowStepRole.TEAM_LEAD,
  DEPARTMENT_HEAD: WorkflowStepRole.MANAGER,
  BRANCH_DIRECTOR: WorkflowStepRole.BRANCH_DIRECTOR,
};

/** Étape d'un circuit : sa nature et le code du rôle choisi. */
export interface WorkflowStepDef {
  role: WorkflowStepRole;
  roleCode: string | null;
}

/** Sans configuration : validation par les RH seuls, comme avant les workflows. */
export const DEFAULT_STEPS: WorkflowStepDef[] = [
  { role: WorkflowStepRole.HR, roleCode: null },
];

export interface ApprovalStepState {
  role: WorkflowStepRole;
  roleCode?: string | null;
  roleName?: string | null;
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
  /** Codes de ses rôles (y compris les rôles de responsabilité). */
  roles?: string[];
  /** Périmètre de ses permissions et rôles dans l'organigramme. */
  access?: UserAccess;
}

/** Valideurs connus au moment de la demande. */
export interface Approvers {
  teamLeadUserId: string | null;
  managerUserId: string | null;
  branchDirectorUserId?: string | null;
  /** Comptes actifs de chaque rôle choisi (étapes « rôle »), par code. */
  roleHolders?: Record<string, string[]>;
}

/** Étape correspondant au code d'un rôle (ou à l'ancien groupe RH). */
export function stepFromCode(code: string): WorkflowStepDef {
  if (code === ADMIN_STEP_CODE) {
    return { role: WorkflowStepRole.ADMIN, roleCode: ADMIN_STEP_CODE };
  }
  if (code === LEGACY_HR_CODE) {
    return { role: WorkflowStepRole.HR, roleCode: null };
  }
  return { role: LEADER_KINDS[code] ?? WorkflowStepRole.ROLE, roleCode: code };
}

/** Code d'une étape, y compris pour un circuit enregistré avant le choix des rôles. */
export function codeOfStep(step: {
  role: WorkflowStepRole;
  roleCode?: string | null;
}): string {
  if (step.roleCode) return step.roleCode;
  switch (step.role) {
    case WorkflowStepRole.TEAM_LEAD:
      return 'TEAM_LEAD';
    case WorkflowStepRole.MANAGER:
      return 'DEPARTMENT_HEAD';
    case WorkflowStepRole.BRANCH_DIRECTOR:
      return 'BRANCH_DIRECTOR';
    case WorkflowStepRole.ADMIN:
      return ADMIN_STEP_CODE;
    default:
      return LEGACY_HR_CODE;
  }
}

/** Étape validée par un responsable nommé (sinon : par un groupe). */
export function isNamedStep(role: WorkflowStepRole): boolean {
  return (
    role === WorkflowStepRole.TEAM_LEAD ||
    role === WorkflowStepRole.MANAGER ||
    role === WorkflowStepRole.BRANCH_DIRECTOR
  );
}

/** Libellé d'une étape : le nom du rôle au moment de la demande, sinon le libellé générique. */
export function stepLabel(step: {
  role: WorkflowStepRole;
  roleName?: string | null;
}): string {
  return step.roleName || ROLE_LABELS[step.role];
}

/** Rôle à notifier pour une étape de groupe (RH, rôle choisi, administrateurs). */
export function groupRoleCode(step: {
  role: WorkflowStepRole;
  roleCode?: string | null;
}): string {
  if (step.role === WorkflowStepRole.ADMIN) return ADMIN_STEP_CODE;
  if (step.role === WorkflowStepRole.ROLE && step.roleCode) {
    return step.roleCode;
  }
  return 'HR_MANAGER';
}

/** Étapes sans doublon, dans l'ordre choisi. */
export function uniqueSteps(steps: WorkflowStepDef[]): WorkflowStepDef[] {
  const seen = new Set<string>();
  return steps.filter((step) => {
    const code = codeOfStep(step);
    if (seen.has(code)) return false;
    seen.add(code);
    return true;
  });
}

/**
 * Circuit d'une demande. Une étape « responsable » sans titulaire (ou dont le titulaire est
 * le demandeur) est sautée, comme une étape « rôle » sans autre compte actif que le demandeur.
 * RH et administrateur sont des groupes. Si tout est sauté, les RH valident.
 */
export function buildApprovalSteps(
  steps: WorkflowStepDef[],
  approvers: Approvers,
  requesterUserId: string,
  roleNames: Record<string, string> = {},
): ApprovalStepState[] {
  const named = (userId: string | null | undefined) =>
    userId && userId !== requesterUserId ? userId : null;
  const built = uniqueSteps(steps).map((step): ApprovalStepState => {
    const code = codeOfStep(step);
    let approverUserId: string | null = null;
    let skipped = false;
    if (step.role === WorkflowStepRole.TEAM_LEAD) {
      approverUserId = named(approvers.teamLeadUserId);
    } else if (step.role === WorkflowStepRole.MANAGER) {
      approverUserId = named(approvers.managerUserId);
    } else if (step.role === WorkflowStepRole.BRANCH_DIRECTOR) {
      approverUserId = named(approvers.branchDirectorUserId);
    }
    if (isNamedStep(step.role)) {
      skipped = !approverUserId;
    } else if (step.role === WorkflowStepRole.ROLE) {
      const holders = (approvers.roleHolders?.[code] ?? []).filter(
        (userId) => userId !== requesterUserId,
      );
      skipped = holders.length === 0;
    }
    return {
      role: step.role,
      roleCode: step.roleCode,
      roleName: roleNames[code] ?? ROLE_LABELS[step.role],
      approverUserId,
      status: skipped ? ApprovalStepStatus.SKIPPED : ApprovalStepStatus.PENDING,
      decidedById: null,
      decidedAt: null,
      note: null,
    };
  });
  if (!built.some((step) => step.status === ApprovalStepStatus.PENDING)) {
    built.push({
      role: WorkflowStepRole.HR,
      roleCode: null,
      roleName: ROLE_LABELS.HR,
      approverUserId: null,
      status: ApprovalStepStatus.PENDING,
      decidedById: null,
      decidedAt: null,
      note: null,
    });
  }
  return built;
}

/** Étape en attente (index), ou -1 si le circuit est terminé. */
export function currentStepIndex(steps: ApprovalStepState[]): number {
  return steps.findIndex((step) => step.status === ApprovalStepStatus.PENDING);
}

/**
 * Le valideur peut-il décider à cette étape ? Jamais sur sa propre demande.
 * `managePermission` : permission des RH pour ce type de demande (leave.manage, training.manage).
 * `requester` : place du demandeur ; une étape de groupe (rôle, RH, administrateur) ne revient
 * qu'aux titulaires dont le périmètre couvre le demandeur (confidentialité).
 */
export function canActOnStep(
  step: ApprovalStepState | undefined,
  actor: Actor,
  requesterUserId: string,
  managePermission: string,
  requester?: Partial<PlacementSource> | null,
): boolean {
  if (!step || step.status !== ApprovalStepStatus.PENDING) return false;
  if (actor.id === requesterUserId) return false;
  const reaches = (scope: UnitScope) =>
    requester === undefined || employeeInScope(scope, requester);
  const roles = actor.roles ?? [];
  switch (step.role) {
    case WorkflowStepRole.TEAM_LEAD:
    case WorkflowStepRole.MANAGER:
    case WorkflowStepRole.BRANCH_DIRECTOR:
      return step.approverUserId === actor.id;
    case WorkflowStepRole.ROLE:
      return Boolean(
        step.roleCode &&
        roles.includes(step.roleCode) &&
        reaches(scopeForRole({ ...actor, roles }, step.roleCode)),
      );
    case WorkflowStepRole.HR:
      return (
        actor.permissions.includes(managePermission) &&
        reaches(scopeFor(actor, managePermission))
      );
    case WorkflowStepRole.ADMIN:
      return (
        actor.permissions.includes('config.manage') &&
        reaches(scopeFor(actor, 'config.manage'))
      );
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
