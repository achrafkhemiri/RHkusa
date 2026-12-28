import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ApprovalStepStatus,
  CertificateRequestStatus,
  EmployeeStatus,
  NotificationType,
  Prisma,
  WorkflowRequestType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeInScope,
  employeeScopeWhere,
  placementSelect,
  scopeForAny,
} from '../auth/data-scope';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ApprovalStepState,
  stepLabel,
  applyDecision,
  canActOnStep,
  currentStepIndex,
} from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { CertificatesService } from './certificates.service';
import {
  CertificateDecision,
  CreateCertificateRequestDto,
  ReviewCertificateRequestDto,
} from './dto/certificate.dto';

/** PDF signé déposé par le valideur. */
export type SignedCertificateUpload = {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
};

export const MAX_SIGNED_PDF_SIZE = 10 * 1024 * 1024;
const SIGNED_DIRECTORY = join(process.cwd(), 'storage', 'certificate-signed');

/** Valideur « RH » des attestations. */
export const CERTIFICATE_MANAGE = 'certificate.manage';
/** Permissions qui ouvrent les attestations des autres employés (dans leur périmètre). */
const CERTIFICATE_READERS = ['certificate.read', CERTIFICATE_MANAGE];

const requestInclude = {
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      // Place du demandeur : périmètre des valideurs et des lecteurs.
      ...placementSelect,
    },
  },
  template: { select: { id: true, code: true, name: true } },
  reviewer: { select: { id: true, email: true } },
} satisfies Prisma.CertificateRequestInclude;

/**
 * Demandes d'attestation : l'employé choisit un type (modèle : travail, stage…),
 * la demande suit le circuit de validation, puis le PDF est disponible.
 */
