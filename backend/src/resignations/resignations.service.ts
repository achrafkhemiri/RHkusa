import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  ApprovalStepStatus,
  EmployeeHistoryType,
  EmployeeStatus,
  NotificationType,
  Prisma,
  ResignationInitiator,
  ResignationStatus,
  UserStatus,
  WorkflowRequestType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeInScope,
  employeeScopeWhere,
  placementSelect,
  scopeFor,
  scopeForAny,
} from '../auth/data-scope';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  applyDecision,
  canActOnStep,
  currentStepIndex,
  stepLabel,
} from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  CreateResignationDto,
  ResignationDecision,
  ResignationNoteDto,
  ResignationRuleDto,
  ReinstateEmployeeDto,
  ReviewResignationDto,
  StartResignationDto,
  UpdateResignationDto,
} from './dto/resignation.dto';
import {
  ResignationRule,
  defaultHandoverTasks,
  defaultRuleFor,
  resignationSchedule,
  ruleFor,
  startOfDay,
} from './resignation-rules';

/** Valideur « RH » des démissions et gestionnaire des procédures. */
export const RESIGNATION_MANAGE = 'resignation.manage';
const RESIGNATION_READERS = ['resignation.read', RESIGNATION_MANAGE];
/** Procédure ouverte : une seule à la fois par employé. */
const OPEN_STATUSES = [ResignationStatus.PENDING, ResignationStatus.NOTICE];

const contractSelect = {
  select: {
    label: true,
    resignationNoticeDays: true,
    resignationHandoverDays: true,
  },
} satisfies Prisma.ContractTypeDefaultArgs;

const requestInclude = {
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      status: true,
      ...placementSelect,
    },
  },
} satisfies Prisma.ResignationRequestInclude;

type RequestRow = Prisma.ResignationRequestGetPayload<{
  include: typeof requestInclude;
}>;

const dayLabel = (date: Date) =>
  date.toLocaleDateString('fr-FR', { timeZone: 'UTC' });

const parseDay = (value: string): Date => {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException('Date invalide.');
  }
  return date;
};

const today = () => startOfDay(new Date());

/**
 * Procédures de démission : dépôt par l'employé (circuit RESIGNATION) ou lancement direct par
 * les RH ; préavis et passation selon le type de contrat ; suivi des dates et des tâches de
 * passation ; clôture définitive (fiche et compte désactivés).
 */
