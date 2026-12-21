import { BadRequestException, Injectable } from '@nestjs/common';
import {
  NotificationType,
  Prisma,
  WorkflowRequestType,
  WorkflowStepRole,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ApprovalStepState,
  DEFAULT_ROLES,
  buildApprovalSteps,
  legacySteps,
  normalizeRoles,
} from './approval-flow';

export interface WorkflowChain {
  requestType: WorkflowRequestType;
  subTypeCode: string | null;
  roles: WorkflowStepRole[];
  /** Vrai quand rien n'est enregistré : circuit par défaut (RH seuls). */
  isDefault: boolean;
}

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

  /** Pour chaque type de demande : le circuit global et les circuits par type de congé. */
  async listConfigs() {
    const configs = await this.prisma.workflowConfig.findMany({
      orderBy: [{ requestType: 'asc' }, { subTypeCode: 'asc' }],
    });
    return Object.values(WorkflowRequestType).map((requestType) => {
      const global = configs.find(
        (config) => config.requestType === requestType && !config.subTypeCode,
      );
      return {
        requestType,
        global: this.chain(requestType, null, global?.steps),
        specific: configs
          .filter(
            (config) =>
              config.requestType === requestType && config.subTypeCode,
          )
          .map((config) =>
            this.chain(requestType, config.subTypeCode, config.steps),
          ),
      };
    });
  }

  /** Circuit en vigueur : celui du sous-type, sinon le global, sinon le défaut. */
  async getChain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
  ): Promise<WorkflowChain> {
    if (subTypeCode) {
      const specific = await this.findConfig(requestType, subTypeCode);
      if (specific) {
        return this.chain(requestType, subTypeCode, specific.steps);
      }
    }
    const global = await this.findConfig(requestType, null);
    return this.chain(requestType, null, global?.steps);
  }

  /** Enregistre un circuit : rôles sans doublon, remis dans l'ordre fixe. */
  async saveChain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    roles: WorkflowStepRole[],
  ): Promise<WorkflowChain> {
    const ordered = normalizeRoles(roles);
    if (ordered.length === 0) {
      throw new BadRequestException(
        'Choisissez au moins une étape de validation.',
      );
    }
    const code = await this.checkSubType(requestType, subTypeCode);
    const steps = ordered.map((role, index) => ({ role, order: index + 1 }));
    const existing = await this.findConfig(requestType, code);
    if (existing) {
      await this.prisma.workflowConfig.update({
        where: { id: existing.id },
        data: { steps: { set: steps } },
      });
    } else {
      await this.prisma.workflowConfig.create({
        data: { requestType, subTypeCode: code, steps },
      });
    }
    return this.chain(requestType, code, steps);
  }

  /** Supprime le circuit : le global (ou le défaut) s'applique de nouveau. */
  async resetChain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
  ): Promise<WorkflowChain> {
    const existing = await this.findConfig(requestType, subTypeCode);
    if (existing) {
      await this.prisma.workflowConfig.delete({ where: { id: existing.id } });
    }
    return this.getChain(requestType, subTypeCode);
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
    const chain = await this.getChain(requestType, subTypeCode);
    const employee = await this.prisma.employee.findFirst({
      where: { userId: requesterUserId },
      select: { teamId: true, departmentId: true },
    });
    const [team, department] = await Promise.all([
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
    ]);
    const [teamLeadUserId, managerUserId] = await Promise.all([
      this.activeUserOf(team?.leadEmployeeId),
      this.activeUserOf(department?.managerEmployeeId),
    ]);
    return buildApprovalSteps(
      chain.roles,
      { teamLeadUserId, managerUserId },
      requesterUserId,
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
  ): Promise<void> {
    if (step.approverUserId) {
      await this.notifications.notifyUser(
        tx,
        step.approverUserId,
        notification,
      );
    } else if (step.role === WorkflowStepRole.ADMIN) {
      await this.notifications.notifyRole(tx, 'ADMIN', notification);
    } else {
      await this.notifications.notifyRole(tx, 'HR_MANAGER', notification);
    }
  }

  // ─── Outils ─────────────────────────────────────────────────────────────────

  private chain(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
    steps?: { role: WorkflowStepRole; order: number }[],
  ): WorkflowChain {
    const roles = steps?.length
      ? [...steps].sort((a, b) => a.order - b.order).map((step) => step.role)
      : DEFAULT_ROLES;
    return {
      requestType,
      subTypeCode,
      roles,
      isDefault: !steps?.length,
    };
  }

  private findConfig(
    requestType: WorkflowRequestType,
    subTypeCode: string | null,
  ) {
    return this.prisma.workflowConfig.findFirst({
      where: subTypeCode
        ? { requestType, subTypeCode }
        : {
            requestType,
            OR: [{ subTypeCode: null }, { subTypeCode: { isSet: false } }],
          },
    });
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