@Injectable()
export class CertificateRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly workflows: WorkflowsService,
    private readonly certificates: CertificatesService,
  ) {}

  /** Types d'attestation qu'un employé peut demander (modèles actifs). */
  async requestTypes() {
    const templates = await this.prisma.certificateTemplate.findMany({
      where: { isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        body: true,
      },
      orderBy: { name: 'asc' },
    });
    // usesReason : le motif saisi est imprimé sur l'attestation (formation, compte bancaire…).
    return templates.map(({ body, ...template }) => ({
      ...template,
      usesReason: /\{\{\s*certificate\.reason\s*\}\}/.test(body),
    }));
  }

  async create(userId: string, dto: CreateCertificateRequestDto) {
    const employee = await this.employeeForUser(userId);
    const template = await this.prisma.certificateTemplate.findUnique({
      where: { id: dto.templateId },
      select: { id: true, code: true, name: true, isActive: true, body: true },
    });
    if (!template || !template.isActive) {
      throw new NotFoundException(
        'Type d’attestation introuvable ou désactivé.',
      );
    }
    const pending = await this.prisma.certificateRequest.findFirst({
      where: {
        employeeId: employee.id,
        templateId: template.id,
        status: CertificateRequestStatus.PENDING,
      },
      select: { id: true },
    });
    if (pending) {
      throw new ConflictException(
        `Vous avez déjà une demande « ${template.name} » en attente.`,
      );
    }

    // Circuit de validation (Configuration › Workflows), figé pour cette demande.
    const approvalSteps = await this.workflows.startFlow(
      WorkflowRequestType.CERTIFICATE,
      template.code,
      userId,
    );
    const firstStep = currentStepIndex(approvalSteps);
    const reason = dto.reason?.trim() || null;
    if (!reason && template.body.includes('certificate.reason')) {
      throw new BadRequestException(
        `Précisez le motif : il figure sur l’« ${template.name} ».`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const request = await tx.certificateRequest.create({
        data: {
          employeeId: employee.id,
          templateId: template.id,
          reason,
          approvalSteps,
          currentStep: firstStep,
        },
        include: requestInclude,
      });
      await this.workflows.notifyApprovers(
        tx,
        approvalSteps[firstStep],
        {
          type: NotificationType.CERTIFICATE_REQUEST_SUBMITTED,
          title: 'Demande d’attestation à valider',
          message: `${employee.firstName} ${employee.lastName} demande : ${template.name}.`,
          entityId: request.id,
        },
        request.employee,
      );
      return request;
    });
  }

  /** Mes demandes, avec l'étape où chacune en est. */
  async mine(actor: AuthenticatedUser) {
    const employee = await this.employeeForUser(actor.id);
    const requests = await this.prisma.certificateRequest.findMany({
      where: { employeeId: employee.id },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return requests.map((request) => this.withApproval(request, actor));
  }

  /** Toutes les demandes (RH). */
  async list(actor: AuthenticatedUser) {
    const scope = employeeScopeWhere(
      scopeForAny(actor, CERTIFICATE_READERS),
      actor.id,
    );
    const requests = await this.prisma.certificateRequest.findMany({
      where: scope ? { employee: { is: scope } } : undefined,
      include: requestInclude,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    return requests.map((request) => this.withApproval(request, actor));
  }

  /** Demandes dont l'étape en cours revient à l'utilisateur (chef d'équipe, manager, RH…). */
  async toApprove(actor: AuthenticatedUser) {
    const requests = await this.prisma.certificateRequest.findMany({
      where: { status: CertificateRequestStatus.PENDING },
      include: requestInclude,
      orderBy: { createdAt: 'asc' },
    });
    return requests
      .map((request) => this.withApproval(request, actor))
      .filter((request) => request.canDecide);
  }

  async decide(
    requestId: string,
    actor: AuthenticatedUser,
    dto: ReviewCertificateRequestDto,
  ) {
    const approve = dto.decision === CertificateDecision.APPROVE;
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.certificateRequest.findUnique({
        where: { id: requestId },
        include: requestInclude,
      });
      if (!request) {
        throw new NotFoundException('Demande d’attestation introuvable.');
      }
      if (request.status !== CertificateRequestStatus.PENDING) {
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
          CERTIFICATE_MANAGE,
          request.employee,
        )
      ) {
        throw new ForbiddenException(
          `Cette étape revient à : ${steps[stepIndex] ? stepLabel(steps[stepIndex]) : 'personne'}.`,
        );
      }
      const note = dto.reviewerNote?.trim() || null;
      const result = applyDecision(steps, actor.id, approve, note);

      // Accord intermédiaire : la demande reste en attente, l'étape suivante est prévenue.
      if (!result.outcome && result.next) {
        const moved = await tx.certificateRequest.updateMany({
          where: {
            id: requestId,
            status: CertificateRequestStatus.PENDING,
            currentStep: request.currentStep,
          },
          data: {
            approvalSteps: result.steps,
            currentStep: currentStepIndex(result.steps),
          },
        });
        if (moved.count !== 1) {
          throw new ConflictException(
            'Cette demande vient d’être modifiée ; rechargez la page.',
          );
        }
        await this.workflows.notifyApprovers(
          tx,
          result.next,
          {
            type: NotificationType.CERTIFICATE_REQUEST_SUBMITTED,
            title: 'Demande d’attestation à valider',
            message: `${request.template.name} : validée à l’étape précédente, à vous de décider.`,
            entityId: requestId,
          },
          request.employee,
        );
        return tx.certificateRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: requestInclude,
        });
      }

      // Dernière étape : l'attestation signée doit avoir été déposée avant l'accord.
      if (approve && !request.signedPdfKey) {
        throw new BadRequestException(
          'Déposez l’attestation signée avant d’approuver la demande.',
        );
      }
      const updated = await tx.certificateRequest.updateMany({
        where: { id: requestId, status: CertificateRequestStatus.PENDING },
        data: {
          ...(approve
            ? {}
            : {
                signedPdfKey: null,
                signedPdfName: null,
                signedById: null,
                signedAt: null,
              }),
          status: approve
            ? CertificateRequestStatus.APPROVED
            : CertificateRequestStatus.REJECTED,
          reviewerId: actor.id,
          reviewerNote: note,
          reviewedAt: new Date(),
          approvalSteps: result.steps,
          currentStep: steps.length,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Cette demande vient d’être modifiée ; rechargez la page.',
        );
      }
      if (!approve && request.signedPdfKey) {
        await this.removeSignedFile(request.signedPdfKey);
      }
      await this.notifications.notifyUser(tx, request.employee.userId, {
        type: NotificationType.CERTIFICATE_REQUEST_DECIDED,
        title: approve
          ? 'Demande d’attestation approuvée'
          : 'Demande d’attestation refusée',
        message: approve
          ? `${request.template.name} : votre attestation est prête, téléchargez-la dans Gestion des demandes.`
          : `${request.template.name} : votre demande a été refusée${note ? ` (${note})` : ''}.`,
        entityId: requestId,
      });
      return tx.certificateRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: requestInclude,
      });
    });
  }

  /** L'employé annule sa demande tant qu'elle est en attente. */
  async cancel(requestId: string, userId: string) {
    const request = await this.prisma.certificateRequest.findUnique({
      where: { id: requestId },
      include: { employee: { select: { userId: true } } },
    });
    if (!request) {
      throw new NotFoundException('Demande d’attestation introuvable.');
    }
    if (request.employee.userId !== userId) {
      throw new ForbiddenException('Vous ne pouvez annuler que vos demandes.');
    }
    const updated = await this.prisma.certificateRequest.updateMany({
      where: { id: requestId, status: CertificateRequestStatus.PENDING },
      data: { status: CertificateRequestStatus.CANCELLED },
    });
    if (updated.count !== 1) {
      throw new ConflictException(
        'Seule une demande en attente peut être annulée.',
      );
    }
    return this.prisma.certificateRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: requestInclude,
    });
  }

  /** PDF d'une demande approuvée : pour le demandeur, ou les RH. */
  async pdf(requestId: string, actor: AuthenticatedUser) {
    const request = await this.prisma.certificateRequest.findUnique({
      where: { id: requestId },
      include: { employee: { select: placementSelect } },
    });
    if (!request) {
      throw new NotFoundException('Demande d’attestation introuvable.');
    }
    const isOwner = request.employee.userId === actor.id;
    const isHr = employeeInScope(
      scopeForAny(actor, CERTIFICATE_READERS),
      request.employee,
    );
    if (!isOwner && !isHr) {
      throw new ForbiddenException('Cette attestation ne vous concerne pas.');
    }
    if (request.status !== CertificateRequestStatus.APPROVED) {
      throw new ConflictException(
        'L’attestation n’est disponible qu’une fois la demande approuvée.',
      );
    }
    if (request.signedPdfKey) {
      return {
        buffer: await readFile(join(SIGNED_DIRECTORY, request.signedPdfKey)),
        filename: `attestation-signee-${requestId.slice(0, 8)}.pdf`,
      };
    }
    return this.certificates.generate(
      { templateId: request.templateId, employeeId: request.employeeId },
      { allowInactive: true, reason: request.reason, requestId },
    );
  }

  /**
   * Attestation avant signature, pour le valideur de l'étape en cours : il la télécharge,
   * la signe, puis la dépose (uploadSigned). Le numéro d'ordre attribué ici est conservé.
   */
  async draftPdf(requestId: string, actor: AuthenticatedUser) {
    const request = await this.pendingForDecider(requestId, actor);
    return this.certificates.generate(
      { templateId: request.templateId, employeeId: request.employeeId },
      { allowInactive: true, reason: request.reason, requestId },
    );
  }

  /** Dépôt (ou remplacement) de l'attestation signée par le valideur de l'étape en cours. */
  async uploadSigned(
    requestId: string,
    actor: AuthenticatedUser,
    file: SignedCertificateUpload,
  ) {
    const request = await this.pendingForDecider(requestId, actor);
    if (
      file.mimetype !== 'application/pdf' ||
      !file.originalname.toLowerCase().endsWith('.pdf') ||
      file.size < 1 ||
      file.size > MAX_SIGNED_PDF_SIZE ||
      file.size !== file.buffer.length ||
      file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
    ) {
      throw new BadRequestException(
        'Déposez un fichier PDF valide de 10 Mo maximum.',
      );
    }
    const key = `${randomUUID()}.pdf`;
    await mkdir(SIGNED_DIRECTORY, { recursive: true });
    await writeFile(join(SIGNED_DIRECTORY, key), file.buffer, {
      flag: 'wx',
      mode: 0o600,
    });
    const updated = await this.prisma.certificateRequest.updateMany({
      where: { id: requestId, status: CertificateRequestStatus.PENDING },
      data: {
        signedPdfKey: key,
        signedPdfName: file.originalname
          .replace(/[^\p{L}\p{N} ._()-]/gu, '_')
          .slice(0, 160),
        signedById: actor.id,
        signedAt: new Date(),
      },
    });
    if (updated.count !== 1) {
      await this.removeSignedFile(key);
      throw new ConflictException('Cette demande a déjà été traitée.');
    }
    if (request.signedPdfKey) await this.removeSignedFile(request.signedPdfKey);
    const saved = await this.prisma.certificateRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: requestInclude,
    });
    return this.withApproval(saved, actor);
  }

  /** Demande en attente dont l'étape en cours revient à l'utilisateur. */
  private async pendingForDecider(requestId: string, actor: AuthenticatedUser) {
    const request = await this.prisma.certificateRequest.findUnique({
      where: { id: requestId },
      include: requestInclude,
    });
    if (!request) {
      throw new NotFoundException('Demande d’attestation introuvable.');
    }
    if (request.status !== CertificateRequestStatus.PENDING) {
      throw new ConflictException('Cette demande a déjà été traitée.');
    }
    if (!this.withApproval(request, actor).canDecide) {
      throw new ForbiddenException(
        'Cette étape de validation ne vous revient pas.',
      );
    }
    return request;
  }

  private async removeSignedFile(key: string): Promise<void> {
    await unlink(join(SIGNED_DIRECTORY, key)).catch(() => undefined);
  }

  private withApproval<
    T extends {
      status: CertificateRequestStatus;
      approvalSteps: ApprovalStepState[];
      employee: { userId: string | null };
      signedPdfKey?: string | null;
    },
  >(request: T, actor: AuthenticatedUser) {
    const steps = this.workflows.stepsOf(request);
    const index = currentStepIndex(steps);
    const step =
      request.status === CertificateRequestStatus.PENDING
        ? steps[index]
        : undefined;
    const { signedPdfKey, ...rest } = request;
    return {
      ...rest,
      approvalSteps: steps,
      currentStepLabel: step ? stepLabel(step) : null,
      canDecide: canActOnStep(
        step,
        actor,
        request.employee.userId ?? '',
        CERTIFICATE_MANAGE,
        request.employee,
      ),
      // Accord de cette étape = accord final : la signature est demandée.
      isFinalStep:
        !!step &&
        !steps.some(
          (other, position) =>
            position > index && other.status === ApprovalStepStatus.PENDING,
        ),
      hasSignedPdf: !!signedPdfKey,
    };
  }

  private async employeeForUser(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true, status: true, firstName: true, lastName: true },
    });
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new ForbiddenException(
        'Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas demander d’attestation. Connectez-vous avec le compte de l’employé.',
      );
    }
    return employee;
  }
}
