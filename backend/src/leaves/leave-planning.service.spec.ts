import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CalendarAudience,
  CalendarEventType,
  LeaveRequestStatus,
  NotificationType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { LeavePlanningService, eventConcerns } from './leave-planning.service';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

const hr: AuthenticatedUser = {
  id: 'hr-user',
  email: 'rh@example.test',
  roles: ['HR_MANAGER'],
  permissions: ['leave.read', 'leave.manage'],
  mustChangePassword: false,
};

const employee: AuthenticatedUser = {
  id: 'other-user',
  email: 'dev@example.test',
  roles: ['EMPLOYEE'],
  permissions: ['leave.read'],
  mustChangePassword: false,
};

describe('LeavePlanningService', () => {
  let service: LeavePlanningService;
  const prismaMock = {
    leaveRequest: { findUnique: jest.fn(), findMany: jest.fn() },
    employee: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    team: { findMany: jest.fn(), count: jest.fn() },
    branch: { findMany: jest.fn(), findUnique: jest.fn(), count: jest.fn() },
    department: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn(),
    },
    notification: { createMany: jest.fn() },
    calendarEvent: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    project: { findMany: jest.fn() },
    publicHoliday: { findMany: jest.fn() },
    workSchedule: { findMany: jest.fn() },
    company: { findMany: jest.fn(), count: jest.fn() },
  };
  const workflowsMock = {
    stepsOf: (request: { approvalSteps?: ApprovalStepState[] | null }) =>
      request.approvalSteps?.length ? request.approvalSteps : legacySteps(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.leaveRequest.findMany.mockResolvedValue([]);
    prismaMock.calendarEvent.findMany.mockResolvedValue([]);
    prismaMock.project.findMany.mockResolvedValue([]);
    prismaMock.publicHoliday.findMany.mockResolvedValue([]);
    prismaMock.workSchedule.findMany.mockResolvedValue([]);
    prismaMock.company.findMany.mockResolvedValue([]);
    prismaMock.company.count.mockResolvedValue(0);
    prismaMock.branch.findUnique.mockResolvedValue(null);
    for (const model of [
      prismaMock.branch,
      prismaMock.department,
      prismaMock.team,
      prismaMock.employee,
    ]) {
      model.findMany.mockResolvedValue([]);
      model.count.mockResolvedValue(0);
    }
    prismaMock.department.findUnique.mockResolvedValue(null);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LeavePlanningService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: WorkflowsService, useValue: workflowsMock },
      ],
    }).compile();
    service = module.get(LeavePlanningService);
  });

  it('flags the days a teammate is already away, and the days nobody is left', () => {
    const days = service.analyseDays(day('2027-01-04'), day('2027-01-06'), 2, [
      {
        status: LeaveRequestStatus.APPROVED,
        startDate: day('2027-01-05'),
        endDate: day('2027-01-06'),
        employee: { id: 'a', firstName: 'Ali', lastName: 'Demo' },
      },
      {
        status: LeaveRequestStatus.APPROVED,
        startDate: day('2027-01-06'),
        endDate: day('2027-01-06'),
        employee: { id: 'b', firstName: 'Bea', lastName: 'Demo' },
      },
      {
        status: LeaveRequestStatus.PENDING,
        startDate: day('2027-01-04'),
        endDate: day('2027-01-04'),
        employee: { id: 'b', firstName: 'Bea', lastName: 'Demo' },
      },
    ]);

    expect(days).toEqual([
      {
        date: '2027-01-04',
        absent: [],
        pending: ['Bea Demo'],
        present: 2,
        critical: false,
      },
      {
        date: '2027-01-05',
        absent: ['Ali Demo'],
        pending: [],
        present: 1,
        critical: false,
      },
      {
        date: '2027-01-06',
        absent: ['Ali Demo', 'Bea Demo'],
        pending: [],
        present: 0,
        critical: true,
      },
    ]);
  });

  it('only lets HR or the approver of the current step open a request calendar', async () => {
    prismaMock.leaveRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      status: LeaveRequestStatus.PENDING,
      startDate: day('2027-01-04'),
      endDate: day('2027-01-06'),
      approvalSteps: [],
      employee: {
        id: 'e1',
        userId: 'requester',
        teamId: null,
        departmentId: null,
      },
      leaveType: { name: 'Congé annuel', isPaid: true },
    });

    await expect(
      service.reviewCalendar('request-id', employee),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns the team conflicts for HR, on the month the leave starts', async () => {
    prismaMock.leaveRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      status: LeaveRequestStatus.PENDING,
      startDate: day('2027-01-04'),
      endDate: day('2027-01-05'),
      requestedDays: 2,
      overBalanceDays: 0,
      reason: 'Repos',
      approvalSteps: [],
      employee: {
        id: 'e1',
        employeeNumber: 'E-1',
        firstName: 'Sara',
        lastName: 'Demo',
        userId: 'requester',
        teamId: 'team-1',
        departmentId: 'dept-1',
        team: { name: 'Équipe web' },
        department: { name: 'Tech' },
      },
      leaveType: { name: 'Congé annuel', isPaid: true },
    });
    prismaMock.employee.findMany.mockResolvedValue([
      { id: 'e2', firstName: 'Ali', lastName: 'Demo' },
    ]);
    prismaMock.leaveRequest.findMany
      .mockResolvedValueOnce([]) // mois
      .mockResolvedValueOnce([
        {
          id: 'l2',
          status: LeaveRequestStatus.APPROVED,
          startDate: day('2027-01-05'),
          endDate: day('2027-01-08'),
          requestedDays: 4,
          employee: {
            id: 'e2',
            firstName: 'Ali',
            lastName: 'Demo',
            team: { name: 'Équipe web' },
          },
          leaveType: { name: 'Congé annuel' },
        },
      ]);

    const result = await service.reviewCalendar('request-id', hr);

    expect(result.year).toBe(2027);
    expect(result.month).toBe(1);
    expect(result.focus.group).toEqual({
      kind: 'TEAM',
      name: 'Équipe web',
      size: 2,
    });
    expect(result.focus.conflicts).toHaveLength(1);
    expect(result.focus.days.map((item) => item.critical)).toEqual([
      false,
      true,
    ]);
    expect(result.focus.request.canDecide).toBe(true);
  });

  it('places yearly holidays in the requested year', async () => {
    prismaMock.publicHoliday.findMany.mockResolvedValue([
      { name: 'Nouvel an', date: day('2020-01-01'), isRecurring: true },
      { name: 'Fête unique', date: day('2026-01-15'), isRecurring: false },
    ]);

    const result = await service.planning(hr, 2027, 1);

    expect(result.holidays).toEqual([
      { name: 'Nouvel an', date: '2027-01-01' },
    ]);
  });

  it('refuses an event that ends before it starts', async () => {
    await expect(
      service.createEvent(
        {
          title: 'Livraison',
          type: CalendarEventType.DELIVERY,
          startDate: '2027-01-10',
          endDate: '2027-01-09',
        },
        hr,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prismaMock.calendarEvent.create).not.toHaveBeenCalled();
  });

  const event = (
    audience: CalendarAudience | null,
    targetIds: string[] = [],
  ) => ({
    id: 'ev',
    title: 'Livraison Alpha',
    type: CalendarEventType.DELIVERY,
    startDate: day('2027-01-14'),
    endDate: day('2027-01-15'),
    description: null,
    audience,
    targetIds,
    createdById: 'hr-user',
    createdAt: day('2027-01-01'),
    updatedAt: day('2027-01-01'),
  });

  it('decides which employees an event concerns', () => {
    const viewer = {
      id: 'e1',
      companyId: 'c1',
      branchId: 'b1',
      departmentId: 'd1',
      teamId: 't1',
    };
    expect(eventConcerns(event(null), viewer)).toBe(true);
    expect(eventConcerns(event(CalendarAudience.TEAM, ['t1']), viewer)).toBe(
      true,
    );
    expect(eventConcerns(event(CalendarAudience.TEAM, ['t2']), viewer)).toBe(
      false,
    );
    expect(eventConcerns(event(CalendarAudience.BRANCH, ['b1']), viewer)).toBe(
      true,
    );
    expect(
      eventConcerns(event(CalendarAudience.DEPARTMENT, ['d2']), viewer),
    ).toBe(false);
    expect(
      eventConcerns(event(CalendarAudience.EMPLOYEES, ['e1']), viewer),
    ).toBe(true);
    expect(eventConcerns(event(CalendarAudience.GROUPS, ['c1']), viewer)).toBe(
      true,
    );
    expect(eventConcerns(event(CalendarAudience.GROUPS, ['c2']), viewer)).toBe(
      false,
    );
  });

  it('shows an event aimed at the company of the employee, found through their branch', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'e1',
      companyId: null,
      teamId: null,
      departmentId: null,
      branchId: 'b1',
    });
    prismaMock.branch.findUnique.mockResolvedValue({ companyId: 'c1' });
    prismaMock.company.findMany.mockResolvedValue([
      { id: 'c1', name: 'Société fictive' },
    ]);
    prismaMock.calendarEvent.findMany.mockResolvedValue([
      { ...event(CalendarAudience.GROUPS, ['c1']), id: 'company' },
      { ...event(CalendarAudience.GROUPS, ['c2']), id: 'other' },
    ]);

    const result = await service.planning(employee, 2027, 1);

    expect(result.events.map((item) => item.id)).toEqual(['company']);
    expect(result.events[0].audienceLabel).toBe('Entreprise : Société fictive');
  });

  it('notifie les employés de toute une entreprise choisie', async () => {
    prismaMock.company.count.mockResolvedValue(1);
    prismaMock.department.findMany.mockResolvedValue([{ id: 'd1' }]);
    prismaMock.team.findMany.mockResolvedValue([{ id: 't1' }]);
    prismaMock.calendarEvent.create.mockImplementation(({ data }) =>
      Promise.resolve({ ...event(null), ...data, id: 'new' }),
    );
    prismaMock.employee.findMany.mockResolvedValue([{ userId: 'u1' }]);

    await service.createEvent(
      {
        title: 'Séminaire',
        type: CalendarEventType.EVENT,
        startDate: '2027-01-14',
        endDate: '2027-01-14',
        audience: CalendarAudience.GROUPS,
        targetIds: ['c1'],
      },
      hr,
    );

    const [departmentArgs] = prismaMock.department.findMany.mock.calls.at(
      -1,
    ) as [{ where: { OR: unknown[] } }];
    expect(departmentArgs.where.OR).toContainEqual({
      companyId: { in: ['c1'] },
    });
    const findArgs = (
      prismaMock.employee.findMany.mock.calls as unknown[][]
    ).at(-1)?.[0] as { where: { OR?: unknown[] } };
    expect(findArgs.where.OR).toContainEqual({ companyId: { in: ['c1'] } });
    expect(findArgs.where.OR).toContainEqual({
      branch: { is: { companyId: { in: ['c1'] } } },
    });
  });

  it('shows an employee only the events meant for them', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'e1',
      teamId: 't1',
      departmentId: 'd1',
      branchId: null,
    });
    prismaMock.calendarEvent.findMany.mockResolvedValue([
      event(CalendarAudience.ALL),
      { ...event(CalendarAudience.TEAM, ['t1']), id: 'mine' },
      { ...event(CalendarAudience.TEAM, ['t2']), id: 'other' },
    ]);
    prismaMock.team.findMany.mockResolvedValue([{ id: 't1', name: 'Web' }]);

    const result = await service.planning(employee, 2027, 1);

    expect(result.events.map((item) => item.id)).toEqual(['ev', 'mine']);
    expect(result.events[1].audienceLabel).toBe('Équipe : Web');
    expect(result.events[0].audienceLabel).toBe('Tout le personnel');
  });

  it('hatches the days off of the employee company and hides them from their leaves', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'e1',
      companyId: 'kusa',
      teamId: null,
      departmentId: null,
      branchId: null,
    });
    prismaMock.company.findMany.mockResolvedValue([
      { id: 'kusa', name: 'Kusa' },
    ]);
    // Kusa : repos le vendredi et le samedi.
    prismaMock.workSchedule.findMany.mockResolvedValue([
      {
        id: 's1',
        companyId: 'kusa',
        isStandard: true,
        startDate: null,
        endDate: null,
        workingDays: ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY'],
        priority: 0,
      },
    ]);
    prismaMock.leaveRequest.findMany.mockResolvedValue([
      {
        id: 'l1',
        status: LeaveRequestStatus.APPROVED,
        startDate: new Date('2027-01-06T00:00:00.000Z'),
        endDate: new Date('2027-01-10T00:00:00.000Z'),
        requestedDays: 3,
        employee: {
          id: 'e1',
          employeeNumber: 'EMP-1',
          firstName: 'Demo',
          lastName: 'Employe',
          companyId: 'kusa',
          team: null,
        },
        leaveType: { name: 'Congé annuel' },
      },
    ]);

    const result = await service.planning(employee, 2027, 1);

    expect(result.daysOff.slice(0, 2)).toEqual([
      { date: '2027-01-01', partial: false, label: 'Jour de repos' },
      { date: '2027-01-02', partial: false, label: 'Jour de repos' },
    ]);
    expect(result.daysOff).toHaveLength(10);
    // Mercredi 6 → dimanche 10 : le vendredi 8 et le samedi 9 ne sont pas décomptés.
    expect(result.leaves[0].offDays).toEqual(['2027-01-08', '2027-01-09']);
  });

  it('locates the month of an event only when the user can see it', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'e1',
      teamId: 't1',
      departmentId: 'd1',
      branchId: null,
    });
    prismaMock.calendarEvent.findMany.mockResolvedValue([
      { ...event(CalendarAudience.TEAM, ['t1']), id: 'mine' },
      { ...event(CalendarAudience.TEAM, ['t2']), id: 'other' },
    ]);
    prismaMock.calendarEvent.findUnique.mockImplementation(
      ({ where }: { where: { id: string } }) =>
        Promise.resolve(
          where.id === 'missing'
            ? null
            : { id: where.id, startDate: new Date('2027-01-14T00:00:00.000Z') },
        ),
    );

    await expect(service.locateEvent('mine', employee)).resolves.toEqual({
      id: 'mine',
      year: 2027,
      month: 1,
    });
    await expect(service.locateEvent('other', employee)).rejects.toThrow(
      'Event not found',
    );
    await expect(service.locateEvent('missing', employee)).rejects.toThrow(
      'Event not found',
    );
  });

  it('requires recipients for a targeted event and notifies them on creation', async () => {
    const dto = {
      title: 'Réunion équipe',
      type: CalendarEventType.MEETING,
      startDate: '2027-01-14',
      endDate: '2027-01-14',
      audience: CalendarAudience.TEAM,
    };
    await expect(service.createEvent(dto, hr)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    prismaMock.team.count.mockResolvedValue(1);
    prismaMock.team.findMany.mockResolvedValue([{ id: 't1', name: 'Web' }]);
    prismaMock.calendarEvent.create.mockImplementation(({ data }) =>
      Promise.resolve({ ...event(null), ...data, id: 'new' }),
    );
    prismaMock.employee.findMany.mockResolvedValue([
      { userId: 'u1' },
      { userId: 'u2' },
      { userId: 'hr-user' },
    ]);

    const created = await service.createEvent(
      { ...dto, targetIds: ['t1'] },
      hr,
    );

    const createArgs = (
      prismaMock.calendarEvent.create.mock.calls as unknown[][]
    )[0][0] as {
      data: { audience: CalendarAudience; targetIds: string[] };
    };
    expect(createArgs.data).toMatchObject({
      audience: CalendarAudience.TEAM,
      targetIds: ['t1'],
    });
    const findArgs = (
      prismaMock.employee.findMany.mock.calls as unknown[][]
    ).at(-1)?.[0] as { where: { OR?: unknown[] } };
    expect(findArgs.where.OR).toContainEqual({ teamId: { in: ['t1'] } });
    expect(created.notified).toBe(2);
    expect(created.audienceLabel).toBe('Équipe : Web');
    expect(prismaMock.notification.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          userId: 'u1',
          type: NotificationType.CALENDAR_EVENT,
          entityId: 'new',
        }),
        expect.objectContaining({ userId: 'u2' }),
      ],
    });
  });

  it('does not notify when the option is unticked', async () => {
    prismaMock.calendarEvent.create.mockImplementation(({ data }) =>
      Promise.resolve({ ...event(null), ...data, id: 'new' }),
    );
    const created = await service.createEvent(
      {
        title: 'Inventaire',
        type: CalendarEventType.CLOSURE,
        startDate: '2027-01-14',
        endDate: '2027-01-14',
        notify: false,
      },
      hr,
    );
    expect(created.notified).toBe(0);
    expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
  });

  it('ne répète pas « Équipe » quand le nom le contient déjà', async () => {
    prismaMock.calendarEvent.findMany.mockResolvedValue([
      event(CalendarAudience.TEAM, ['t1', 't2']),
    ]);
    prismaMock.team.findMany.mockResolvedValue([
      { id: 't1', name: 'Équipe web' },
      { id: 't2', name: 'Équipe mobile' },
    ]);
    const result = await service.planning(hr, 2027, 1);
    expect(result.events[0].audienceLabel).toBe('Équipe web, Équipe mobile');
  });

  it('sélection hiérarchique : un employé est concerné par sa branche via son département', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      id: 'e1',
      teamId: 't1',
      departmentId: null,
      branchId: null,
      team: { departmentId: 'd1' },
    });
    prismaMock.department.findUnique.mockResolvedValue({ branchId: 'b1' });
    prismaMock.calendarEvent.findMany.mockResolvedValue([
      { ...event(CalendarAudience.GROUPS, ['b1']), id: 'branch' },
      { ...event(CalendarAudience.GROUPS, ['d2', 'x9']), id: 'other' },
    ]);
    prismaMock.branch.findMany.mockResolvedValue([{ id: 'b1', name: 'Siège' }]);

    const result = await service.planning(employee, 2027, 1);

    expect(result.events.map((item) => item.id)).toEqual(['branch']);
    expect(result.events[0].audienceLabel).toBe('Branche : Siège');
  });

  it('libellé d’une sélection mêlant branche, département, équipe et personnes', async () => {
    prismaMock.calendarEvent.findMany.mockResolvedValue([
      event(CalendarAudience.GROUPS, ['b1', 'd1', 't1', 'e1']),
    ]);
    prismaMock.branch.findMany.mockResolvedValue([{ id: 'b1', name: 'Siège' }]);
    prismaMock.department.findMany.mockResolvedValue([
      { id: 'd1', name: 'Ventes' },
    ]);
    prismaMock.team.findMany.mockResolvedValue([
      { id: 't1', name: 'Équipe web' },
    ]);
    prismaMock.employee.findMany.mockResolvedValue([
      { id: 'e1', firstName: 'Sara', lastName: 'Demo' },
    ]);
    const result = await service.planning(hr, 2027, 1);
    expect(result.events[0].audienceLabel).toBe(
      'Branche : Siège · Département : Ventes · Équipe web · Personnes : Sara Demo',
    );
  });

  it('notifie aussi les employés des départements et équipes d’une branche choisie', async () => {
    prismaMock.branch.count.mockResolvedValue(1);
    prismaMock.department.findMany.mockResolvedValue([{ id: 'd1' }]);
    prismaMock.team.findMany.mockResolvedValue([{ id: 't1' }]);
    prismaMock.calendarEvent.create.mockImplementation(({ data }) =>
      Promise.resolve({ ...event(null), ...data, id: 'new' }),
    );
    prismaMock.employee.findMany.mockResolvedValue([{ userId: 'u1' }]);

    const created = await service.createEvent(
      {
        title: 'Séminaire',
        type: CalendarEventType.EVENT,
        startDate: '2027-01-14',
        endDate: '2027-01-14',
        audience: CalendarAudience.GROUPS,
        targetIds: ['b1'],
      },
      hr,
    );

    const findArgs = (
      prismaMock.employee.findMany.mock.calls as unknown[][]
    ).at(-1)?.[0] as { where: { OR?: unknown[] } };
    expect(findArgs.where.OR).toEqual([
      { id: { in: ['b1'] } },
      { companyId: { in: ['b1'] } },
      { branchId: { in: ['b1'] } },
      { branch: { is: { companyId: { in: ['b1'] } } } },
      { departmentId: { in: ['d1'] } },
      { teamId: { in: ['t1'] } },
    ]);
    expect(created.notified).toBe(1);
  });
});