@Injectable()
export class ResignationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly workflows: WorkflowsService,
  ) {}

  // ─── Employé ────────────────────────────────────────────────────────────────

  /** Avant le dépôt : type de contrat, règle, dates prévues, procédure déjà ouverte. */
  async preview(userId: string) {
    const employee = await this.employeeForUser(userId);
    const rule = ruleFor(employee.contractType);
    const schedule = resignationSchedule(today(), rule);
    const open = await this.openProcedureOf(employee.id);
    return {
      contractType: employee.contractType?.label ?? null,
      ...rule,
      earliestLastDay: schedule.lastWorkingDay,
      handoverStartDate: schedule.handoverStartDate,
      hasOpenProcedure: !!open,
    };
  }

  async create(userId: string, dto: CreateResignationDto) {
    const employee = await this.employeeForUser(userId);
    await this.assertNoOpenProcedure(employee.id, 'Vous avez déjà');
    const rule = ruleFor(employee.contractType);
    const noticeStartDate = today();
    const desired = dto.desiredLastDay ? parseDay(dto.desiredLastDay) : null;
    const schedule = resignationSchedule(noticeStartDate, rule, desired);
    if (desired && desired < schedule.lastWorkingDay) {
      throw new BadRequestException(
        `Avec votre contrat, le dernier jour est au plus tôt le ${dayLabel(schedule.lastWorkingDay)} (préavis de ${rule.noticeDays} jour${rule.noticeDays > 1 ? 's' : ''}).`,
      );
    }
    const approvalSteps = await this.workflows.startFlow(
      WorkflowRequestType.RESIGNATION,
      null,
      userId,
    );
    const firstStep = currentStepIndex(approvalSteps);
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.resignationRequest.create({
        data: {
          employeeId: employee.id,
          initiatedBy: ResignationInitiator.EMPLOYEE,
          initiatedById: userId,
          contractTypeLabel: employee.contractType?.label ?? null,
          noticeDays: rule.noticeDays,
          handoverDays: rule.handoverDays,
          reason: dto.reason.trim(),
          desiredLastDay: desired,
          noticeStartDate,
          ...schedule,
          approvalSteps,
          currentStep: firstStep,
        },
        include: requestInclude,
      });
      await this.workflows.notifyApprovers(
        tx,
        approvalSteps[firstStep],
        {
          type: NotificationType.RESIGNATION_SUBMITTED,
          title: 'Démission à valider',
          message: `${employee.firstName} ${employee.lastName} a déposé sa démission (dernier jour prévu : ${dayLabel(schedule.lastWorkingDay)}).`,
          entityId: request.id,
        },
        request.employee,
      );
      await this.history(
        tx,
        employee.id,
        userId,
        `Démission déposée le ${dayLabel(noticeStartDate)} (${employee.contractType?.label ?? 'contrat non précisé'}) — dernier jour prévu le ${dayLabel(schedule.lastWorkingDay)}`,
      );
      return request;
    });
  }

  async mine(actor: AuthenticatedUser) {
    const employee = await this.employeeForUser(actor.id, {
      allowInactive: true,
    });
    const rows = await this.prisma.resignationRequest.findMany({
      where: { employeeId: employee.id },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return this.present(rows, actor);
  }

  // ─── RH ─────────────────────────────────────────────────────────────────────

  async list(actor: AuthenticatedUser) {
    const scope = employeeScopeWhere(
      scopeForAny(actor, RESIGNATION_READERS),
      actor.id,
    );
    const rows = await this.prisma.resignationRequest.findMany({
      where: scope ? { employee: { is: scope } } : undefined,
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return this.present(rows, actor);
  }

  async toApprove(actor: AuthenticatedUser) {
    const rows = await this.prisma.resignationRequest.findMany({
      where: { status: ResignationStatus.PENDING },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return (await this.present(rows, actor)).filter((row) => row.canDecide);
  }

  /** Employés actifs du périmètre, sans procédure ouverte, avec la règle de leur contrat. */
  async candidates(actor: AuthenticatedUser) {
    const scope = employeeScopeWhere(scopeFor(actor, RESIGNATION_MANAGE));
    const [employees, open] = await Promise.all([
      this.prisma.employee.findMany({
        where: { AND: [{ status: EmployeeStatus.ACTIVE }, scope ?? {}] },
        select: {
          id: true,
          employeeNumber: true,
          firstName: true,
          lastName: true,
          userId: true,
          hiredAt: true,
          contractType: contractSelect,
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      this.prisma.resignationRequest.findMany({
        where: { status: { in: OPEN_STATUSES } },
        select: { employeeId: true },
      }),
    ]);
    const busy = new Set(open.map((item) => item.employeeId));
    return employees
      .filter((employee) => employee.userId !== actor.id)
      .map(({ contractType, userId, ...employee }) => ({
        ...employee,
        hasAccount: !!userId,
        contractType: contractType?.label ?? null,
        ...ruleFor(contractType),
        hasOpenProcedure: busy.has(employee.id),
      }));
  }

  /** Les RH lancent directement la procédure : le préavis commence sans circuit de validation. */
  async start(actor: AuthenticatedUser, dto: StartResignationDto) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: {
        id: true,
        status: true,
        firstName: true,
        lastName: true,
        contractType: contractSelect,
        ...placementSelect,
      },
    });
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new NotFoundException('Employé introuvable ou déjà inactif.');
    }
    this.assertManages(actor, employee);
    await this.assertNoOpenProcedure(employee.id, 'Cet employé a déjà');
    const rule = ruleFor(employee.contractType);
    const noticeStartDate = dto.noticeStartDate
      ? parseDay(dto.noticeStartDate)
      : today();
    const desired = dto.desiredLastDay ? parseDay(dto.desiredLastDay) : null;
    const schedule = resignationSchedule(noticeStartDate, rule, desired);
    if (desired && desired < schedule.lastWorkingDay) {
      throw new BadRequestException(
        `Le dernier jour est au plus tôt le ${dayLabel(schedule.lastWorkingDay)} (préavis de ${rule.noticeDays} jour${rule.noticeDays > 1 ? 's' : ''}).`,
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.resignationRequest.create({
        data: {
          employeeId: employee.id,
          initiatedBy: ResignationInitiator.HR,
          initiatedById: actor.id,
          contractTypeLabel: employee.contractType?.label ?? null,
          noticeDays: rule.noticeDays,
          handoverDays: rule.handoverDays,
          reason: dto.reason.trim(),
          desiredLastDay: desired,
          noticeStartDate,
          ...schedule,
          handoverTasks: this.newTasks(rule),
          status: ResignationStatus.NOTICE,
          approvalSteps: [],
          reviewerId: actor.id,
          reviewedAt: new Date(),
        },
        include: requestInclude,
      });
      await this.notifications.notifyUser(tx, employee.userId, {
        type: NotificationType.RESIGNATION_UPDATED,
        title: 'Procédure de démission ouverte',
        message: `Les RH ont ouvert votre procédure de démission : dernier jour le ${dayLabel(schedule.lastWorkingDay)}.`,
        entityId: request.id,
      });
      await this.history(
        tx,
        employee.id,
        actor.id,
        `Procédure de démission lancée par les RH : démission du ${dayLabel(noticeStartDate)} (${employee.contractType?.label ?? 'contrat non précisé'}), dernier jour le ${dayLabel(schedule.lastWorkingDay)}`,
      );
      return request;
    });
  }

  async decide(
    id: string,
    actor: AuthenticatedUser,
    dto: ReviewResignationDto,
  ) {
    const approve = dto.decision === ResignationDecision.APPROVE;
    const saved = await this.prisma.$transaction(async (tx) => {
      const request = await tx.resignationRequest.findUnique({
        where: { id },
        include: requestInclude,
      });
      if (!request) throw new NotFoundException('Démission introuvable.');
      if (request.status !== ResignationStatus.PENDING) {
        throw new ConflictException('Cette démission a déjà été traitée.');
      }
      if (request.employee.userId === actor.id) {
        throw new ForbiddenException(
          'Vous ne pouvez pas valider votre propre démission.',
        );
      }
      const steps = this.workflows.stepsOf(request);
      const stepIndex = currentStepIndex(steps);
      if (
        !canActOnStep(
          steps[stepIndex],
          actor,
          request.employee.userId ?? '',
          RESIGNATION_MANAGE,
          request.employee,
        )
      ) {
        throw new ForbiddenException(
          `Cette étape revient à : ${steps[stepIndex] ? stepLabel(steps[stepIndex]) : 'personne'}.`,
        );
      }
      const note = dto.reviewerNote?.trim() || null;
      const decision = applyDecision(steps, actor.id, approve, note);
      const name = `${request.employee.firstName} ${request.employee.lastName}`;

      if (!decision.outcome && decision.next) {
        const moved = await tx.resignationRequest.updateMany({
          where: {
            id,
            status: ResignationStatus.PENDING,
            currentStep: request.currentStep,
          },
          data: {
            approvalSteps: decision.steps,
            currentStep: currentStepIndex(decision.steps),
          },
        });
        if (moved.count !== 1) {
          throw new ConflictException(
            'Cette démission vient d’être modifiée ; rechargez la page.',
          );
        }
        await this.workflows.notifyApprovers(
          tx,
          decision.next,
          {
            type: NotificationType.RESIGNATION_SUBMITTED,
            title: 'Démission à valider',
            message: `${name} : démission validée à l’étape précédente, à vous de décider.`,
            entityId: id,
          },
          request.employee,
        );
        return tx.resignationRequest.findUniqueOrThrow({
          where: { id },
          include: requestInclude,
        });
      }

      // Accord final : le préavis court depuis le dépôt ; le dernier jour n'est pas dans le passé.
      const rule: ResignationRule = {
        noticeDays: request.noticeDays,
        handoverDays: request.handoverDays,
      };
      const wanted =
        request.desiredLastDay && request.desiredLastDay > today()
          ? request.desiredLastDay
          : today();
      const schedule = resignationSchedule(
        request.noticeStartDate,
        rule,
        wanted,
      );
      const updated = await tx.resignationRequest.updateMany({
        where: { id, status: ResignationStatus.PENDING },
        data: approve
          ? {
              status: ResignationStatus.NOTICE,
              ...schedule,
              handoverTasks: this.newTasks(rule),
              reviewerId: actor.id,
              reviewerNote: note,
              reviewedAt: new Date(),
              approvalSteps: decision.steps,
              currentStep: steps.length,
            }
          : {
              status: ResignationStatus.REJECTED,
              reviewerId: actor.id,
              reviewerNote: note,
              reviewedAt: new Date(),
              approvalSteps: decision.steps,
              currentStep: steps.length,
            },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Cette démission vient d’être modifiée ; rechargez la page.',
        );
      }
      await this.notifications.notifyUser(tx, request.employee.userId, {
        type: NotificationType.RESIGNATION_DECIDED,
        title: approve ? 'Démission acceptée' : 'Démission refusée',
        message: approve
          ? `Votre démission est acceptée : préavis jusqu’au ${dayLabel(schedule.lastWorkingDay)}${schedule.handoverStartDate ? `, passation à partir du ${dayLabel(schedule.handoverStartDate)}` : ''}.`
          : `Votre démission a été refusée${note ? ` (${note})` : ''}.`,
        entityId: id,
      });
      await this.history(
        tx,
        request.employeeId,
        actor.id,
        approve
          ? `Démission acceptée : préavis du ${dayLabel(request.noticeStartDate)} au ${dayLabel(schedule.lastWorkingDay)}`
          : `Démission refusée${note ? ` (${note})` : ''}`,
      );
      return tx.resignationRequest.findUniqueOrThrow({
        where: { id },
        include: requestInclude,
      });
    });
    return (await this.present([saved], actor))[0];
  }

  /** Suivi du préavis : dates, remplaçant, tâches de passation. */
  async update(
    id: string,
    actor: AuthenticatedUser,
    dto: UpdateResignationDto,
  ) {
    const request = await this.managed(id, actor, [ResignationStatus.NOTICE]);
    const lastWorkingDay = dto.lastWorkingDay
      ? parseDay(dto.lastWorkingDay)
      : request.lastWorkingDay;
    const dateOf = (value: string | null | undefined, current: Date | null) =>
      value === undefined ? current : value === null ? null : parseDay(value);
    const handoverStartDate = dateOf(
      dto.handoverStartDate,
      request.handoverStartDate,
    );
    const handoverEndDate = dateOf(
      dto.handoverEndDate,
      request.handoverEndDate,
    );
    if (lastWorkingDay < request.noticeStartDate) {
      throw new BadRequestException(
        'Le dernier jour ne peut pas précéder le jour de la démission.',
      );
    }
    if (!handoverStartDate !== !handoverEndDate) {
      throw new BadRequestException(
        'Indiquez le début et la fin de la passation, ou aucune des deux.',
      );
    }
    if (handoverStartDate && handoverEndDate) {
      if (handoverStartDate > handoverEndDate) {
        throw new BadRequestException(
          'La passation doit commencer avant de finir.',
        );
      }
      if (
        handoverStartDate < request.noticeStartDate ||
        handoverEndDate > lastWorkingDay
      ) {
        throw new BadRequestException(
          'La passation doit avoir lieu pendant le préavis (avant le dernier jour).',
        );
      }
    }

    let successorEmployeeId = request.successorEmployeeId;
    let successorUserId: string | null = null;
    if (dto.successorEmployeeId !== undefined) {
      successorEmployeeId = dto.successorEmployeeId;
      if (successorEmployeeId) {
        if (successorEmployeeId === request.employeeId) {
          throw new BadRequestException(
            'Le remplaçant doit être un autre employé.',
          );
        }
        const successor = await this.prisma.employee.findUnique({
          where: { id: successorEmployeeId },
          select: { status: true, userId: true },
        });
        if (!successor || successor.status !== EmployeeStatus.ACTIVE) {
          throw new BadRequestException('Remplaçant introuvable ou inactif.');
        }
        if (successorEmployeeId !== request.successorEmployeeId) {
          successorUserId = successor.userId;
        }
      }
    }

    const previous = new Map(
      request.handoverTasks.map((task) => [task.id, task]),
    );
    const handoverTasks = dto.handoverTasks?.map((task) => {
      const before = task.id ? previous.get(task.id) : undefined;
      return {
        id: before?.id ?? randomUUID(),
        label: task.label.trim(),
        done: task.done,
        doneAt: task.done ? (before?.done ? before.doneAt : new Date()) : null,
      };
    });

    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.resignationRequest.updateMany({
        where: { id, status: ResignationStatus.NOTICE },
        data: {
          lastWorkingDay,
          handoverStartDate,
          handoverEndDate,
          successorEmployeeId,
          ...(handoverTasks ? { handoverTasks } : {}),
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Cette procédure vient d’être modifiée ; rechargez la page.',
        );
      }
      const name = `${request.employee.firstName} ${request.employee.lastName}`;
      if (successorUserId) {
        await this.notifications.notifyUser(tx, successorUserId, {
          type: NotificationType.RESIGNATION_UPDATED,
          title: 'Passation de responsabilités',
          message: `Vous reprenez les responsabilités de ${name}${handoverStartDate && handoverEndDate ? ` (passation du ${dayLabel(handoverStartDate)} au ${dayLabel(handoverEndDate)})` : ''}.`,
          entityId: id,
        });
      }
      if (lastWorkingDay.getTime() !== request.lastWorkingDay.getTime()) {
        await this.notifications.notifyUser(tx, request.employee.userId, {
          type: NotificationType.RESIGNATION_UPDATED,
          title: 'Démission : date modifiée',
          message: `Votre dernier jour est fixé au ${dayLabel(lastWorkingDay)}.`,
          entityId: id,
        });
        await this.history(
          tx,
          request.employeeId,
          actor.id,
          `Démission : dernier jour fixé au ${dayLabel(lastWorkingDay)} (au lieu du ${dayLabel(request.lastWorkingDay)})`,
        );
      }
      return tx.resignationRequest.findUniqueOrThrow({
        where: { id },
        include: requestInclude,
      });
    });
    return (await this.present([saved], actor))[0];
  }

  /** Clôture définitive : la fiche et le compte de l'employé sont désactivés. */
  async close(id: string, actor: AuthenticatedUser, dto: ResignationNoteDto) {
    const request = await this.managed(id, actor, [ResignationStatus.NOTICE]);
    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.resignationRequest.updateMany({
        where: { id, status: ResignationStatus.NOTICE },
        data: {
          status: ResignationStatus.CLOSED,
          closedAt: new Date(),
          closedById: actor.id,
          closingNote: dto.note?.trim() || null,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Cette procédure vient d’être modifiée ; rechargez la page.',
        );
      }
      await tx.employee.update({
        where: { id: request.employeeId },
        data: { status: EmployeeStatus.INACTIVE },
      });
      if (request.employee.userId) {
        await tx.user.update({
          where: { id: request.employee.userId },
          data: { status: UserStatus.INACTIVE },
        });
      }
      await this.history(
        tx,
        request.employeeId,
        actor.id,
        `Départ : démission du ${dayLabel(request.noticeStartDate)}, dernier jour le ${dayLabel(request.lastWorkingDay)} — procédure clôturée, fiche et compte désactivés${dto.note?.trim() ? ` (${dto.note.trim()})` : ''}`,
        EmployeeHistoryType.STATUS_CHANGED,
      );
      return tx.resignationRequest.findUniqueOrThrow({
        where: { id },
        include: requestInclude,
      });
    });
    return (await this.present([saved], actor))[0];
  }

  /**
   * Annulation : l'employé retire sa démission tant qu'elle est en validation ;
   * les RH peuvent aussi arrêter une procédure en préavis (rétractation acceptée…).
   */
  async cancel(id: string, actor: AuthenticatedUser, dto: ResignationNoteDto) {
    const request = await this.prisma.resignationRequest.findUnique({
      where: { id },
      include: requestInclude,
    });
    if (!request) throw new NotFoundException('Démission introuvable.');
    const isOwner = request.employee.userId === actor.id;
    const manages =
      !isOwner &&
      employeeInScope(scopeFor(actor, RESIGNATION_MANAGE), request.employee);
    const allowed =
      (isOwner && request.status === ResignationStatus.PENDING) ||
      (manages && OPEN_STATUSES.some((status) => status === request.status));
    if (!allowed) {
      throw new ForbiddenException(
        isOwner
          ? 'Votre démission est déjà acceptée : adressez-vous aux RH.'
          : 'Vous ne pouvez pas annuler cette procédure.',
      );
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.resignationRequest.updateMany({
        where: { id, status: request.status },
        data: {
          status: ResignationStatus.CANCELLED,
          closingNote: dto.note?.trim() || null,
          closedAt: new Date(),
          closedById: actor.id,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Cette procédure vient d’être modifiée ; rechargez la page.',
        );
      }
      if (!isOwner) {
        await this.notifications.notifyUser(tx, request.employee.userId, {
          type: NotificationType.RESIGNATION_UPDATED,
          title: 'Procédure de démission annulée',
          message: `Votre procédure de démission a été annulée par les RH${dto.note?.trim() ? ` (${dto.note.trim()})` : ''}.`,
          entityId: id,
        });
      }
      await this.history(
        tx,
        request.employeeId,
        actor.id,
        isOwner
          ? 'Démission retirée par l’employé'
          : `Procédure de démission annulée par les RH${dto.note?.trim() ? ` (${dto.note.trim()})` : ''}`,
      );
      return tx.resignationRequest.findUniqueOrThrow({
        where: { id },
        include: requestInclude,
      });
    });
    return (await this.present([saved], actor))[0];
  }

  // ─── Réintégration ──────────────────────────────────────────────────────────

  /** Avant la réactivation d'une fiche : la dernière démission clôturée, sans retour enregistré. */
  async reinstatement(employeeId: string, actor: AuthenticatedUser) {
    const employee = await this.inactiveEmployee(employeeId, actor);
    const resignation = await this.lastClosedResignation(employee.id);
    return {
      employee: {
        id: employee.id,
        firstName: employee.firstName,
        lastName: employee.lastName,
        employeeNumber: employee.employeeNumber,
      },
      resignation: resignation
        ? {
            id: resignation.id,
            contractTypeLabel: resignation.contractTypeLabel,
            reason: resignation.reason,
            noticeStartDate: resignation.noticeStartDate,
            lastWorkingDay: resignation.lastWorkingDay,
            closedAt: resignation.closedAt,
          }
        : null,
    };
  }

  /**
   * Réactive la fiche et le compte d'un employé parti (après une démission ou une désactivation) :
   * date de retour et motif sont tracés sur la démission et dans l'historique de l'employé.
   */
  async reinstate(
    employeeId: string,
    actor: AuthenticatedUser,
    dto: ReinstateEmployeeDto,
  ) {
    const employee = await this.inactiveEmployee(employeeId, actor);
    const resignation = await this.lastClosedResignation(employee.id);
    const returnDate = dto.returnDate ? parseDay(dto.returnDate) : today();
    if (resignation && returnDate < resignation.lastWorkingDay) {
      throw new BadRequestException(
        `La date de retour ne peut pas précéder le dernier jour travaillé (${dayLabel(resignation.lastWorkingDay)}).`,
      );
    }
    const note = dto.reason?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id: employee.id },
        data: { status: EmployeeStatus.ACTIVE },
      });
      if (employee.userId) {
        await tx.user.update({
          where: { id: employee.userId },
          data: { status: UserStatus.ACTIVE },
        });
      }
      if (resignation) {
        await tx.resignationRequest.update({
          where: { id: resignation.id },
          data: { returnDate, returnedById: actor.id, returnNote: note },
        });
      }
      await this.history(
        tx,
        employee.id,
        actor.id,
        resignation
          ? `Retour dans l’entreprise le ${dayLabel(returnDate)} — après la démission du ${dayLabel(resignation.noticeStartDate)} (dernier jour le ${dayLabel(resignation.lastWorkingDay)})${note ? ` : ${note}` : ''}`
          : `Réactivation de la fiche : retour le ${dayLabel(returnDate)}${note ? ` : ${note}` : ''}`,
        EmployeeHistoryType.REINSTATED,
      );
    });
    return { id: employee.id, status: EmployeeStatus.ACTIVE, returnDate };
  }

  private async inactiveEmployee(employeeId: string, actor: AuthenticatedUser) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: {
        id: true,
        status: true,
        firstName: true,
        lastName: true,
        employeeNumber: true,
        ...placementSelect,
      },
    });
    if (!employee) throw new NotFoundException('Employé introuvable.');
    if (
      !actor.permissions.includes('employee.manage') ||
      !employeeInScope(scopeFor(actor, 'employee.manage'), employee)
    ) {
      throw new ForbiddenException(
        'Cet employé n’est pas dans votre périmètre de gestion.',
      );
    }
    if (employee.status === EmployeeStatus.ACTIVE) {
      throw new ConflictException('Cette fiche est déjà active.');
    }
    return employee;
  }

  private lastClosedResignation(employeeId: string) {
    return this.prisma.resignationRequest.findFirst({
      where: {
        employeeId,
        status: ResignationStatus.CLOSED,
        OR: [{ returnDate: null }, { returnDate: { isSet: false } }],
      },
      orderBy: { closedAt: 'desc' },
    });
  }

  /** Trace dans l'historique professionnel de l'employé (onglet Historique du dossier). */
  private history(
    tx: Prisma.TransactionClient,
    employeeId: string,
    actorId: string,
    description: string,
    type: EmployeeHistoryType = EmployeeHistoryType.RESIGNATION,
  ) {
    return tx.employeeHistory.create({
      data: { employeeId, actorId, type, description },
    });
  }

  // ─── Configuration › Démissions ─────────────────────────────────────────────

  async rules() {
    const types = await this.prisma.contractType.findMany({
      orderBy: { label: 'asc' },
      select: {
        id: true,
        label: true,
        isActive: true,
        resignationNoticeDays: true,
        resignationHandoverDays: true,
      },
    });
    return types.map((type) => ({
      id: type.id,
      label: type.label,
      isActive: type.isActive,
      ...ruleFor(type),
      defaults: defaultRuleFor(type.label),
    }));
  }

  async setRule(contractTypeId: string, dto: ResignationRuleDto) {
    if (dto.handoverDays > dto.noticeDays) {
      throw new BadRequestException(
        'La passation ne peut pas durer plus longtemps que le préavis.',
      );
    }
    const exists = await this.prisma.contractType.findUnique({
      where: { id: contractTypeId },
      select: { id: true },
    });
    if (!exists) throw new NotFoundException('Type de contrat introuvable.');
    await this.prisma.contractType.update({
      where: { id: contractTypeId },
      data: {
        resignationNoticeDays: dto.noticeDays,
        resignationHandoverDays: dto.handoverDays,
      },
    });
    return (await this.rules()).find((rule) => rule.id === contractTypeId);
  }

  /** Revient aux valeurs par défaut du type de contrat. */
  async resetRule(contractTypeId: string) {
    await this.prisma.contractType.update({
      where: { id: contractTypeId },
      data: { resignationNoticeDays: null, resignationHandoverDays: null },
    });
    return (await this.rules()).find((rule) => rule.id === contractTypeId);
  }

  // ─── Outils ─────────────────────────────────────────────────────────────────

  private newTasks(rule: ResignationRule) {
    return defaultHandoverTasks(rule.handoverDays).map((label) => ({
      id: randomUUID(),
      label,
      done: false,
      doneAt: null,
    }));
  }

  /** Procédure gérée par l'utilisateur (périmètre resignation.manage), au statut attendu. */
  private async managed(
    id: string,
    actor: AuthenticatedUser,
    statuses: ResignationStatus[],
  ) {
    const request = await this.prisma.resignationRequest.findUnique({
      where: { id },
      include: requestInclude,
    });
    if (!request) throw new NotFoundException('Démission introuvable.');
    this.assertManages(actor, request.employee);
    if (!statuses.includes(request.status)) {
      throw new ConflictException(
        'Cette étape n’est pas possible au statut actuel de la procédure.',
      );
    }
    return request;
  }

  private assertManages(
    actor: AuthenticatedUser,
    employee: { userId: string | null } & Parameters<typeof employeeInScope>[1],
  ) {
    if (employee?.userId === actor.id) {
      throw new ForbiddenException(
        'Vous ne pouvez pas gérer votre propre procédure de démission.',
      );
    }
    if (
      !actor.permissions.includes(RESIGNATION_MANAGE) ||
      !employeeInScope(scopeFor(actor, RESIGNATION_MANAGE), employee)
    ) {
      throw new ForbiddenException(
        'Cet employé n’est pas dans votre périmètre de gestion.',
      );
    }
  }

  private async assertNoOpenProcedure(employeeId: string, subject: string) {
    if (await this.openProcedureOf(employeeId)) {
      throw new ConflictException(
        `${subject} une procédure de démission en cours.`,
      );
    }
  }

  private openProcedureOf(employeeId: string) {
    return this.prisma.resignationRequest.findFirst({
      where: { employeeId, status: { in: OPEN_STATUSES } },
      select: { id: true },
    });
  }

  /** Ajoute l'étape en cours, les droits de l'utilisateur et le nom du remplaçant. */
  private async present(rows: RequestRow[], actor: AuthenticatedUser) {
    const successorIds = [
      ...new Set(
        rows
          .map((row) => row.successorEmployeeId)
          .filter((value): value is string => !!value),
      ),
    ];
    const successors = successorIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: successorIds } },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeNumber: true,
          },
        })
      : [];
    const successorById = new Map(successors.map((item) => [item.id, item]));
    const manageScope = scopeFor(actor, RESIGNATION_MANAGE);
    const canManageAny = actor.permissions.includes(RESIGNATION_MANAGE);
    return rows.map((row) => {
      const steps = this.workflows.stepsOf(row);
      const index = currentStepIndex(steps);
      const step =
        row.status === ResignationStatus.PENDING ? steps[index] : undefined;
      const successor = row.successorEmployeeId
        ? successorById.get(row.successorEmployeeId)
        : undefined;
      return {
        ...row,
        approvalSteps: steps,
        currentStepLabel: step ? stepLabel(step) : null,
        canDecide: canActOnStep(
          step,
          actor,
          row.employee.userId ?? '',
          RESIGNATION_MANAGE,
          row.employee,
        ),
        isFinalStep:
          !!step &&
          !steps.some(
            (other, position) =>
              position > index && other.status === ApprovalStepStatus.PENDING,
          ),
        canManage:
          canManageAny &&
          row.employee.userId !== actor.id &&
          employeeInScope(manageScope, row.employee),
        successor: successor ?? null,
        /** Fin de préavis atteinte : la procédure peut être close. */
        readyToClose:
          row.status === ResignationStatus.NOTICE &&
          row.lastWorkingDay <= today(),
      };
    });
  }

  private async employeeForUser(
    userId: string,
    options: { allowInactive?: boolean } = {},
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: {
        id: true,
        status: true,
        firstName: true,
        lastName: true,
        contractType: contractSelect,
      },
    });
    if (
      !employee ||
      (!options.allowInactive && employee.status !== EmployeeStatus.ACTIVE)
    ) {
      throw new ForbiddenException(
        'Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas déposer de démission.',
      );
    }
    return employee;
  }
}
