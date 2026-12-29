import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AbsenceRequestStatus,
  ApprovalStepStatus,
  EmployeeStatus,
  LeaveRequestStatus,
  NotificationType,
  Prisma,
  WorkflowRequestType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeScopeWhere,
  placementSelect,
  scopeForAny,
} from '../auth/data-scope';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ApprovalStepState,
  applyDecision,
  canActOnStep,
  currentStepIndex,
  stepLabel,
} from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { employeeDay, scheduleEmployeeSelect } from './absence-schedule';
import {
  daySessions,
  formatDuration,
  halfDays,
  toMinutes,
  toTime,
  workedMinutesBetween,
} from './absence-time';
import {
  AbsenceDecision,
  CreateAbsenceRequestDto,
  ReviewAbsenceRequestDto,
} from './dto/absence.dto';

/** Valideur « RH » des absences : la gestion des congés. */
export const ABSENCE_MANAGE = 'leave.manage';
/** Permissions qui ouvrent les absences des autres employés (dans leur périmètre). */
const ABSENCE_READERS = ['leave.all.read', ABSENCE_MANAGE];

/** Une absence peut être régularisée jusqu'à 30 jours après, et demandée un an à l'avance. */
const MAX_PAST_DAYS = 30;
const MAX_FUTURE_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

const requestInclude = {
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      ...placementSelect,
    },
  },
  reviewer: { select: { id: true, email: true } },
} satisfies Prisma.AbsenceRequestInclude;

const dayLabel = (date: Date) =>
  date.toLocaleDateString('fr-FR', { timeZone: 'UTC' });

/**
 * Demandes d'absence de courte durée (une heure, une demi-journée…) : l'employé choisit
 * le jour et le créneau, la demande suit le circuit ABSENCE, et le dernier valideur
 * décide si l'absence est retenue sur le salaire.
 */
