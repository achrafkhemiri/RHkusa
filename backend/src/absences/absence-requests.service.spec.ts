import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { AbsenceRequestsService } from './absence-requests.service';
import { AbsenceDecision } from './dto/absence.dto';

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
  companyId: 'co-1',
  workScheduleId: null,
  branch: null,
  department: null,
  team: null,
};
/** Horaire général : 8 h – 12 h et 13 h – 17 h, du lundi au vendredi. */
const standard = {
  id: 'ws-1',
  companyId: null,
  isStandard: true,
  isSpecific: false,
  startDate: null,
  endDate: null,
  priority: 0,
  workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
  startTime: '08:00',
  endTime: '12:00',
  hasDoubleSession: true,
  afternoonStartTime: '13:00',
  afternoonEndTime: '17:00',
  dayOverrides: [],
};
// 2027-01-12 : un mardi.
const dto = {
  date: '2027-01-12',
  startTime: '11:00',
  endTime: '14:00',
  reason: 'Rendez-vous médical',
};

describe('AbsenceRequestsService', () => {
  let service: AbsenceRequestsService;
  const prisma = {
    employee: { findUnique: jest.fn() },
    workSchedule: { findMany: jest.fn() },
    publicHoliday: { findMany: jest.fn() },
    leaveRequest: { findFirst: jest.fn() },
    absenceRequest: {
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
      now: new Date('2027-01-05T09:00:00.000Z'),
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask', 'setTimeout'],
    });
  });
  afterAll(() => jest.useRealTimers());

  beforeEach(async () => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation(
      (run: (tx: typeof prisma) => unknown) => run(prisma),
    );
    prisma.employee.findUnique.mockResolvedValue(employee);
    prisma.workSchedule.findMany.mockResolvedValue([standard]);
    prisma.publicHoliday.findMany.mockResolvedValue([]);
    prisma.leaveRequest.findFirst.mockResolvedValue(null);
    prisma.absenceRequest.findMany.mockResolvedValue([]);
    workflows.startFlow.mockResolvedValue(legacySteps());
    const moduleRef = await Test.createTestingModule({
      providers: [
        AbsenceRequestsService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: notifications },
        { provide: WorkflowsService, useValue: workflows },
      ],
    }).compile();
    service = moduleRef.get(AbsenceRequestsService);
  });

  it('enregistre le temps réellement manqué (pause exclue) et prévient les valideurs', async () => {
    prisma.absenceRequest.create.mockResolvedValue({
      id: 'abs-1',
      employee: { userId: 'user-1' },
    });

    await service.create('user-1', dto);

    expect(workflows.startFlow).toHaveBeenCalledWith('ABSENCE', null, 'user-1');
    expect(prisma.absenceRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          date: new Date('2027-01-12T00:00:00.000Z'),
          startTime: '11:00',
          endTime: '14:00',
          // 11 h – 12 h et 13 h – 14 h
          durationMinutes: 120,
        }) as object,
      }),
    );
    expect(workflows.notifyApprovers).toHaveBeenCalledWith(
      prisma,
      expect.objectContaining({ role: 'HR' }),
      expect.objectContaining({ type: 'ABSENCE_REQUEST_SUBMITTED' }),
      { userId: 'user-1' },
    );
  });

  it('propose la matinée et l’après-midi selon l’horaire du jour', async () => {
    await expect(service.day('user-1', '2027-01-12')).resolves.toEqual(
      expect.objectContaining({
        working: true,
        morning: { start: '08:00', end: '12:00' },
        afternoon: { start: '13:00', end: '17:00' },
      }),
    );
  });

  it('refuse un jour non travaillé, un créneau hors horaire ou un jour déjà en congé', async () => {
    await expect(
      service.create('user-1', { ...dto, date: '2027-01-16' }),
    ).rejects.toThrow('n’est pas un jour travaillé');
    await expect(
      service.create('user-1', {
        ...dto,
        startTime: '18:00',
        endTime: '19:00',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create('user-1', {
        ...dto,
        startTime: '14:00',
        endTime: '11:00',
      }),
    ).rejects.toThrow('L’heure de fin doit être après');

    prisma.leaveRequest.findFirst.mockResolvedValue({ id: 'leave-1' });
    await expect(service.create('user-1', dto)).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.absenceRequest.create).not.toHaveBeenCalled();
  });

  it('refuse un créneau qui chevauche une autre absence du même jour', async () => {
    prisma.absenceRequest.findMany.mockResolvedValue([
      { startTime: '13:30', endTime: '15:00' },
    ]);
    await expect(service.create('user-1', dto)).rejects.toThrow(
      'déjà une absence de 13:30 à 15:00',
    );
  });

  describe('décision', () => {
    const pending = {
      id: 'abs-1',
      status: 'PENDING',
      currentStep: 0,
      date: new Date('2027-01-12T00:00:00.000Z'),
      startTime: '11:00',
      endTime: '14:00',
      durationMinutes: 120,
      approvalSteps: [],
      employee: { userId: 'user-1', firstName: 'Sara', lastName: 'Test' },
    };
    const hr = actor('hr-1', ['leave.manage']);

    beforeEach(() => {
      prisma.absenceRequest.findUnique.mockResolvedValue(pending);
      prisma.absenceRequest.updateMany.mockResolvedValue({ count: 1 });
      prisma.absenceRequest.findUniqueOrThrow.mockResolvedValue({
        ...pending,
        status: 'APPROVED',
      });
    });

    it('l’accord final exige le choix de la retenue sur salaire', async () => {
      await expect(
        service.decide('abs-1', hr, { decision: AbsenceDecision.APPROVE }),
      ).rejects.toThrow('retenue sur le salaire');
      expect(prisma.absenceRequest.updateMany).not.toHaveBeenCalled();
    });

    it('approuve avec retenue : le choix est enregistré et l’employé prévenu', async () => {
      await service.decide('abs-1', hr, {
        decision: AbsenceDecision.APPROVE,
        salaryDeduction: true,
      });
      expect(prisma.absenceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'APPROVED',
            salaryDeduction: true,
            reviewerId: 'hr-1',
          }) as object,
        }),
      );
      expect(notifications.notifyUser).toHaveBeenCalledWith(
        prisma,
        'user-1',
        expect.objectContaining({
          message: expect.stringContaining(
            'avec retenue sur salaire (2 h)',
          ) as string,
        }),
      );
    });

    it('un refus ne demande pas de choix de retenue', async () => {
      await service.decide('abs-1', hr, { decision: AbsenceDecision.REJECT });
      expect(prisma.absenceRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
            salaryDeduction: null,
          }) as object,
        }),
      );
    });

    it('le demandeur ne valide pas sa propre absence', async () => {
      await expect(
        service.decide('abs-1', actor('user-1', ['leave.manage']), {
          decision: AbsenceDecision.APPROVE,
          salaryDeduction: false,
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
