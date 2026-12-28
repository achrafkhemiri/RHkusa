import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CertificateRequestStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { CertificateRequestsService } from './certificate-requests.service';
import { CertificatesService } from './certificates.service';
import { CertificateDecision } from './dto/certificate.dto';

const actor = (id: string, permissions: string[]): AuthenticatedUser => ({
  id,
  email: `${id}@test`,
  roles: [],
  permissions,
  mustChangePassword: false,
});

const employee = {
  id: 'emp-1',
  status: 'ACTIVE',
  firstName: 'Sara',
  lastName: 'Test',
};
const template = {
  id: 'tpl-1',
  code: 'INTERNSHIP_CERTIFICATE',
  name: 'Attestation de stage',
  isActive: true,
  body: 'Objet du stage : {{certificate.reason}}',
};

describe('CertificateRequestsService', () => {
  let service: CertificateRequestsService;
  const prisma = {
    employee: { findUnique: jest.fn() },
    certificateTemplate: { findUnique: jest.fn() },
    certificateRequest: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  };
  const notifications = { notifyUser: jest.fn() };
  const workflows = {
    stepsOf: (request: { approvalSteps?: ApprovalStepState[] | null }) =>
      request.approvalSteps?.length ? request.approvalSteps : legacySteps(),
    startFlow: jest.fn(),
    notifyApprovers: jest.fn(),
  };
  const certificates = { generate: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      (run: (tx: typeof prisma) => unknown) => run(prisma),
    );
    workflows.startFlow.mockResolvedValue(legacySteps());
    const moduleRef = await Test.createTestingModule({
      providers: [
        CertificateRequestsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: WorkflowsService, useValue: workflows },
        { provide: CertificatesService, useValue: certificates },
      ],
    }).compile();
    service = moduleRef.get(CertificateRequestsService);
  });

  it('un employé demande une attestation de stage : circuit démarré, RH prévenus', async () => {
    prisma.employee.findUnique.mockResolvedValue(employee);
    prisma.certificateTemplate.findUnique.mockResolvedValue(template);
    prisma.certificateRequest.findFirst.mockResolvedValue(null);
    prisma.certificateRequest.create.mockResolvedValue({
      id: 'req-1',
      employee: { userId: 'user-1', departmentId: 'dep-1' },
    });

    await service.create('user-1', {
      templateId: 'tpl-1',
      reason: ' Dossier visa ',
    });

    expect(workflows.startFlow).toHaveBeenCalledWith(
      'CERTIFICATE',
      'INTERNSHIP_CERTIFICATE',
      'user-1',
    );
    expect(prisma.certificateRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          employeeId: 'emp-1',
          templateId: 'tpl-1',
          reason: 'Dossier visa',
        }) as object,
      }),
    );
    expect(workflows.notifyApprovers).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ role: 'HR' }),
      expect.objectContaining({ type: 'CERTIFICATE_REQUEST_SUBMITTED' }),
      // Place du demandeur : seuls les valideurs de son périmètre sont prévenus.
      expect.objectContaining({ departmentId: 'dep-1' }),
    );
  });

  it('refuse un compte sans fiche employé et une deuxième demande en attente du même type', async () => {
    prisma.employee.findUnique.mockResolvedValueOnce(null);
    await expect(
      service.create('admin', { templateId: 'tpl-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    prisma.employee.findUnique.mockResolvedValue(employee);
    prisma.certificateTemplate.findUnique.mockResolvedValue(template);
    prisma.certificateRequest.findFirst.mockResolvedValue({ id: 'other' });
    await expect(
      service.create('user-1', { templateId: 'tpl-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('exige le motif quand il est imprimé sur l’attestation', async () => {
    prisma.employee.findUnique.mockResolvedValue(employee);
    prisma.certificateTemplate.findUnique.mockResolvedValue(template);
    prisma.certificateRequest.findFirst.mockResolvedValue(null);
    await expect(
      service.create('user-1', { templateId: 'tpl-1', reason: '  ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.certificateRequest.create).not.toHaveBeenCalled();
  });

  it('seuls les RH valident l’étape RH ; l’approbation prévient l’employé', async () => {
    const pending = {
      id: 'req-1',
      status: CertificateRequestStatus.PENDING,
      approvalSteps: legacySteps(),
      currentStep: 0,
      employee: { userId: 'user-1' },
      template,
    };
    prisma.certificateRequest.findUnique.mockResolvedValue(pending);

    await expect(
      service.decide('req-1', actor('colleague', ['certificate.request']), {
        decision: CertificateDecision.APPROVE,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Dernière étape : l'attestation signée doit être déposée avant l'accord.
    await expect(
      service.decide('req-1', actor('hr', ['certificate.manage']), {
        decision: CertificateDecision.APPROVE,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.certificateRequest.updateMany).not.toHaveBeenCalled();

    prisma.certificateRequest.findUnique.mockResolvedValue({
      ...pending,
      signedPdfKey: 'signed.pdf',
    });
    prisma.certificateRequest.updateMany.mockResolvedValue({ count: 1 });
    await service.decide('req-1', actor('hr', ['certificate.manage']), {
      decision: CertificateDecision.APPROVE,
    });
    expect(prisma.certificateRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'APPROVED',
          reviewerId: 'hr',
        }) as object,
      }),
    );
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      prisma,
      'user-1',
      expect.objectContaining({ type: 'CERTIFICATE_REQUEST_DECIDED' }),
    );
  });

  it('le PDF n’est remis qu’au demandeur ou aux RH, et seulement une fois approuvé', async () => {
    prisma.certificateRequest.findUnique.mockResolvedValue({
      status: CertificateRequestStatus.PENDING,
      templateId: 'tpl-1',
      employeeId: 'emp-1',
      employee: { userId: 'user-1' },
    });
    await expect(
      service.pdf('req-1', actor('stranger', ['certificate.request'])),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.pdf('req-1', actor('user-1', ['certificate.request'])),
    ).rejects.toBeInstanceOf(ConflictException);

    prisma.certificateRequest.findUnique.mockResolvedValue({
      status: CertificateRequestStatus.APPROVED,
      templateId: 'tpl-1',
      employeeId: 'emp-1',
      employee: { userId: 'user-1' },
    });
    certificates.generate.mockResolvedValue({
      buffer: Buffer.from('pdf'),
      filename: 'a.pdf',
    });
    await service.pdf('req-1', actor('user-1', ['certificate.request']));
    expect(certificates.generate).toHaveBeenCalledWith(
      { templateId: 'tpl-1', employeeId: 'emp-1' },
      { allowInactive: true, reason: undefined, requestId: 'req-1' },
    );
  });

  it('attestation signée : réservée au valideur de l’étape en cours, PDF valide uniquement', async () => {
    const pending = {
      id: 'req-1',
      status: CertificateRequestStatus.PENDING,
      approvalSteps: legacySteps(),
      currentStep: 0,
      templateId: 'tpl-1',
      employeeId: 'emp-1',
      employee: { userId: 'user-1' },
      template,
    };
    prisma.certificateRequest.findUnique.mockResolvedValue(pending);
    const file = (content: string) => ({
      buffer: Buffer.from(content),
      originalname: 'signee.pdf',
      mimetype: 'application/pdf',
      size: Buffer.byteLength(content),
    });

    await expect(
      service.uploadSigned(
        'req-1',
        actor('colleague', ['certificate.request']),
        file('%PDF-1.7'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.draftPdf('req-1', actor('colleague', ['certificate.request'])),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.uploadSigned(
        'req-1',
        actor('hr', ['certificate.manage']),
        file('pas un pdf'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.certificateRequest.updateMany).not.toHaveBeenCalled();

    certificates.generate.mockResolvedValue({
      buffer: Buffer.from('pdf'),
      filename: 'a.pdf',
    });
    await service.draftPdf('req-1', actor('hr', ['certificate.manage']));
    expect(certificates.generate).toHaveBeenCalledWith(
      { templateId: 'tpl-1', employeeId: 'emp-1' },
      { allowInactive: true, reason: undefined, requestId: 'req-1' },
    );
  });
});
