import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { ResignationDecision } from './dto/resignation.dto';
import { ResignationsService } from './resignations.service';

const actor = (id: string, permissions: string[]): AuthenticatedUser => ({
  id,
  email: `${id}@test`,
  roles: [],
  permissions,
  mustChangePassword: false,
});
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const hr = actor('hr-1', ['resignation.manage', 'resignation.read']);

const employee = (contract: string) => ({
  id: 'emp-1',
  status: 'ACTIVE',
  firstName: 'Ala',
  lastName: 'Test',
  userId: 'user-1',
  contractType: {
    label: contract,
    resignationNoticeDays: null,
    resignationHandoverDays: null,
  },
});

describe('ResignationsService', () => {
  let service: ResignationsService;
  const prisma = {
    employee: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn() },
    user: { update: jest.fn() },
    resignationRequest: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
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

  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date('2027-01-10T09:00:00.000Z'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout'],
    });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      (run: (tx: typeof prisma) => unknown) => run(prisma),
    );
    prisma.resignationRequest.findFirst.mockResolvedValue(null);
    prisma.resignationRequest.updateMany.mockResolvedValue({ count: 1 });
    prisma.employee.findMany.mockResolvedValue([]);
    workflows.startFlow.mockResolvedValue(legacySteps());
    const moduleRef = await Test.createTestingModule({
      providers: [
        ResignationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: WorkflowsService, useValue: workflows },
      ],
    }).compile();
    service = moduleRef.get(ResignationsService);
  });

  it('SIVP : la démission déposée prévoit le dernier jour dès le lendemain', async () => {
    prisma.employee.findUnique.mockResolvedValue(employee('SIVP'));
    prisma.resignationRequest.create.mockResolvedValue({
      id: 'res-1',
      employee: { userId: 'user-1' },
    });

    await service.create('user-1', { reason: 'Nouvelle opportunité' });

    expect(workflows.startFlow).toHaveBeenCalledWith(
      'RESIGNATION',
      null,
      'user-1',
    );
    expect(prisma.resignationRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          initiatedBy: 'EMPLOYEE',
          contractTypeLabel: 'SIVP',
          noticeDays: 1,
          handoverDays: 0,
          noticeStartDate: day('2027-01-10'),
          lastWorkingDay: day('2027-01-11'),
          handoverStartDate: null,
        }) as object,
      }),
    );
    expect(workflows.notifyApprovers).toHaveBeenCalled();
  });

  it('CDI : refuse un dernier jour avant la fin du mois de préavis', async () => {
    prisma.employee.findUnique.mockResolvedValue(employee('CDI'));
    await expect(
      service.create('user-1', {
        reason: 'Départ',
        desiredLastDay: '2027-01-20',
      }),
    ).rejects.toThrow('au plus tôt le 09/02/2027');
  });

  it('une seule procédure ouverte par employé', async () => {
    prisma.employee.findUnique.mockResolvedValue(employee('CDI'));
    prisma.resignationRequest.findFirst.mockResolvedValue({ id: 'open' });
    await expect(
      service.create('user-1', { reason: 'Départ' }),
    ).rejects.toThrow(ConflictException);
  });

  it('les RH lancent la procédure : préavis ouvert tout de suite, passation planifiée, employé prévenu', async () => {
    prisma.employee.findUnique.mockResolvedValue({
      ...employee('CDI'),
      companyId: 'co-1',
    });
    prisma.resignationRequest.create.mockResolvedValue({ id: 'res-2' });

    await service.start(hr, {
      employeeId: '6c1f5b62-1d2a-4a51-9a7e-0f1d6a0b8c11',
      reason: 'Démission remise par courrier',
      noticeStartDate: '2027-01-01',
    });

    const data = (
      (prisma.resignationRequest.create.mock.calls as unknown[][])[0][0] as {
        data: Record<string, unknown>;
      }
    ).data;
    expect(data).toEqual(
      expect.objectContaining({
        initiatedBy: 'HR',
        status: 'NOTICE',
        lastWorkingDay: day('2027-01-31'),
        handoverStartDate: day('2027-01-16'),
        handoverEndDate: day('2027-01-31'),
      }),
    );
    expect(
      (data.handoverTasks as { label: string }[]).map((task) => task.label),
    ).toContain('Former le remplaçant');
    expect(workflows.startFlow).not.toHaveBeenCalled();
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      prisma,
      'user-1',
      expect.objectContaining({ type: 'RESIGNATION_UPDATED' }),
    );
  });

  const notice = {
    id: 'res-1',
    employeeId: 'emp-1',
    status: 'NOTICE',
    currentStep: 0,
    noticeDays: 30,
    handoverDays: 15,
    noticeStartDate: day('2027-01-01'),
    lastWorkingDay: day('2027-01-31'),
    handoverStartDate: day('2027-01-16'),
    handoverEndDate: day('2027-01-31'),
    successorEmployeeId: null,
    handoverTasks: [],
    approvalSteps: [],
    employee: {
      id: 'emp-1',
      userId: 'user-1',
      firstName: 'Ala',
      lastName: 'Test',
    },
  };

  it('l’accord final ouvre le préavis depuis le jour du dépôt', async () => {
    const pending = { ...notice, status: 'PENDING', desiredLastDay: null };
    prisma.resignationRequest.findUnique.mockResolvedValue(pending);
    prisma.resignationRequest.findUniqueOrThrow.mockResolvedValue({
      ...pending,
      status: 'NOTICE',
    });

    await service.decide('res-1', hr, {
      decision: ResignationDecision.APPROVE,
    });

    expect(prisma.resignationRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'NOTICE',
          lastWorkingDay: day('2027-01-31'),
        }) as object,
      }),
    );
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      prisma,
      'user-1',
      expect.objectContaining({ title: 'Démission acceptée' }),
    );
  });

  it('la passation doit tenir dans le préavis', async () => {
    prisma.resignationRequest.findUnique.mockResolvedValue(notice);
    await expect(
      service.update('res-1', hr, {
        handoverStartDate: '2027-01-20',
        handoverEndDate: '2027-02-05',
      }),
    ).rejects.toThrow('pendant le préavis');
  });

  it('désigne un remplaçant (prévenu) et coche les tâches de passation', async () => {
    prisma.resignationRequest.findUnique.mockResolvedValue({
      ...notice,
      handoverTasks: [
        {
          id: 't1',
          label: 'Transmettre les dossiers',
          done: false,
          doneAt: null,
        },
      ],
    });
    prisma.employee.findUnique.mockResolvedValue({
      status: 'ACTIVE',
      userId: 'user-2',
    });
    prisma.resignationRequest.findUniqueOrThrow.mockResolvedValue(notice);

    await service.update('res-1', hr, {
      successorEmployeeId: '2b9a1c3e-7d4f-4e6a-8b2c-1a2b3c4d5e6f',
      handoverTasks: [
        { id: 't1', label: 'Transmettre les dossiers', done: true },
      ],
    });

    const data = (
      (
        prisma.resignationRequest.updateMany.mock.calls as unknown[][]
      )[0][0] as {
        data: { handoverTasks: { done: boolean; doneAt: Date | null }[] };
      }
    ).data;
    expect(data.handoverTasks[0]).toEqual(
      expect.objectContaining({ id: 't1', done: true }),
    );
    expect(data.handoverTasks[0].doneAt).toBeInstanceOf(Date);
    expect(notifications.notifyUser).toHaveBeenCalledWith(
      prisma,
      'user-2',
      expect.objectContaining({ title: 'Passation de responsabilités' }),
    );
  });

  it('la clôture désactive la fiche et le compte de l’employé', async () => {
    prisma.resignationRequest.findUnique.mockResolvedValue(notice);
    prisma.resignationRequest.findUniqueOrThrow.mockResolvedValue({
      ...notice,
      status: 'CLOSED',
    });

    await service.close('res-1', hr, { note: 'Solde de tout compte remis' });

    expect(prisma.employee.update).toHaveBeenCalledWith({
      where: { id: 'emp-1' },
      data: { status: 'INACTIVE' },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { status: 'INACTIVE' },
    });
  });

  it('l’employé ne retire plus sa démission une fois le préavis ouvert', async () => {
    prisma.resignationRequest.findUnique.mockResolvedValue(notice);
    await expect(
      service.cancel('res-1', actor('user-1', ['resignation.request']), {}),
    ).rejects.toThrow(ForbiddenException);
  });

  it('les RH ne gèrent pas leur propre démission', async () => {
    prisma.resignationRequest.findUnique.mockResolvedValue({
      ...notice,
      employee: { ...notice.employee, userId: 'hr-1' },
    });
    await expect(service.close('res-1', hr, {})).rejects.toThrow(
      'propre procédure',
    );
  });
});
