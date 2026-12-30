import { BadRequestException, Injectable } from '@nestjs/common';
import {
  NotificationType,
  Prisma,
  WorkflowRequestType,
  WorkflowStepRole,
} from '@prisma/client';
import { LEADERSHIP_ROLE_CODES } from '../roles/leadership-roles';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  employeeInScope,
  PlacementSource,
  scopeForRole,
} from '../auth/data-scope';
import {
  loadLeadershipRoles,
  toAuthenticatedUser,
  userAccessInclude,
} from '../auth/user-access';
import {
  ApprovalStepState,
  DEFAULT_STEPS,
  LEGACY_HR_CODE,
  ROLE_LABELS,
  WorkflowStepDef,
  buildApprovalSteps,
  codeOfStep,
  groupRoleCode,
  isNamedStep,
  legacySteps,
  stepFromCode,
  uniqueSteps,
} from './approval-flow';

/** Nature d'une étape, pour l'affichage. */
export type WorkflowStepKind = 'LEADER' | 'ROLE' | 'ADMIN' | 'HR';

/** Étape affichée : code du rôle, nom actuel du rôle et nature. */
export interface WorkflowChainStep {
  code: string;
  name: string;
  kind: WorkflowStepKind;
}

/** Rôle proposable comme étape, avec les types de demande qu'il peut traiter. */
export interface AvailableWorkflowStep extends WorkflowChainStep {
  /** Types de demande pour lesquels le rôle a la permission de traitement et existe dans l'entreprise. */
  eligibleFor: WorkflowRequestType[];
  /** Le rôle existe-t-il dans l'entreprise (ou l'organisation, en vue générale) ? */
  present: boolean;
}

/** Permission nécessaire pour gérer et valider une étape, par type de demande. */
export const WORKFLOW_MANAGE_PERMISSIONS: Record<WorkflowRequestType, string> =
  {
    LEAVE: 'leave.manage',
    CERTIFICATE: 'certificate.manage',
    TRAINING: 'training.manage',
    // Absences de quelques heures : validées comme les congés.
    ABSENCE: 'leave.manage',
    RESIGNATION: 'resignation.manage',
  };

export interface WorkflowChain {
  requestType: WorkflowRequestType;
  subTypeCode: string | null;
  /** Étapes dans l'ordre de validation. */
  steps: WorkflowChainStep[];
  /** Vrai quand rien n'est enregistré : circuit par défaut (RH seuls). */
  isDefault: boolean;
  /** Entreprise du circuit ; null = circuit général. */
  companyId: string | null;
  /** Vu depuis une entreprise : circuit général appliqué faute de circuit propre. */
  inherited: boolean;
}

type ConfigRow = {
  id: string;
  companyId?: string | null;
  requestType: WorkflowRequestType;
  subTypeCode?: string | null;
  steps: StoredStep[];
};

type StoredStep = {
  role: WorkflowStepRole;
  roleCode?: string | null;
  order: number;
};

const LEGACY_HR_NAME = 'Ressources humaines (gestion des demandes)';

/**
 * Workflows de validation : configuration (section Configuration, administrateur)
 * et application aux demandes de congé et de formation.
 */
