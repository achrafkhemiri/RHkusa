import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { LeaveDecision } from './dto/leave.dto';
import { LeavesService } from './leaves.service';
import { WorkCalendarService } from '../configuration/work-calendar.service';
import {
  countWorkingDays,
  isWorkingDay,
} from '../configuration/working-calendar';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';

/** Workflows réels (fonctions pures) sans base : circuit par défaut, RH seuls. */
const workflowsMock = {
  stepsOf: (request: { approvalSteps?: ApprovalStepState[] | null }) =>
    request.approvalSteps?.length ? request.approvalSteps : legacySteps(),
  startFlow: () => Promise.resolve(legacySteps()),
  notifyApprovers: jest.fn(),
};

/** Calendrier par défaut (lundi–vendredi, sans jour férié) pour ces tests. */
const workCalendarMock = {
  countWorkingDays: (startDate: Date, endDate: Date) =>
    Promise.resolve(countWorkingDays(startDate, endDate, [], [])),
  workingDates: (startDate: Date, endDate: Date) => {
    const dates: Date[] = [];
    for (let t = startDate.getTime(); t <= endDate.getTime(); t += 86400000) {
      if (isWorkingDay(new Date(t), [], [])) dates.push(new Date(t));
    }
    return Promise.resolve(dates);
  },
};