@Injectable()
export class AbsenceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly workflows: WorkflowsService,
  ) {}

  /** Horaire du demandeur ce jour-là : séances, demi-journées proposées, jour non travaillé. */
  async day(userId: string, isoDate: string) {
    const employee = await this.employeeForUser(userId);
    const date = this.parseDate(isoDate);
    const { schedule, holiday } = await employeeDay(
      this.prisma,
      employee,
      date,
    );
    const sessions = holiday ? null : daySessions(schedule, date);
    const halves = sessions ? halfDays(sessions) : null;
    const slot = (session: { start: number; end: number }) => ({
      start: toTime(session.start),
      end: toTime(session.end),
    });
    return {
      date: isoDate,
      working: !!sessions?.length,
      holiday,
      sessions: (sessions ?? []).map(slot),
      morning: halves ? slot(halves.morning) : null,
      afternoon: halves ? slot(halves.afternoon) : null,
    };
  }

  async create(userId: string, dto: CreateAbsenceRequestDto) {
    const employee = await this.employeeForUser(userId);
    const date = this.parseDate(dto.date);
    const today = new Date(new Date().toISOString().slice(0, 10));
    if (date.getTime() < today.getTime() - MAX_PAST_DAYS * DAY_MS) {
      throw new BadRequestException(
        `Une absence se déclare au plus tard ${MAX_PAST_DAYS} jours après.`,
      );
    }
    if (date.getTime() > today.getTime() + MAX_FUTURE_DAYS * DAY_MS) {
      throw new BadRequestException(
        'Une absence se demande au plus un an à l’avance.',
      );
    }
    const start = toMinutes(dto.startTime);
    const end = toMinutes(dto.endTime);
    if (end <= start) {
      throw new BadRequestException(
        'L’heure de fin doit être après l’heure de début.',
      );
    }

    const { schedule, holiday } = await employeeDay(
      this.prisma,
      employee,
      date,
    );
    if (holiday) {
      throw new BadRequestException(
        `Le ${dayLabel(date)} est un jour férié : aucune absence à demander.`,
      );
    }
    const sessions = daySessions(schedule, date);
    if (!sessions?.length) {
      throw new BadRequestException(
        `Le ${dayLabel(date)} n’est pas un jour travaillé selon votre horaire.`,
      );
    }
    const durationMinutes = workedMinutesBetween(sessions, start, end);
    if (durationMinutes <= 0) {
      const hours = sessions
        .map((item) => `${toTime(item.start)}–${toTime(item.end)}`)
        .join(' et ');
      throw new BadRequestException(
        `Ce créneau est en dehors de vos heures de travail (${hours}).`,
      );
    }

    // Un congé couvre déjà ce jour : l'absence n'a pas lieu d'être.
    const leave = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: {
          in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED],
        },
        startDate: { lte: date },
        endDate: { gte: date },
      },
      select: { id: true },
    });
    if (leave) {
      throw new ConflictException(
        `Vous avez déjà une demande de congé qui couvre le ${dayLabel(date)}.`,
      );
    }
    const sameDay = await this.prisma.absenceRequest.findMany({
      where: {
        employeeId: employee.id,
        date,
        status: {
          in: [AbsenceRequestStatus.PENDING, AbsenceRequestStatus.APPROVED],
        },
      },
      select: { startTime: true, endTime: true },
    });
    const overlap = sameDay.find(
      (other) =>
        toMinutes(other.startTime) < end && start < toMinutes(other.endTime),
    );
    if (overlap) {
      throw new ConflictException(
        `Vous avez déjà une absence de ${overlap.startTime} à ${overlap.endTime} ce jour-là.`,
      );
    }

    const approvalSteps = await this.workflows.startFlow(
      WorkflowRequestType.ABSENCE,
      null,
      userId,
    );
    const firstStep = currentStepIndex(approvalSteps);
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.absenceRequest.create({
        data: {
          employeeId: employee.id,
          date,
          startTime: dto.startTime,
          endTime: dto.endTime,
          durationMinutes,
          reason: dto.reason.trim(),
          approvalSteps,
          currentStep: firstStep,
        },
        include: requestInclude,
      });
      await this.workflows.notifyApprovers(
        tx,
        approvalSteps[firstStep],
        {
          type: NotificationType.ABSENCE_REQUEST_SUBMITTED,
          title: 'Demande d’absence à valider',
          message: `${employee.firstName} ${employee.lastName} : absence le ${dayLabel(date)} de ${dto.startTime} à ${dto.endTime} (${formatDuration(durationMinutes)}).`,
          entityId: request.id,
        },
        request.employee,
      );
      return request;
    });
  }

  async mine(actor: AuthenticatedUser) {
    const employee = await this.employeeForUser(actor.id);
    const requests = await this.prisma.absenceRequest.findMany({
      where: { employeeId: employee.id },
      include: requestInclude,
      orderBy: [{ createdAt: 'desc' }],
    });
    return requests.map((request) => this.withApproval(request, actor));
  }

  /** Toutes les absences du périmètre (RH). */
  async list(actor: AuthenticatedUser) {
    const scope = employeeScopeWhere(
      scopeForAny(actor, ABSENCE_READERS),
      actor.id,
    );
    const requests = await this.prisma.absenceRequest.findMany({
      where: scope ? { employee: { is: scope } } : undefined,
      include: requestInclude,
      orderBy: [{ createdAt: 'desc' }],
    });
    return requests.map((request) => this.withApproval(request, actor));
  }

  /** Absences dont l'étape en cours revient à l'utilisateur. */
  async toApprove(actor: AuthenticatedUser) {
    const requests = await this.prisma.absenceRequest.findMany({
      where: { status: AbsenceRequestStatus.PENDING },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return requests
      .map((request) => this.withApproval(request, actor))
      .filter((request) => request.canDecide);
  }

  async decide(
    requestId: string,
    actor: AuthenticatedUser,
    dto: ReviewAbsenceRequestDto,
  ) {
    const approve = dto.decision === AbsenceDecision.APPROVE;
    const result = await this.prisma.$transaction(async (tx) => {
      const request = await tx.absenceRequest.findUnique({
        where: { id: requestId },
        include: requestInclude,
      });
      if (!request) {
        throw new NotFoundException('Demande d’absence introuvable.');
      }
      if (request.status !== AbsenceRequestStatus.PENDING) {
        throw new ConflictException('Cette demande a déjà été traitée.');
      }
      if (request.employee.userId === actor.id) {
        throw new ForbiddenException(
          'Vous ne pouvez pas valider votre propre demande.',
        );
      }
      const steps = this.workflows.stepsOf(request);
      const stepIndex = currentStepIndex(steps);
      if (
        !canActOnStep(
          steps[stepIndex],
          actor,
          request.employee.userId ?? '',
          ABSENCE_MANAGE,
          request.employee,
        )
      ) {
        throw new ForbiddenException(
          `Cette étape revient à : ${steps[stepIndex] ? stepLabel(steps[stepIndex]) : 'personne'}.`,
        );
      }
      const note = dto.reviewerNote?.trim() || null;
      const decision = applyDecision(steps, actor.id, approve, note);
      const slot = `le ${dayLabel(request.date)} de ${request.startTime} à ${request.endTime}`;

      // Accord intermédiaire : l'étape suivante est prévenue.
      if (!decision.outcome && decision.next) {
        const moved = await tx.absenceRequest.updateMany({
          where: {
            id: requestId,
            status: AbsenceRequestStatus.PENDING,
            currentStep: request.currentStep,
          },
          data: {
            approvalSteps: decision.steps,
            currentStep: currentStepIndex(decision.steps),
          },
        });
        if (moved.count !== 1) {
          throw new ConflictException(
            'Cette demande vient d’être modifiée ; rechargez la page.',
          );
        }
        await this.workflows.notifyApprovers(
          tx,
          decision.next,
          {
            type: NotificationType.ABSENCE_REQUEST_SUBMITTED,
            title: 'Demande d’absence à valider',
            message: `${request.employee.firstName} ${request.employee.lastName} : absence ${slot}, validée à l’étape précédente.`,
            entityId: requestId,
          },
          request.employee,
        );
        return tx.absenceRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: requestInclude,
        });
      }

      // Accord final : l'entreprise choisit s'il y a retenue sur salaire.
      if (approve && typeof dto.salaryDeduction !== 'boolean') {
        throw new BadRequestException(
          'Indiquez si l’absence est retenue sur le salaire.',
        );
      }
      const deduct = approve ? dto.salaryDeduction === true : null;
      const updated = await tx.absenceRequest.updateMany({
        where: { id: requestId, status: AbsenceRequestStatus.PENDING },
        data: {
          status: approve
            ? AbsenceRequestStatus.APPROVED
            : AbsenceRequestStatus.REJECTED,
          salaryDeduction: deduct,
          reviewerId: actor.id,
          reviewerNote: note,
          reviewedAt: new Date(),
          approvalSteps: decision.steps,
          currentStep: steps.length,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Cette demande vient d’être modifiée ; rechargez la page.',
        );
      }
      const duration = formatDuration(request.durationMinutes);
      await this.notifications.notifyUser(tx, request.employee.userId, {
        type: NotificationType.ABSENCE_REQUEST_DECIDED,
        title: approve
          ? 'Demande d’absence approuvée'
          : 'Demande d’absence refusée',
        message: approve
          ? `Absence ${slot} approuvée, ${deduct ? `avec retenue sur salaire (${duration})` : 'sans retenue sur salaire'}.`
          : `Absence ${slot} refusée${note ? ` (${note})` : ''}.`,
        entityId: requestId,
      });
      return tx.absenceRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: requestInclude,
      });
    });
    return this.withApproval(result, actor);
  }

  /** L'employé annule sa demande tant qu'elle est en attente. */
  async cancel(requestId: string, actor: AuthenticatedUser) {
    const request = await this.prisma.absenceRequest.findUnique({
      where: { id: requestId },
      include: { employee: { select: { userId: true } } },
    });
    if (!request) {
      throw new NotFoundException('Demande d’absence introuvable.');
    }
    if (request.employee.userId !== actor.id) {
      throw new ForbiddenException('Vous ne pouvez annuler que vos demandes.');
    }
    const updated = await this.prisma.absenceRequest.updateMany({
      where: { id: requestId, status: AbsenceRequestStatus.PENDING },
      data: { status: AbsenceRequestStatus.CANCELLED },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'Seule une demande en attente peut être annulée.',
      );
    }
    const saved = await this.prisma.absenceRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: requestInclude,
    });
    return this.withApproval(saved, actor);
  }

  private withApproval<
    T extends {
      status: AbsenceRequestStatus;
      approvalSteps: ApprovalStepState[];
      employee: { userId: string | null };
    },
  >(request: T, actor: AuthenticatedUser) {
    const steps = this.workflows.stepsOf(request);
    const index = currentStepIndex(steps);
    const step =
      request.status === AbsenceRequestStatus.PENDING
        ? steps[index]
        : undefined;
    return {
      ...request,
      approvalSteps: steps,
      currentStepLabel: step ? stepLabel(step) : null,
      canDecide: canActOnStep(
        step,
        actor,
        request.employee.userId ?? '',
        ABSENCE_MANAGE,
        request.employee,
      ),
      // Accord de cette étape = accord final : le choix de la retenue est demandé.
      isFinalStep:
        !!step &&
        !steps.some(
          (other, position) =>
            position > index && other.status === ApprovalStepStatus.PENDING,
        ),
    };
  }

  private parseDate(isoDate: string): Date {
    const date = new Date(`${isoDate}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== isoDate
    ) {
      throw new BadRequestException('Date invalide.');
    }
    return date;
  }

  private async employeeForUser(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: {
        id: true,
        status: true,
        firstName: true,
        lastName: true,
        ...scheduleEmployeeSelect,
      },
    });
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new ForbiddenException(
        'Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas demander d’absence.',
      );
    }
    return employee;
  }
}