@Injectable()
export class WorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─── Configuration ──────────────────────────────────────────────────────────

  /**
   * Pour chaque type de demande : le circuit global et les circuits par type.
   * Vu depuis une entreprise : ses circuits propres ; tant qu'elle n'a pas de circuit
   * global pour ce type de demande, les circuits généraux s'appliquent (marqués hérités).
   */
  async listConfigs(companyId: string | null = null) {
    if (companyId) await this.assertCompany(companyId);
    const [configs, names] = await Promise.all([
      this.prisma.workflowConfig.findMany({
        orderBy: [{ requestType: 'asc' }, { subTypeCode: 'asc' }],
      }),
      this.roleNames(),
    ]);
    const general = configs.filter((config) => !config.companyId);
    const own = companyId
      ? configs.filter((config) => config.companyId === companyId)
      : general;
    return Object.values(WorkflowRequestType).map((requestType) => {
      const ofType = (rows: ConfigRow[]) =>
        rows.filter((config) => config.requestType === requestType);
      const ownGlobal = ofType(own).find((config) => !config.subTypeCode);
      const generalGlobal = ofType(general).find(
        (config) => !config.subTypeCode,
      );
      const ownSpecific = ofType(own).filter((config) => config.subTypeCode);
      // Sans circuit global propre, l'entreprise hérite aussi des circuits par type généraux.
      const inheritedSpecific =
        companyId && !ownGlobal
          ? ofType(general).filter(
              (config) =>
                config.subTypeCode &&
                !ownSpecific.some(
                  (item) => item.subTypeCode === config.subTypeCode,
                ),
            )
          : [];
      const global = ownGlobal
        ? this.chain(requestType, null, ownGlobal.steps, names, companyId)
        : companyId && generalGlobal
          ? {
              ...this.chain(
                requestType,
                null,
                generalGlobal.steps,
                names,
                companyId,
              ),
              inherited: true,
            }
          : this.chain(requestType, null, undefined, names, companyId);
      return {
        requestType,
        global,
        specific: [
          ...ownSpecific.map((config) =>
            this.chain(
              requestType,
              config.subTypeCode ?? null,
              config.steps,
              names,
              companyId,
            ),
          ),
          ...inheritedSpecific.map((config) => ({
            ...this.chain(
              requestType,
              config.subTypeCode ?? null,
              config.steps,
              names,
              companyId,
            ),
            inherited: true,
          })),
        ],
      };
    });
  }

  /**
   * Rôles proposés comme étapes (Rôles et permissions) : les rôles de responsabilité
   * (responsable du demandeur), les autres rôles (comptes qui ont ce rôle), puis l'administrateur.
   */
  async availableSteps(
    companyId: string | null = null,
  ): Promise<AvailableWorkflowStep[]> {
    const roles = await this.prisma.role.findMany({
      select: {
        code: true,
        name: true,
        permissions: { select: { permission: { select: { code: true } } } },
      },
      orderBy: { name: 'asc' },
    });
    const present = await this.presentRoleCodes(
      roles.map((role) => role.code),
      companyId,
    );
    const rank = (step: WorkflowChainStep) =>
      step.kind === 'LEADER'
        ? LEADERSHIP_ROLE_CODES.indexOf(step.code)
        : step.kind === 'ROLE'
          ? 10
          : 20;
    return roles
      .map((role) => {
        const held = new Set(
          role.permissions.map((item) => item.permission.code),
        );
        const exists = present.has(role.code);
        const eligibleFor = exists
          ? (
              Object.keys(WORKFLOW_MANAGE_PERMISSIONS) as WorkflowRequestType[]
            ).filter((type) => held.has(WORKFLOW_MANAGE_PERMISSIONS[type]))
          : [];
        return {
          ...this.describe(stepFromCode(role.code), role.name),
          eligibleFor,
          present: exists,
        };
      })
      .sort((a, b) => rank(a) - rank(b));
  }

  /**
   * Rôles présents dans l'entreprise (toute l'organisation si companyId est null) :
   * - rôle de responsabilité : au moins une unité de l'entreprise a ce responsable désigné
   *   (directeur de branche, chef de département, chef d'équipe) ;
   * - autre rôle : au moins un compte actif l'a, employé de l'entreprise ou compte
   *   sans fiche employé (compte de l'organisation, ex. administrateur, RH).
   */
  private async presentRoleCodes(
    codes: string[],
    companyId: string | null,
  ): Promise<Set<string>> {
    const company = companyId ? { companyId } : {};
    const [branches, departments, teams, links] = await Promise.all([
      this.prisma.branch.count({
        where: { ...company, directorEmployeeId: { not: null } },
      }),
      this.prisma.department.count({
        where: { ...company, managerEmployeeId: { not: null } },
      }),
      this.prisma.team.count({
        where: {
          leadEmployeeId: { not: null },
          ...(companyId ? { department: { is: { companyId } } } : {}),
        },
      }),
      this.prisma.userRole.findMany({
        where: {
          role: { is: { code: { in: codes } } },
          user: { is: { status: 'ACTIVE' } },
        },
        select: {
          role: { select: { code: true } },
          user: {
            select: { employee: { select: { companyId: true, status: true } } },
          },
        },
      }),
    ]);
    const found = new Set<string>();
    if (branches > 0) found.add('BRANCH_DIRECTOR');
    if (departments > 0) found.add('DEPARTMENT_HEAD');
    if (teams > 0) found.add('TEAM_LEAD');
    for (const link of links) {
      const employee = link.user.employee;
      const inCompany = !employee
        ? true
        : employee.status === 'ACTIVE' &&
          (!companyId || employee.companyId === companyId);
      if (inCompany) found.add(link.role.code);
    }
    return found;
  }

  /**
   * Circuit en vigueur (étapes à appliquer), pour l'entreprise du demandeur :
   * son circuit du sous-type, sinon son circuit global, sinon les circuits généraux
   * (sous-type puis global), sinon le défaut.
   */
  async getSteps(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    companyId: string | null = null,
  ): Promise<WorkflowStepDef[]> {
    return this.definitions(
      (await this.effectiveConfig(requestType, subTypeCode, companyId))?.steps,
    );
  }

  private async effectiveConfig(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    companyId: string | null,
  ) {
    if (companyId) {
      const own =
        (subTypeCode &&
          (await this.findConfig(requestType, subTypeCode, companyId))) ||
        (await this.findConfig(requestType, null, companyId));
      if (own) return own;
    }
    return (
      (subTypeCode &&
        (await this.findConfig(requestType, subTypeCode, null))) ||
      (await this.findConfig(requestType, null, null))
    );
  }

  /** Circuit en vigueur, tel qu'affiché. */
  async getChain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    companyId: string | null = null,
  ): Promise<WorkflowChain> {
    const names = await this.roleNames();
    const config = await this.effectiveConfig(
      requestType,
      subTypeCode,
      companyId,
    );
    const chain = this.chain(
      requestType,
      config?.subTypeCode ?? null,
      config?.steps,
      names,
      companyId,
    );
    return {
      ...chain,
      inherited: !!companyId && !!config && !config.companyId,
    };
  }

  /** Enregistre un circuit : codes de rôles sans doublon, dans l'ordre choisi. */
  async saveChain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    codes: string[],
    companyId: string | null = null,
  ): Promise<WorkflowChain> {
    if (companyId) await this.assertCompany(companyId);
    const wanted = [...new Set(codes.map((code) => code.trim()))].filter(
      Boolean,
    );
    if (wanted.length === 0) {
      throw new BadRequestException(
        'Choisissez au moins une étape de validation.',
      );
    }
    const known = await this.prisma.role.findMany({
      where: { code: { in: wanted } },
      select: { code: true },
    });
    const knownCodes = new Set(known.map((role) => role.code));
    const unknown = wanted.filter(
      (item) => item !== LEGACY_HR_CODE && !knownCodes.has(item),
    );
    if (unknown.length) {
      throw new BadRequestException(
        'Une étape désigne un rôle qui n’existe plus : actualisez la page.',
      );
    }
    const code = await this.checkSubType(requestType, subTypeCode);
    const steps = uniqueSteps(wanted.map(stepFromCode)).map((step, index) => ({
      ...step,
      order: index + 1,
    }));
    const existing = await this.findConfig(requestType, code, companyId);
    if (existing) {
      await this.prisma.workflowConfig.update({
        where: { id: existing.id },
        data: { steps: { set: steps } },
      });
    } else {
      await this.prisma.workflowConfig.create({
        data: { requestType, subTypeCode: code, steps, companyId },
      });
    }
    return this.chain(
      requestType,
      code,
      steps,
      await this.roleNames(),
      companyId,
    );
  }

  /**
   * Supprime le circuit : le global (ou le défaut) s'applique de nouveau.
   * Pour une entreprise : les circuits généraux s'appliquent de nouveau.
   */
  async resetChain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    companyId: string | null = null,
  ): Promise<WorkflowChain> {
    const existing = await this.findConfig(requestType, subTypeCode, companyId);
    if (existing) {
      await this.prisma.workflowConfig.delete({ where: { id: existing.id } });
    }
    return this.getChain(requestType, subTypeCode, companyId);
  }

  // ─── Application aux demandes ───────────────────────────────────────────────

  /**
   * Circuit figé d'une nouvelle demande : le chef de l'équipe et le manager du
   * département de l'employé demandeur, puis les groupes RH / administrateur.
   */
  async startFlow(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    requesterUserId: string,
  ): Promise<ApprovalStepState[]> {
    const employee = await this.prisma.employee.findFirst({
      where: { userId: requesterUserId },
      select: {
        teamId: true,
        departmentId: true,
        branchId: true,
        companyId: true,
      },
    });
    // Circuit de l'entreprise du demandeur, sinon le circuit général.
    const steps = await this.getSteps(
      requestType,
      subTypeCode,
      employee?.companyId ?? null,
    );
    const [team, department, branch] = await Promise.all([
      employee?.teamId
        ? this.prisma.team.findUnique({
            where: { id: employee.teamId },
            select: { leadEmployeeId: true },
          })
        : null,
      employee?.departmentId
        ? this.prisma.department.findUnique({
            where: { id: employee.departmentId },
            select: { managerEmployeeId: true },
          })
        : null,
      employee?.branchId
        ? this.prisma.branch.findUnique({
            where: { id: employee.branchId },
            select: { directorEmployeeId: true },
          })
        : null,
    ]);
    const [teamLeadUserId, managerUserId, branchDirectorUserId] =
      await Promise.all([
        this.activeUserOf(team?.leadEmployeeId),
        this.activeUserOf(department?.managerEmployeeId),
        this.activeUserOf(branch?.directorEmployeeId),
      ]);
    const roleCodes = steps
      .filter((step) => step.role === WorkflowStepRole.ROLE && step.roleCode)
      .map((step) => step.roleCode as string);
    return buildApprovalSteps(
      steps,
      {
        teamLeadUserId,
        managerUserId,
        branchDirectorUserId,
        roleHolders: await this.roleHolders(roleCodes),
      },
      requesterUserId,
      await this.roleNames(),
    );
  }

  /** Étapes d'une demande ; une demande d'avant les workflows est validée par les RH. */
  stepsOf(request: {
    approvalSteps?: ApprovalStepState[] | null;
  }): ApprovalStepState[] {
    return request.approvalSteps?.length
      ? request.approvalSteps
      : legacySteps();
  }

  /** Prévient le ou les valideurs de l'étape qui commence. */
  async notifyApprovers(
    tx: Prisma.TransactionClient,
    step: ApprovalStepState,
    notification: {
      type: NotificationType;
      title: string;
      message: string;
      entityId: string;
    },
    /** Place du demandeur : seuls les titulaires dont le périmètre le couvre sont prévenus. */
    requester?: Partial<PlacementSource> | null,
  ): Promise<void> {
    if (step.approverUserId) {
      await this.notifications.notifyUser(
        tx,
        step.approverUserId,
        notification,
      );
    } else {
      await this.notifications.notifyRole(
        tx,
        groupRoleCode(step),
        notification,
        requester === undefined
          ? undefined
          : (userIds, roleCode) =>
              this.usersReaching(tx, userIds, roleCode, requester),
      );
    }
  }

  /** Comptes dont le rôle couvre le demandeur dans l'organigramme (confidentialité). */
  private async usersReaching(
    tx: Prisma.TransactionClient,
    userIds: string[],
    roleCode: string,
    requester: Partial<PlacementSource> | null,
  ): Promise<string[]> {
    const kept: string[] = [];
    for (const userId of userIds) {
      const user = await tx.user.findUnique({
        where: { id: userId },
        include: userAccessInclude,
      });
      if (!user) continue;
      const actor = toAuthenticatedUser(
        user,
        await loadLeadershipRoles(tx, user),
      );
      if (employeeInScope(scopeForRole(actor, roleCode), requester)) {
        kept.push(userId);
      }
    }
    return kept;
  }

  // ─── Outils ─────────────────────────────────────────────────────────────────

  private chain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    steps: StoredStep[] | undefined,
    names: Record<string, string>,
    companyId: string | null = null,
  ): WorkflowChain {
    return {
      requestType,
      subTypeCode,
      steps: this.definitions(steps).map((step) =>
        this.describe(step, names[codeOfStep(step)]),
      ),
      isDefault: !steps?.length,
      companyId,
      inherited: false,
    };
  }

  /** Étapes enregistrées, triées ; sans circuit : le défaut (RH seuls). */
  private definitions(steps: StoredStep[] | undefined): WorkflowStepDef[] {
    if (!steps?.length) return DEFAULT_STEPS;
    return uniqueSteps(
      [...steps]
        .sort((a, b) => a.order - b.order)
        .map((step) => ({ role: step.role, roleCode: step.roleCode ?? null })),
    );
  }

  private describe(step: WorkflowStepDef, name?: string): WorkflowChainStep {
    const code = codeOfStep(step);
    const kind: WorkflowStepKind = isNamedStep(step.role)
      ? 'LEADER'
      : step.role === WorkflowStepRole.ROLE
        ? 'ROLE'
        : step.role === WorkflowStepRole.ADMIN
          ? 'ADMIN'
          : 'HR';
    const fallback =
      code === LEGACY_HR_CODE ? LEGACY_HR_NAME : ROLE_LABELS[step.role];
    return { code, name: name ?? fallback, kind };
  }

  /** Nom actuel de chaque rôle, par code. */
  private async roleNames(): Promise<Record<string, string>> {
    const roles = await this.prisma.role.findMany({
      select: { code: true, name: true },
    });
    return Object.fromEntries(roles.map((role) => [role.code, role.name]));
  }

  /** Comptes actifs de chaque rôle choisi comme étape. */
  private async roleHolders(
    codes: string[],
  ): Promise<Record<string, string[]>> {
    if (!codes.length) return {};
    const links = await this.prisma.userRole.findMany({
      where: {
        role: { is: { code: { in: codes } } },
        user: { is: { status: 'ACTIVE' } },
      },
      select: { userId: true, role: { select: { code: true } } },
    });
    const holders: Record<string, string[]> = {};
    for (const link of links) {
      (holders[link.role.code] ??= []).push(link.userId);
    }
    return holders;
  }

  /** Circuit enregistré d'une portée précise : une entreprise, ou le général (companyId null). */
  private findConfig(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    companyId: string | null = null,
  ) {
    return this.prisma.workflowConfig.findFirst({
      where: {
        requestType,
        AND: [
          subTypeCode
            ? { subTypeCode }
            : {
                OR: [{ subTypeCode: null }, { subTypeCode: { isSet: false } }],
              },
          companyId
            ? { companyId }
            : { OR: [{ companyId: null }, { companyId: { isSet: false } }] },
        ],
      },
    });
  }

  private async assertCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      throw new BadRequestException('Entreprise introuvable.');
    }
  }

  /** Un circuit propre à un type n'existe que pour les congés (code du type de congé). */
  private async checkSubType(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
  ): Promise<string | null> {
    if (!subTypeCode) return null;
    if (requestType === WorkflowRequestType.CERTIFICATE) {
      const template = await this.prisma.certificateTemplate.findUnique({
        where: { code: subTypeCode },
        select: { code: true },
      });
      if (!template) {
        throw new BadRequestException('Type d’attestation introuvable.');
      }
      return template.code;
    }
    if (requestType !== WorkflowRequestType.LEAVE) {
      throw new BadRequestException(
        'Seuls les congés et les attestations ont un circuit par type.',
      );
    }
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { code: subTypeCode },
      select: { code: true },
    });
    if (!leaveType) {
      throw new BadRequestException('Type de congé introuvable.');
    }
    return leaveType.code;
  }

  private async activeUserOf(
    employeeId: string | null | undefined,
  ): Promise<string | null> {
    if (!employeeId) return null;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { status: true, user: { select: { id: true, status: true } } },
    });
    return employee?.status === 'ACTIVE' && employee.user?.status === 'ACTIVE'
      ? employee.user.id
      : null;
  }
}
