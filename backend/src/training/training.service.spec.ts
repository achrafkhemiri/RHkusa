import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  CourseEnrollmentSource,
  CourseEnrollmentStatus,
  CourseRequestStatus,
  CourseType,
  CourseVisibility,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CourseDto } from './dto/training.dto';
import { TrainingService } from './training.service';
import { ApprovalStepState, legacySteps } from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';

/** Circuit par défaut (RH seuls), sans base de données. */
const workflowsMock = {
  stepsOf: (request: { approvalSteps?: ApprovalStepState[] | null }) =>
    request.approvalSteps?.length ? request.approvalSteps : legacySteps(),
  startFlow: () => Promise.resolve(legacySteps()),
  notifyApprovers: jest.fn(),
};

const hr: AuthenticatedUser = {
  id: 'hr-id',
  email: 'rh@kusa.local',
  roles: ['HR_MANAGER'],
  permissions: ['training.read', 'training.manage'],
  mustChangePassword: false,
};

const employee: AuthenticatedUser = {
  id: 'employee-user-id',
  email: 'dev@kusa.local',
  roles: ['EMPLOYEE'],
  permissions: ['training.read'],
  mustChangePassword: false,
};

function courseDto(overrides: Partial<CourseDto> = {}): CourseDto {
  return {
    title: 'Angular avancé',
    courseType: CourseType.INTERNAL,
    isMandatory: false,
    isPublished: true,
    visibility: CourseVisibility.PUBLIC,
    audiences: [],
    sessions: [],
    ...overrides,
  };
}