describe('LeavesService', () => {
  let service: LeavesService;
  const createRequestMock: jest.MockedFunction<
    (args: { data: { requestedDays: number } }) => Promise<{ id: string }>
  > = jest.fn();
  const transactionMock = {
    leaveRequest: {
      create: createRequestMock,
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    employee: { findUnique: jest.fn(), findMany: jest.fn() },
    interimLink: { findMany: jest.fn() },
  };
  const notificationsMock = {
    notifyRole: jest.fn(),
    notifyUser: jest.fn(),
  };
  const prismaMock = {
    employee: {
      findUnique: jest.fn(),
    },
    leaveType: {
      findUnique: jest.fn(),
    },
    leaveRequest: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: createRequestMock,
    },
    leaveBalance: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(
      (callback: (transaction: typeof transactionMock) => unknown) =>
        callback(transactionMock),
    ),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'employee-id',
      status: 'ACTIVE',
    });
    prismaMock.leaveType.findUnique.mockResolvedValue({
      id: 'leave-type-id',
      isActive: true,
      tracksBalance: false,
    });
    prismaMock.leaveRequest.findFirst.mockResolvedValue(null);
    createRequestMock.mockResolvedValue({
      id: 'request-id',
      employee: { firstName: 'Ada', lastName: 'Lovelace' },
      leaveType: { name: 'Annual leave' },
    } as never);
    transactionMock.leaveRequest.findUnique.mockReset();
    transactionMock.leaveRequest.updateMany.mockReset();
    transactionMock.leaveRequest.findUniqueOrThrow.mockReset();
    transactionMock.employee.findUnique.mockReset();
    transactionMock.employee.findMany.mockReset();
    transactionMock.interimLink.findMany.mockReset();
    transactionMock.interimLink.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeavesService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: WorkCalendarService, useValue: workCalendarMock },
        { provide: WorkflowsService, useValue: workflowsMock },
      ],
    }).compile();

    service = module.get(LeavesService);
  });

  it('counts weekdays inclusively across a weekend', async () => {
    await expect(
      service.createRequest('user-id', {
        leaveTypeId: 'leave-type-id',
        startDate: '2026-12-11',
        endDate: '2026-12-14',
        reason: 'Annual leave',
      }),
    ).resolves.toMatchObject({ id: 'request-id' });
    expect(createRequestMock.mock.calls[0]?.[0].data.requestedDays).toBe(2);
    // Circuit par défaut : l'étape RH est prévenue.
    expect(workflowsMock.notifyApprovers).toHaveBeenCalledWith(
      transactionMock,
      expect.objectContaining({ role: 'HR' }),
      expect.objectContaining({ entityId: 'request-id' }),
      // Place du demandeur : seuls les valideurs de son périmètre sont prévenus.
      expect.objectContaining({ firstName: 'Ada' }),
    );
  });

  it('accepte une demande au-delà du solde et prévient les valideurs du dépassement', async () => {
    prismaMock.leaveType.findUnique.mockResolvedValue({
      id: 'leave-type-id',
      code: 'MATERNITY',
      isActive: true,
      tracksBalance: true,
    });
    jest.spyOn(service, 'syncAccruedBalances').mockResolvedValue(undefined);
    // 2 jours ouvrés demandés (11 et 14 décembre), 1,5 disponible.
    prismaMock.leaveBalance.findUnique.mockResolvedValue({
      id: 'balance-id',
      entitledDays: 3,
      usedDays: 1.5,
    });

    await service.createRequest('user-id', {
      leaveTypeId: 'leave-type-id',
      startDate: '2026-12-11',
      endDate: '2026-12-14',
      reason: 'Dépassement',
    });

    expect(createRequestMock.mock.calls[0]?.[0].data).toEqual(
      expect.objectContaining({ requestedDays: 2, overBalanceDays: 0.5 }),
    );
    expect(workflowsMock.notifyApprovers).toHaveBeenCalledWith(
      transactionMock,
      expect.anything(),
      expect.objectContaining({
        message: expect.stringContaining(
          'dépasse son solde de 0,5 j',
        ) as string,
      }),
      expect.anything(),
    );
  });

  it('renvoie la demande qui chevauche la période, pour proposer un lien vers elle', async () => {
    prismaMock.leaveRequest.findFirst.mockResolvedValue({
      id: 'existing-id',
      startDate: new Date('2026-12-10T00:00:00.000Z'),
      endDate: new Date('2026-12-15T00:00:00.000Z'),
      status: 'PENDING',
      leaveType: { name: 'Congé annuel' },
    });
    const error = await service
      .createRequest('user-id', {
        leaveTypeId: 'leave-type-id',
        startDate: '2026-12-11',
        endDate: '2026-12-14',
        reason: 'Chevauchement',
      })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual(
      expect.objectContaining({
        conflictingRequest: expect.objectContaining({
          id: 'existing-id',
          status: 'PENDING',
          leaveTypeName: 'Congé annuel',
        }) as unknown,
      }),
    );
    expect(createRequestMock).not.toHaveBeenCalled();
  });

  it('rejects a period containing only weekend days', async () => {
    await expect(
      service.createRequest('user-id', {
        leaveTypeId: 'leave-type-id',
        startDate: '2026-12-12',
        endDate: '2026-12-13',
        reason: 'Weekend only',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(createRequestMock).not.toHaveBeenCalled();
  });

  it('notifies the linked employee when HR decides a request', async () => {
    transactionMock.leaveRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      status: 'PENDING',
      employeeId: 'employee-id',
      employee: { id: 'employee-id', userId: 'employee-user-id' },
      leaveTypeId: 'leave-type-id',
      leaveType: { tracksBalance: false, name: 'Annual leave' },
      startDate: new Date('2026-12-11T00:00:00.000Z'),
      endDate: new Date('2026-12-14T00:00:00.000Z'),
    });
    transactionMock.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    transactionMock.leaveRequest.findUniqueOrThrow.mockResolvedValue({
      id: 'request-id',
      status: 'APPROVED',
    });

    await service.decideRequest(
      'request-id',
      {
        id: 'manager-id',
        email: 'rh@kusa.local',
        roles: ['HR_MANAGER'],
        permissions: ['leave.manage'],
        mustChangePassword: false,
      },
      {
        decision: LeaveDecision.APPROVE,
      },
    );

    expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
      transactionMock,
      'employee-user-id',
      expect.objectContaining({ entityId: 'request-id' }),
    );
  });

  it('prévient les responsables (chef d’équipe et RH) quand un employé annule sa demande', async () => {
    const step = (
      role: string,
      status: string,
      extra: Partial<ApprovalStepState> = {},
    ) =>
      ({
        role,
        status,
        approverUserId: null,
        decidedById: null,
        decidedAt: null,
        note: null,
        ...extra,
      }) as ApprovalStepState;
    transactionMock.leaveRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      status: 'PENDING',
      startDate: new Date('2027-01-12T00:00:00.000Z'),
      endDate: new Date('2027-01-14T00:00:00.000Z'),
      employeeId: 'employee-id',
      leaveTypeId: 'leave-type-id',
      approvalSteps: [
        step('TEAM_LEAD', 'APPROVED', {
          approverUserId: 'lead-user',
          decidedById: 'lead-user',
        }),
        step('HR', 'PENDING'),
        step('ADMIN', 'PENDING'),
      ],
      employee: {
        userId: 'employee-user',
        firstName: 'Ada',
        lastName: 'Lovelace',
      },
      leaveType: { tracksBalance: false, name: 'Congé annuel' },
    });
    transactionMock.leaveRequest.updateMany.mockResolvedValue({ count: 1 });

    await service.cancelRequest(
      'request-id',
      'employee-user',
      ' Projet urgent ',
    );

    const text =
      'Ada Lovelace a annulé sa demande de Congé annuel du 12/01/2027 au 14/01/2027. Motif : Projet urgent';
    const userCalls = notificationsMock.notifyUser.mock.calls as [
      unknown,
      string,
      { type: string; message: string },
    ][];
    expect(userCalls.map((call) => call[1])).toEqual(['lead-user']);
    expect(userCalls[0][2].type).toBe('LEAVE_REQUEST_CANCELLED');
    expect(userCalls[0][2].message).toContain(text);
    // RH (étape en cours) prévenus ; l'étape administrateur n'est pas encore atteinte.
    const roleCalls = notificationsMock.notifyRole.mock.calls as [
      unknown,
      string,
      { message: string },
    ][];
    expect(roleCalls.map((call) => call[1])).toEqual(['HR_MANAGER']);
    expect(roleCalls[0][2].message).toContain(text);
  });

  describe('intérimaire (binôme)', () => {
    const hr = {
      id: 'manager-id',
      email: 'rh@kusa.local',
      roles: ['HR_MANAGER'],
      permissions: ['leave.manage'],
      mustChangePassword: false,
    };
    const pending = () => ({
      id: 'request-id',
      status: 'PENDING',
      employeeId: 'employee-id',
      employee: {
        id: 'employee-id',
        userId: 'employee-user-id',
        firstName: 'Ada',
        lastName: 'Lovelace',
      },
      leaveTypeId: 'leave-type-id',
      leaveType: { tracksBalance: false, name: 'Congé annuel' },
      // Du vendredi au mardi : 3 jours ouvrés (le week-end n'est pas à couvrir).
      startDate: new Date('2027-01-08T00:00:00.000Z'),
      endDate: new Date('2027-01-12T00:00:00.000Z'),
    });
    // Collègues de la base de test ; la requête ne garde que les actifs demandés.
    let colleagues: {
      id: string;
      userId: string;
      status: string;
      firstName: string;
      lastName: string;
    }[] = [];
    const colleague = (id: string, firstName: string, status = 'ACTIVE') => ({
      id,
      userId: `${id}-user`,
      status,
      firstName,
      lastName: 'Exemple',
    });
    type Call = [
      unknown,
      string,
      { type: string; message: string; title: string },
    ];
    const calls = () => notificationsMock.notifyUser.mock.calls as Call[];

    beforeEach(() => {
      transactionMock.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
      transactionMock.leaveRequest.findUniqueOrThrow.mockResolvedValue({
        id: 'request-id',
      });
      colleagues = [colleague('bilal', 'Bilal'), colleague('chloe', 'Chloé')];
      // Ada est d'un côté ou de l'autre de chaque binôme.
      transactionMock.interimLink.findMany.mockResolvedValue([
        { employeeAId: 'bilal', employeeBId: 'employee-id' },
        { employeeAId: 'employee-id', employeeBId: 'chloe' },
      ]);
      transactionMock.employee.findMany.mockImplementation(
        ({ where }: { where: { id: { in: string[] }; status: string } }) =>
          Promise.resolve(
            colleagues.filter(
              (item) =>
                where.id.in.includes(item.id) && item.status === where.status,
            ),
          ),
      );
    });

    it('prévient chacun de ses binômes à l’approbation, avec la période et les jours à couvrir', async () => {
      transactionMock.leaveRequest.findUnique.mockResolvedValue(pending());

      await service.decideRequest('request-id', hr, {
        decision: LeaveDecision.APPROVE,
      });

      // Les intérimaires sont retenus sur la demande.
      expect(transactionMock.leaveRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            interimEmployeeIds: ['bilal', 'chloe'],
            status: 'APPROVED',
          }) as unknown,
        }),
      );
      const [toEmployee, toBilal, toChloe] = calls();
      expect(toEmployee[1]).toBe('employee-user-id');
      expect(toEmployee[2].message).toContain(
        'Intérimaires pendant votre absence : Bilal Exemple et Chloé Exemple.',
      );
      expect(toBilal[1]).toBe('bilal-user');
      expect(toBilal[2].type).toBe('LEAVE_INTERIM_ASSIGNED');
      expect(toBilal[2].title).toBe('Remplacement à assurer : Ada Lovelace');
      expect(toBilal[2].message).toBe(
        'Ada Lovelace sera en congé (Congé annuel) du vendredi 8 janvier 2027 au mardi 12 janvier 2027. Vous assurez son remplacement avec Chloé Exemple du vendredi 8 janvier 2027 au mardi 12 janvier 2027 (3 jours ouvrés).',
      );
      expect(toChloe[1]).toBe('chloe-user');
      expect(toChloe[2].message).toContain('avec Bilal Exemple du vendredi');
    });

    it('ne prévient personne d’autre si le congé est refusé ou si les binômes sont désactivés', async () => {
      transactionMock.leaveRequest.findUnique.mockResolvedValue(pending());
      await service.decideRequest('request-id', hr, {
        decision: LeaveDecision.REJECT,
      });
      expect(transactionMock.interimLink.findMany).not.toHaveBeenCalled();
      expect(calls().map((call) => call[1])).toEqual(['employee-user-id']);

      notificationsMock.notifyUser.mockClear();
      colleagues = [
        colleague('bilal', 'Bilal', 'INACTIVE'),
        colleague('chloe', 'Chloé', 'INACTIVE'),
      ];
      transactionMock.leaveRequest.findUnique.mockResolvedValue(pending());
      await service.decideRequest('request-id', hr, {
        decision: LeaveDecision.APPROVE,
      });
      expect(calls().map((call) => call[1])).toEqual(['employee-user-id']);
      expect(calls()[0][2].message).not.toContain('Intérimaire');
    });

    it('prévient les intérimaires retenus quand le congé approuvé est annulé', async () => {
      transactionMock.leaveRequest.findUnique.mockResolvedValue({
        ...pending(),
        status: 'APPROVED',
        interimEmployeeIds: ['bilal'],
        // Ancien format, toujours pris en compte.
        interimEmployeeId: 'chloe',
        approvalSteps: [],
        employee: {
          userId: 'employee-user-id',
          firstName: 'Ada',
          lastName: 'Lovelace',
        },
      });

      await service.cancelRequest('request-id', 'employee-user-id');

      const toInterims = calls().filter((call) =>
        call[2].title.startsWith('Remplacement annulé'),
      );
      expect(toInterims.map((call) => call[1])).toEqual([
        'bilal-user',
        'chloe-user',
      ]);
      expect(toInterims[0][2].message).toContain(
        'vous n’avez plus à assurer ce remplacement',
      );
    });
  });

  it('valide la date limite et le rappel d’un type de congé', async () => {
    const base = {
      code: 'CA',
      name: 'Congé annuel',
      isPaid: true,
      tracksBalance: true,
    };
    await expect(
      service.createType({ ...base, balanceDeadlineDay: 31 }),
    ).rejects.toThrow('Indiquez le jour et le mois de la date limite.');
    await expect(
      service.createType({
        ...base,
        balanceDeadlineDay: 31,
        balanceDeadlineMonth: 4,
      }),
    ).rejects.toThrow("Cette date limite n'existe pas.");
    await expect(
      service.createType({ ...base, reminderDaysBefore: 30 }),
    ).rejects.toThrow('Un rappel automatique nécessite une date limite.');
    await expect(
      service.createType({
        ...base,
        tracksBalance: false,
        balanceDeadlineDay: 31,
        balanceDeadlineMonth: 12,
      }),
    ).rejects.toThrow(
      "Une date limite ne s'applique qu'à un type déduit d'un solde.",
    );
  });
});
