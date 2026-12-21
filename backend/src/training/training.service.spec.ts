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
    courseRequest: { create: jest.fn(), update: jest.fn() },
    courseEnrollment: {
      upsert: jest.fn(),
      createMany: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const prismaMock = {
    $transaction: jest.fn(),
    employee: { findUnique: jest.fn() },
    course: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    courseEnrollment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      count: jest.fn(),
    },
    courseRequest: {
      count: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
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
      course: { courseType: CourseType.YOUTUBE, isArchived: false },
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

  it('refuses approval when the course has no seat left', async () => {
    prismaMock.courseRequest.findUnique.mockResolvedValue({
      id: 'request-id',
      userId: employee.id,
      status: CourseRequestStatus.PENDING,
      course: { id: 'course-id', isArchived: false, seats: 2 },
    });
    prismaMock.courseEnrollment.findUnique.mockResolvedValue(null);
    prismaMock.courseEnrollment.count.mockResolvedValue(2);

    await expect(
      service.decideRequest('request-id', { action: 'APPROVE' }, hr),
    ).rejects.toBeInstanceOf(BadRequestException);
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