describe('TrainingService', () => {
  let service: TrainingService;
  const transactionMock = {
    courseRequest: {
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    courseEnrollment: {
      upsert: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
    notification: { createMany: jest.fn() },
    employee: { findUnique: jest.fn() },
    calendarEvent: { create: jest.fn() },
  };
  const prismaMock = {
    $transaction: jest.fn(),
    user: { count: jest.fn(), findMany: jest.fn() },
    notification: { createMany: jest.fn() },
    calendarEvent: {
      create: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
    },
    employee: { findUnique: jest.fn(), findMany: jest.fn() },
    team: { findMany: jest.fn(), count: jest.fn() },
    department: { findMany: jest.fn(), count: jest.fn() },
    branch: { count: jest.fn() },
    company: { count: jest.fn() },
    course: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    courseCategory: { findUnique: jest.fn(), delete: jest.fn() },
    courseEnrollment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    courseRequest: {
      count: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
  };
  const notificationsMock = { notifyRole: jest.fn(), notifyUser: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.$transaction.mockImplementation(
      (callback: (tx: typeof transactionMock) => Promise<unknown>) =>
        callback(transactionMock),
    );
    prismaMock.employee.findUnique.mockResolvedValue({
      departmentId: 'dept-id',
      teamId: 'team-id',
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TrainingService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: WorkflowsService, useValue: workflowsMock },
      ],
    }).compile();
    service = module.get(TrainingService);
  });

  it('shows an employee only published courses aimed at them, their team or department', async () => {
    prismaMock.course.findMany.mockResolvedValue([]);

    await service.listCourses(employee);

    const [query] = prismaMock.course.findMany.mock.calls[0] as [
      { where: { isArchived: boolean; isPublished: boolean; OR: unknown[] } },
    ];
    expect(query.where.isArchived).toBe(false);
    expect(query.where.isPublished).toBe(true);
    expect(query.where.OR).toContainEqual({
      visibility: CourseVisibility.TARGETED,
      audiences: {
        some: {
          OR: [
            { scope: 'USER', userId: employee.id },
            { scope: 'TEAM', teamId: 'team-id' },
            { scope: 'DEPARTMENT', departmentId: 'dept-id' },
          ],
        },
      },
    });
  });

  it('shows a course aimed at the branch of the employee, found through their team', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      branchId: null,
      departmentId: null,
      teamId: 'team-id',
      department: null,
      team: { departmentId: 'dept-id', department: { branchId: 'branch-id' } },
    });
    prismaMock.course.findMany.mockResolvedValue([]);

    await service.listCourses(employee);

    const [query] = prismaMock.course.findMany.mock.calls[0] as [
      { where: { OR: unknown[] } },
    ];
    expect(query.where.OR).toContainEqual({
      visibility: CourseVisibility.TARGETED,
      audiences: {
        some: {
          OR: [
            { scope: 'USER', userId: employee.id },
            { scope: 'TEAM', teamId: 'team-id' },
            { scope: 'DEPARTMENT', departmentId: 'dept-id' },
            { scope: 'BRANCH', branchId: 'branch-id' },
          ],
        },
      },
    });
  });

  it('saves a branch audience and refuses an unknown branch', async () => {
    prismaMock.course.findMany.mockResolvedValue([]);
    prismaMock.course.create.mockResolvedValue({
      id: 'course-id',
      audiences: [],
      budgetMillimes: null,
      seats: null,
    });
    prismaMock.department.count.mockResolvedValue(0);
    prismaMock.team.count.mockResolvedValue(0);
    prismaMock.user.count.mockResolvedValue(1);
    const dto = courseDto({
      courseType: CourseType.ONSITE,
      visibility: CourseVisibility.TARGETED,
      audiences: [
        { scope: 'BRANCH', branchId: 'branch-id' },
        { scope: 'USER', userId: 'user-id' },
      ] as CourseDto['audiences'],
    });

    prismaMock.branch.count.mockResolvedValue(0);
    await expect(service.createCourse(dto, hr)).rejects.toThrow(
      'unknown company, branch, department, team or user',
    );

    prismaMock.branch.count.mockResolvedValue(1);
    await service.createCourse(dto, hr);
    const [{ data }] = prismaMock.course.create.mock.calls[0] as [
      { data: { audiences: { create: unknown[] } } },
    ];
    expect(data.audiences.create).toEqual([
      {
        scope: 'BRANCH',
        companyId: null,
        branchId: 'branch-id',
        departmentId: null,
        teamId: null,
        userId: null,
      },
      {
        scope: 'USER',
        companyId: null,
        branchId: null,
        departmentId: null,
        teamId: null,
        userId: 'user-id',
      },
    ]);
  });

  it('shows a course aimed at the company of the employee, found through their department', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({
      companyId: null,
      branchId: null,
      departmentId: 'dept-id',
      teamId: null,
      branch: null,
      team: null,
      department: { branchId: null, companyId: 'company-id' },
    });
    prismaMock.course.findMany.mockResolvedValue([]);

    await service.listCourses(employee);

    const [query] = prismaMock.course.findMany.mock.calls[0] as [
      { where: { OR: { audiences?: { some: { OR: unknown[] } } }[] } },
    ];
    expect(query.where.OR[1].audiences?.some.OR).toContainEqual({
      scope: 'COMPANY',
      companyId: 'company-id',
    });
  });

  it('saves a company audience and refuses an unknown company', async () => {
    prismaMock.course.findMany.mockResolvedValue([]);
    prismaMock.course.create.mockResolvedValue({
      id: 'course-id',
      audiences: [],
      budgetMillimes: null,
      seats: null,
    });
    const dto = courseDto({
      courseType: CourseType.ONSITE,
      visibility: CourseVisibility.TARGETED,
      audiences: [
        { scope: 'COMPANY', companyId: 'company-id' },
      ] as CourseDto['audiences'],
    });

    prismaMock.department.count.mockResolvedValue(0);
    prismaMock.team.count.mockResolvedValue(0);
    prismaMock.user.count.mockResolvedValue(0);
    prismaMock.company.count.mockResolvedValue(0);
    await expect(service.createCourse(dto, hr)).rejects.toThrow(
      'unknown company',
    );

    prismaMock.company.count.mockResolvedValue(1);
    await service.createCourse(dto, hr);
    const [{ data }] = prismaMock.course.create.mock.calls[0] as [
      { data: { audiences: { create: unknown[] } } },
    ];
    expect(data.audiences.create).toEqual([
      {
        scope: 'COMPANY',
        companyId: 'company-id',
        branchId: null,
        departmentId: null,
        teamId: null,
        userId: null,
      },
    ]);
  });

  it('keeps archived courses for training managers', async () => {
    await expect(service.listCourses(employee, true)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('refuses a YouTube course without a video', async () => {
    await expect(
      service.createCourse(courseDto({ courseType: CourseType.YOUTUBE }), hr),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to track progress on a course without a video', async () => {
    prismaMock.courseEnrollment.findFirst.mockResolvedValue({
      id: 'enrollment-id',
      status: CourseEnrollmentStatus.ENROLLED,
      watchedPercent: 0,
      course: { youtubeVideoId: null, playlistId: null, isArchived: false },
    });
    await expect(
      service.updateProgress('enrollment-id', 50, employee),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('required attendance (« Obligatoire »)', () => {
    const created = {
      id: 'course-id',
      title: 'Sécurité incendie',
      courseType: CourseType.ONSITE,
      visibility: CourseVisibility.PUBLIC,
      audiences: [],
      attendanceRequired: true,
      isPublished: true,
      isArchived: false,
      scheduledDate: new Date('2027-01-12T00:00:00.000Z'),
      scheduledTime: '09:30',
      location: 'Salle A',
      meetingLink: null,
      instructorName: 'Formateur fictif',
      provider: null,
      durationHours: 2,
      durationMinutes: 30,
      calendarEventId: null,
      createdById: hr.id,
      budgetMillimes: null,
      seats: null,
    };

    beforeEach(() => {
      prismaMock.course.findMany.mockResolvedValue([]);
      prismaMock.course.create.mockResolvedValue(created);
      prismaMock.calendarEvent.create.mockResolvedValue({ id: 'event-id' });
      prismaMock.user.findMany.mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]);
    });

    it('refuses a required course without a date', async () => {
      await expect(
        service.createCourse(
          courseDto({
            courseType: CourseType.ONSITE,
            attendanceRequired: true,
          }),
          hr,
        ),
      ).rejects.toThrow('doit avoir une date');
    });

    it('keeps the fields of its type and clears the budget of a free course', async () => {
      await service.createCourse(
        courseDto({
          courseType: CourseType.ONSITE,
          location: 'Salle A',
          meetingLink: 'https://exemple.test/reunion',
          provider: 'Organisme fictif',
          isPaid: false,
          budget: 500,
          scheduledDate: '2027-01-12',
          scheduledTime: '09:30',
          durationHours: 2,
          durationMinutes: 30,
          attendanceRequired: true,
        }),
        hr,
      );
      const [{ data }] = prismaMock.course.create.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(data).toMatchObject({
        courseType: CourseType.ONSITE,
        location: 'Salle A',
        meetingLink: null,
        provider: null,
        isPaid: false,
        budgetMillimes: null,
        scheduledTime: '09:30',
        durationMinutes: 30,
        attendanceRequired: true,
      });
      expect(data.scheduledDate).toEqual(new Date('2027-01-12T00:00:00.000Z'));
    });

    it('adds it to the calendar of its audience and tells them', async () => {
      await service.createCourse(
        courseDto({
          courseType: CourseType.ONSITE,
          scheduledDate: '2027-01-12',
          scheduledTime: '09:30',
          attendanceRequired: true,
        }),
        hr,
      );
      expect(prismaMock.calendarEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          title: 'Formation obligatoire : Sécurité incendie',
          type: 'TRAINING',
          startDate: created.scheduledDate,
          startTime: '09:30',
          audience: 'ALL',
          createdById: hr.id,
          description: expect.stringContaining('Lieu : Salle A') as string,
        }) as unknown,
      });
      expect(prismaMock.course.update).toHaveBeenCalledWith({
        where: { id: 'course-id' },
        data: { calendarEventId: 'event-id' },
      });
      const [{ data: notices }] = prismaMock.notification.createMany.mock
        .calls[0] as [
        { data: { userId: string; type: string; message: string }[] },
      ];
      expect(notices.map((item) => item.userId)).toEqual(['u1', 'u2']);
      expect(notices[0].type).toBe('TRAINING_REQUIRED');
      expect(notices[0].message).toContain('le 12/01/2027 à 09:30');
    });

    it('puts a course aimed at a company on the calendar of all its employees', async () => {
      prismaMock.department.count.mockResolvedValue(0);
      prismaMock.team.count.mockResolvedValue(0);
      prismaMock.user.count.mockResolvedValue(0);
      prismaMock.company.count.mockResolvedValue(1);
      prismaMock.course.create.mockResolvedValue({
        ...created,
        visibility: CourseVisibility.TARGETED,
        audiences: [
          {
            scope: 'COMPANY',
            companyId: 'company-id',
            branchId: null,
            departmentId: null,
            teamId: null,
            userId: null,
          },
        ],
      });
      await service.createCourse(
        courseDto({
          courseType: CourseType.ONSITE,
          visibility: CourseVisibility.TARGETED,
          audiences: [
            { scope: 'COMPANY', companyId: 'company-id' },
          ] as CourseDto['audiences'],
          scheduledDate: '2027-01-12',
          attendanceRequired: true,
        }),
        hr,
      );
      expect(prismaMock.calendarEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          audience: 'GROUPS',
          targetIds: ['company-id'],
        }) as unknown,
      });
      const calls = prismaMock.user.findMany.mock.calls as [
        { where: { OR?: unknown[] } },
      ][];
      expect(calls.some(([args]) => !!args.where.OR)).toBe(true);
      const [audienceQuery] = calls.find(([args]) => !!args.where.OR) ?? [];
      expect(audienceQuery?.where.OR).toEqual([
        {
          employee: {
            is: {
              OR: [
                { companyId: 'company-id' },
                { branch: { is: { companyId: 'company-id' } } },
                { department: { is: { companyId: 'company-id' } } },
                {
                  team: {
                    is: { department: { is: { companyId: 'company-id' } } },
                  },
                },
              ],
            },
          },
        },
      ]);
    });

    it('removes the event once the course is no longer required', async () => {
      prismaMock.course.findUnique.mockResolvedValue({
        ...created,
        calendarEventId: 'event-id',
      });
      prismaMock.$transaction.mockImplementation(() =>
        Promise.resolve({
          ...created,
          attendanceRequired: false,
          calendarEventId: 'event-id',
        }),
      );
      await service.updateCourse(
        'course-id',
        courseDto({ courseType: CourseType.ONSITE }),
        hr,
      );
      expect(prismaMock.calendarEvent.deleteMany).toHaveBeenCalledWith({
        where: { id: 'event-id' },
      });
      expect(prismaMock.notification.createMany).not.toHaveBeenCalled();
    });
  });

  it('refuses a targeted course without an audience', async () => {
    await expect(
      service.createCourse(
        courseDto({ visibility: CourseVisibility.TARGETED }),
        hr,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('completes a video course once 80 % is watched, and never lowers progress', async () => {
    prismaMock.courseEnrollment.findFirst.mockResolvedValue({
      id: 'enrollment-id',
      status: CourseEnrollmentStatus.ENROLLED,
      watchedPercent: 60,
      course: {
        youtubeVideoId: 'dQw4w9WgXcQ',
        playlistId: null,
        isArchived: false,
      },
    });
    prismaMock.courseEnrollment.update.mockImplementation(
      (args: unknown) => args,
    );

    const result = (await service.updateProgress(
      'enrollment-id',
      85,
      employee,
    )) as unknown as {
      data: { watchedPercent: number; status: CourseEnrollmentStatus };
    };

    expect(result.data.watchedPercent).toBe(85);
    expect(result.data.status).toBe(CourseEnrollmentStatus.COMPLETED);

    prismaMock.courseEnrollment.update.mockClear();
    await service.updateProgress('enrollment-id', 30, employee);
    expect(prismaMock.courseEnrollment.update).not.toHaveBeenCalled();
  });

  it('refuses a second pending request for the same course', async () => {
    prismaMock.course.findFirst.mockResolvedValue({ id: 'course-id' });
    prismaMock.courseEnrollment.count.mockResolvedValue(0);
    prismaMock.courseRequest.count.mockResolvedValue(1);

    await expect(
      service.createRequest({ courseId: 'course-id' }, employee),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('enrolls the requester when a catalog request is approved', async () => {
    prismaMock.courseRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      userId: employee.id,
      status: CourseRequestStatus.PENDING,
      course: { id: 'course-id', isArchived: false, seats: null },
      requester: { employee: null },
    });
    prismaMock.courseEnrollment.findUnique.mockResolvedValue(null);
    transactionMock.courseRequest.update.mockResolvedValue({
      course: { title: 'Angular avancé' },
      customCourseTitle: null,
    });

    await service.decideRequest('request-id', { action: 'APPROVE' }, hr);

    expect(transactionMock.courseEnrollment.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          courseId: 'course-id',
          userId: employee.id,
          source: CourseEnrollmentSource.REQUEST_APPROVED,
        },
      }),
    );
    expect(notificationsMock.notifyUser).toHaveBeenCalled();
  });

  describe('off-catalogue request, final approval', () => {
    beforeEach(() => {
      prismaMock.courseRequest.findUnique.mockResolvedValue({
        id: 'request-id',
        userId: employee.id,
        status: CourseRequestStatus.PENDING,
        isCustomRequest: true,
        customCourseTitle: 'AWS Architect',
        course: null,
        requester: { employee: null },
      });
      transactionMock.courseRequest.update.mockResolvedValue({
        course: null,
        customCourseTitle: 'AWS Architect',
        requestedAmountMillimes: 300000,
        paidAmountMillimes: 250000,
      });
    });

    it('asks for the access details, paid or free, and the amount paid', async () => {
      await expect(
        service.decideRequest(
          'request-id',
          { action: 'APPROVE', isPaid: false },
          hr,
        ),
      ).rejects.toThrow('Add the access details');
      await expect(
        service.decideRequest(
          'request-id',
          { action: 'APPROVE', comment: 'Login : x' },
          hr,
        ),
      ).rejects.toThrow('paid or free');
      await expect(
        service.decideRequest(
          'request-id',
          { action: 'APPROVE', comment: 'Login : x', isPaid: true },
          hr,
        ),
      ).rejects.toThrow('amount paid');
      expect(transactionMock.courseRequest.update).not.toHaveBeenCalled();
    });

    it('adds the training to the employee calendar on the preferred date', async () => {
      prismaMock.courseRequest.findUnique.mockResolvedValue({
        id: 'request-id',
        userId: employee.id,
        status: CourseRequestStatus.PENDING,
        isCustomRequest: true,
        customCourseTitle: 'AWS Architect',
        provider: 'Organisme fictif',
        preferredDate: new Date('2027-02-03T00:00:00.000Z'),
        preferredTime: '14:00',
        preferredPlace: 'https://exemple.test/reunion',
        course: null,
        requester: { employee: null },
      });
      transactionMock.employee.findUnique.mockResolvedValue({
        id: 'employee-id',
        firstName: 'Demo',
        lastName: 'Employe',
      });
      transactionMock.calendarEvent.create.mockResolvedValue({
        id: 'event-id',
      });
      transactionMock.courseRequest.findUniqueOrThrow.mockResolvedValue({
        course: null,
        requestedAmountMillimes: null,
        paidAmountMillimes: null,
        calendarEventId: 'event-id',
      });

      const result = await service.decideRequest(
        'request-id',
        { action: 'APPROVE', comment: 'Accès envoyé', isPaid: false },
        hr,
      );

      expect(transactionMock.calendarEvent.create).toHaveBeenCalledWith({
        data: {
          title: 'Formation : AWS Architect',
          type: 'TRAINING',
          startDate: new Date('2027-02-03T00:00:00.000Z'),
          endDate: new Date('2027-02-03T00:00:00.000Z'),
          startTime: '14:00',
          description:
            'Employé : Demo Employe · Lien de réunion : https://exemple.test/reunion · Organisme : Organisme fictif',
          audience: 'GROUPS',
          targetIds: ['employee-id'],
          createdById: hr.id,
        },
      });
      expect(transactionMock.courseRequest.update).toHaveBeenLastCalledWith({
        where: { id: 'request-id' },
        data: { calendarEventId: 'event-id' },
      });
      expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
        transactionMock,
        employee.id,
        expect.objectContaining({
          message: expect.stringContaining(
            'ajoutée à votre calendrier le 03/02/2027 à 14:00',
          ) as string,
        }),
      );
      expect(result).toMatchObject({ calendarEventId: 'event-id' });
    });

    it('records the purchase and sends the access details to the employee', async () => {
      const result = await service.decideRequest(
        'request-id',
        {
          action: 'APPROVE',
          comment: 'Plateforme : udemy, identifiant : a.b',
          isPaid: true,
          paidAmount: 250,
        },
        hr,
      );

      const [update] = transactionMock.courseRequest.update.mock.calls[0] as [
        { data: Record<string, unknown> },
      ];
      expect(update.data).toMatchObject({
        status: CourseRequestStatus.APPROVED,
        isPaid: true,
        paidAmountMillimes: 250000,
        reviewComment: 'Plateforme : udemy, identifiant : a.b',
      });
      expect(transactionMock.courseEnrollment.upsert).not.toHaveBeenCalled();
      expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
        transactionMock,
        employee.id,
        expect.objectContaining({
          type: 'TRAINING_REQUEST_DECIDED',
          message: expect.stringContaining(
            'Plateforme : udemy, identifiant : a.b',
          ) as string,
        }),
      );
      expect(result).toMatchObject({ requestedAmount: 300, paidAmount: 250 });
    });
  });

  describe('off-catalogue follow-up (« Hors catalogue »)', () => {
    it('sums the money spent and counts each follow-up status', async () => {
      const base = {
        isCustomRequest: true,
        userId: employee.id,
        approvalSteps: [],
        requestedAmountMillimes: null,
      };
      prismaMock.courseRequest.findMany.mockResolvedValueOnce([
        {
          ...base,
          id: 'a',
          status: 'APPROVED',
          isPaid: true,
          paidAmountMillimes: 100500,
          followUpStatus: null,
        },
        {
          ...base,
          id: 'b',
          status: 'APPROVED',
          isPaid: true,
          paidAmountMillimes: 200250,
          followUpStatus: 'COMPLETED',
        },
        {
          ...base,
          id: 'c',
          status: 'APPROVED',
          isPaid: false,
          paidAmountMillimes: null,
          followUpStatus: 'ABANDONED',
        },
        {
          ...base,
          id: 'd',
          status: 'PENDING',
          isPaid: null,
          paidAmountMillimes: null,
          followUpStatus: null,
        },
      ]);

      const result = await service.externalTrainings(hr);

      expect(result.stats).toEqual({
        pending: 1,
        inProgress: 1,
        completed: 1,
        abandoned: 1,
        paidCount: 2,
        freeCount: 1,
        totalSpent: 300.75,
      });
      expect(result.requests[0]).toMatchObject({ paidAmount: 100.5 });
    });

    it('only follows up approved off-catalogue requests, and tells the employee', async () => {
      prismaMock.courseRequest.findUnique.mockResolvedValueOnce({
        id: 'r',
        isCustomRequest: false,
        status: CourseRequestStatus.APPROVED,
      });
      await expect(
        service.updateFollowUp('r', { status: 'COMPLETED' }, hr),
      ).rejects.toBeInstanceOf(BadRequestException);

      prismaMock.courseRequest.findUnique.mockResolvedValueOnce({
        id: 'r',
        userId: employee.id,
        isCustomRequest: true,
        customCourseTitle: 'AWS',
        status: CourseRequestStatus.APPROVED,
        followUpStatus: 'IN_PROGRESS',
      });
      transactionMock.courseRequest.update.mockResolvedValueOnce({
        id: 'r',
        userId: employee.id,
        status: CourseRequestStatus.APPROVED,
        approvalSteps: [],
        requestedAmountMillimes: null,
        paidAmountMillimes: null,
      });

      await service.updateFollowUp('r', { status: 'COMPLETED' }, hr);

      const [update] = transactionMock.courseRequest.update.mock.calls[0] as [
        { data: { followUpStatus: string } },
      ];
      expect(update.data.followUpStatus).toBe('COMPLETED');
      expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
        transactionMock,
        employee.id,
        expect.objectContaining({
          message: expect.stringContaining('terminée') as string,
        }),
      );
    });
  });

  it('tells the requester when an intermediate step approves', async () => {
    const lead = { ...employee, id: 'lead-id' };
    prismaMock.courseRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      userId: employee.id,
      status: CourseRequestStatus.PENDING,
      currentStep: 0,
      course: { id: 'course-id', title: 'Angular', isArchived: false },
      requester: { employee: null },
      approvalSteps: [
        { ...legacySteps()[0], role: 'TEAM_LEAD', approverUserId: 'lead-id' },
        legacySteps()[0],
      ],
    });
    transactionMock.courseRequest.updateMany.mockResolvedValue({ count: 1 });
    transactionMock.courseRequest.findUniqueOrThrow.mockResolvedValue({});

    await service.decideRequest('request-id', { action: 'APPROVE' }, lead);

    expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
      transactionMock,
      employee.id,
      expect.objectContaining({ type: 'TRAINING_REQUEST_UPDATED' }),
    );
  });

  it('notifies the employees HR enrolls', async () => {
    prismaMock.course.findUnique.mockResolvedValue({
      id: 'course-id',
      title: 'Sécurité',
      seats: null,
      isArchived: false,
    });
    prismaMock.user.count.mockResolvedValue(2);
    prismaMock.courseEnrollment.findMany.mockResolvedValueOnce([]);

    await service.enrollUsers('course-id', ['u1', 'u2']);

    const [call] = transactionMock.notification.createMany.mock.calls[0] as [
      { data: { userId: string; type: string }[] },
    ];
    expect(call.data.map((item) => item.userId)).toEqual(['u1', 'u2']);
    expect(call.data[0].type).toBe('TRAINING_ENROLLED');
  });

  it('refuses approval when the course has no seat left', async () => {
    prismaMock.courseRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      userId: employee.id,
      status: CourseRequestStatus.PENDING,
      course: { id: 'course-id', isArchived: false, seats: 2 },
      requester: { employee: null },
    });
    prismaMock.courseEnrollment.findUnique.mockResolvedValue(null);
    prismaMock.courseEnrollment.count.mockResolvedValue(2);

    await expect(
      service.decideRequest('request-id', { action: 'APPROVE' }, hr),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('self-enrollment (« S’inscrire »)', () => {
    const open = {
      id: 'course-id',
      seats: null,
      selfEnrollment: true,
      availableFrom: null,
      availableUntil: null,
    };

    it('enrolls the employee directly with the SELF source', async () => {
      prismaMock.course.findFirst.mockResolvedValue(open);
      prismaMock.courseEnrollment.findUnique.mockResolvedValue(null);
      prismaMock.courseEnrollment.create.mockImplementation(
        (args: unknown) => args,
      );

      await service.selfEnroll('course-id', employee);

      expect(prismaMock.courseEnrollment.create).toHaveBeenCalledWith({
        data: {
          courseId: 'course-id',
          userId: employee.id,
          source: CourseEnrollmentSource.SELF,
        },
      });
      expect(prismaMock.courseRequest.updateMany).toHaveBeenCalled();
    });

    it('sends the employee to a request when self-enrollment is off', async () => {
      prismaMock.course.findFirst.mockResolvedValue({
        ...open,
        selfEnrollment: false,
      });

      await expect(
        service.selfEnroll('course-id', employee),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses outside the availability window', async () => {
      prismaMock.course.findFirst.mockResolvedValue({
        ...open,
        availableUntil: new Date('2026-01-10T00:00:00.000Z'),
      });

      await expect(
        service.selfEnroll(
          'course-id',
          employee,
          new Date('2026-01-11T08:00:00.000Z'),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts the last day of the availability window', async () => {
      prismaMock.course.findFirst.mockResolvedValue({
        ...open,
        availableUntil: new Date('2026-01-10T00:00:00.000Z'),
      });
      prismaMock.courseEnrollment.findUnique.mockResolvedValue(null);

      await service.selfEnroll(
        'course-id',
        employee,
        new Date('2026-01-10T17:00:00.000Z'),
      );
      expect(prismaMock.courseEnrollment.create).toHaveBeenCalled();
    });

    it('refuses a second enrollment and a full course', async () => {
      prismaMock.course.findFirst.mockResolvedValue(open);
      prismaMock.courseEnrollment.findUnique.mockResolvedValue({
        id: 'enrollment-id',
        status: CourseEnrollmentStatus.ENROLLED,
      });
      await expect(
        service.selfEnroll('course-id', employee),
      ).rejects.toBeInstanceOf(ConflictException);

      prismaMock.course.findFirst.mockResolvedValue({ ...open, seats: 3 });
      prismaMock.courseEnrollment.findUnique.mockResolvedValue(null);
      prismaMock.courseEnrollment.count.mockResolvedValue(3);
      await expect(
        service.selfEnroll('course-id', employee),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('re-enrolls a cancelled enrollment', async () => {
      prismaMock.course.findFirst.mockResolvedValue(open);
      prismaMock.courseEnrollment.findUnique.mockResolvedValue({
        id: 'enrollment-id',
        status: CourseEnrollmentStatus.CANCELLED,
      });

      await service.selfEnroll('course-id', employee);

      expect(prismaMock.courseEnrollment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'enrollment-id' },
          data: expect.objectContaining({
            status: CourseEnrollmentStatus.ENROLLED,
            source: CourseEnrollmentSource.SELF,
          }) as unknown,
        }),
      );
    });
  });

  it('refuses a request for a full course', async () => {
    prismaMock.course.findFirst.mockResolvedValue({
      id: 'course-id',
      seats: 1,
      availableFrom: null,
      availableUntil: null,
    });
    prismaMock.courseEnrollment.count.mockResolvedValue(1);

    await expect(
      service.createRequest({ courseId: 'course-id' }, employee),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('archives with a reason, and asks for a comment when the reason is « Autre »', async () => {
    prismaMock.course.findUnique.mockResolvedValue({
      id: 'course-id',
      isArchived: false,
    });
    await expect(
      service.archiveCourse('course-id', 'Autre', '  ', hr),
    ).rejects.toBeInstanceOf(BadRequestException);

    prismaMock.course.update.mockResolvedValue({
      id: 'course-id',
      seats: null,
      budgetMillimes: null,
    });
    await service.archiveCourse(
      'course-id',
      'Formation obsolète',
      'Nouvelle version',
      hr,
    );
    expect(prismaMock.course.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isArchived: true,
          archivedReason: 'Formation obsolète',
          archivedComment: 'Nouvelle version',
          archivedById: hr.id,
        }) as unknown,
      }),
    );
  });

  it('only deletes a course nobody enrolled in or asked for', async () => {
    prismaMock.course.findUnique.mockResolvedValue({ id: 'course-id' });
    prismaMock.courseEnrollment.count.mockResolvedValue(2);
    prismaMock.courseRequest.count.mockResolvedValue(0);

    await expect(service.deleteCourse('course-id')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('only deletes an unused category', async () => {
    prismaMock.courseCategory.findUnique.mockResolvedValue({ id: 'cat-id' });
    prismaMock.course.count.mockResolvedValue(1);

    await expect(service.deleteCategory('cat-id')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prismaMock.courseCategory.delete).not.toHaveBeenCalled();
  });

  it('shows an employee without a team to lead that they are not a lead', async () => {
    prismaMock.employee.findUnique.mockResolvedValue({ id: 'emp-id' });
    prismaMock.team.findMany.mockResolvedValue([]);
    prismaMock.department.findMany.mockResolvedValue([]);

    const team = await service.team(employee);

    expect(team.isLead).toBe(false);
    expect(prismaMock.employee.findMany).not.toHaveBeenCalled();
  });

  it('does not let a manager decide on their own request', async () => {
    prismaMock.courseRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      userId: hr.id,
      status: CourseRequestStatus.PENDING,
      course: null,
    });

    await expect(
      service.decideRequest('request-id', { action: 'APPROVE' }, hr),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
