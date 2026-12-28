import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalStepStatus,
  CourseAudienceScope,
  CourseEnrollmentSource,
  CourseEnrollmentStatus,
  CourseRequestStatus,
  CourseType,
  CourseVisibility,
  ExternalTrainingStatus,
  NotificationType,
  Prisma,
  UserStatus,
  WorkflowRequestType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeInScope,
  keepVisible,
  PlacementSource,
  placementSelect,
  scopeFor,
  scopeForAny,
  userScopeWhere,
  visibleUnits,
} from '../auth/data-scope';
import { millimesToTnd, tndToMillimes } from '../common/money';
import { CODE_PREFIXES, nextSequentialCode } from '../common/sequential-code';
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
import {
  CategoryDto,
  CourseAudienceDto,
  CourseDto,
  CourseSessionDto,
  CreateCourseRequestDto,
  DecideCourseRequestDto,
  FollowUpDto,
} from './dto/training.dto';
import {
  courseEventData,
  detailsFor,
  needsCalendar,
  requestEventData,
  requiredMessage,
  whenLabel,
} from './training-calendar';

export const TRAINING_MANAGE = 'training.manage';
/** Voir toutes les formations, inscriptions et demandes (incluse dans training.manage). */
export const TRAINING_READ_ALL = 'training.all.read';
/** Share of the video to watch before the course counts as completed. */
export const COMPLETION_PERCENT = 80;

const ACTIVE_ENROLLMENT = { not: CourseEnrollmentStatus.CANCELLED };

const FOLLOW_UP_LABELS: Record<ExternalTrainingStatus, string> = {
  IN_PROGRESS: 'formation en cours',
  COMPLETED: 'formation terminée',
  ABANDONED: 'formation abandonnée',
};

const personSelect = {
  id: true,
  email: true,
  employee: {
    select: { firstName: true, lastName: true, employeeNumber: true },
  },
} satisfies Prisma.UserSelect;

const courseInclude = {
  category: { select: { id: true, name: true } },
  createdBy: { select: { id: true, email: true } },
  archivedBy: { select: personSelect },
  audiences: {
    select: {
      id: true,
      scope: true,
      companyId: true,
      branchId: true,
      departmentId: true,
      teamId: true,
      userId: true,
      company: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
      user: { select: personSelect },
    },
  },
  sessions: { orderBy: { startAt: 'asc' } },
} satisfies Prisma.CourseInclude;

const requestInclude = {
  course: { select: { id: true, title: true, courseType: true } },
  requester: {
    select: {
      ...personSelect,
      // Place du demandeur : périmètre des valideurs et des lecteurs.
      employee: {
        select: {
          firstName: true,
          lastName: true,
          employeeNumber: true,
          ...placementSelect,
        },
      },
    },
  },
  reviewer: { select: personSelect },
} satisfies Prisma.CourseRequestInclude;

/** Request as the API returns it: amounts in TND instead of millimes. */
function requestView<
  T extends {
    requestedAmountMillimes: number | null;
    paidAmountMillimes: number | null;
  },
>({ requestedAmountMillimes, paidAmountMillimes, ...request }: T) {
  return {
    ...request,
    requestedAmount:
      typeof requestedAmountMillimes === 'number'
        ? millimesToTnd(requestedAmountMillimes)
        : null,
    paidAmount:
      typeof paidAmountMillimes === 'number'
        ? millimesToTnd(paidAmountMillimes)
        : null,
  };
}

type CourseRecord = Prisma.CourseGetPayload<{ include: typeof courseInclude }>;

/** Who the signed-in user is, for course targeting. */
interface Viewer {
  user: AuthenticatedUser;
  manage: boolean;
  /** Place de l'employé, déduite au besoin de son équipe ou de son département. */
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
}

@Injectable()
export class TrainingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly workflows: WorkflowsService,
  ) {}

  // ── Overview ──

  async overview(user: AuthenticatedUser, now = new Date()) {
    const viewer = await this.viewer(user);
    return viewer.manage
      ? this.managerOverview(now)
      : this.personalOverview(viewer, now);
  }

  private async managerOverview(now: Date) {
    const weekAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
    const nextWeek = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    const [courses, enrollments, pending, activeUsers, upcomingSessions] =
      await Promise.all([
        this.prisma.course.findMany({
          where: { isArchived: false },
          select: {
            id: true,
            title: true,
            courseType: true,
            isMandatory: true,
            isPublished: true,
            createdAt: true,
            category: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.courseEnrollment.findMany({
          where: {
            status: ACTIVE_ENROLLMENT,
            course: { is: { isArchived: false } },
          },
          select: { courseId: true, userId: true, status: true },
        }),
        this.prisma.courseRequest.findMany({
          where: { status: CourseRequestStatus.PENDING },
          include: requestInclude,
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.user.count({ where: { status: UserStatus.ACTIVE } }),
        this.prisma.courseSession.findMany({
          where: {
            startAt: { gte: now, lte: nextWeek },
            course: { is: { isArchived: false } },
          },
          include: { course: { select: { id: true, title: true } } },
          orderBy: { startAt: 'asc' },
          take: 5,
        }),
      ]);

    const completed = enrollments.filter(
      (item) => item.status === CourseEnrollmentStatus.COMPLETED,
    ).length;
    const perCourse = new Map<string, number>();
    for (const enrollment of enrollments) {
      perCourse.set(
        enrollment.courseId,
        (perCourse.get(enrollment.courseId) ?? 0) + 1,
      );
    }
    const enrolledUsers = new Set(enrollments.map((item) => item.userId)).size;
    const mandatoryWithoutEnrollment = courses.filter(
      (course) =>
        course.isMandatory && course.isPublished && !perCourse.has(course.id),
    );

    return {
      mode: 'manage' as const,
      stats: {
        totalCourses: courses.length,
        publishedCourses: courses.filter((course) => course.isPublished).length,
        mandatoryCourses: courses.filter((course) => course.isMandatory).length,
        totalEnrollments: enrollments.length,
        completedEnrollments: completed,
        completionRate: this.percent(completed, enrollments.length),
        pendingRequests: pending.length,
        enrollmentRate: this.percent(enrolledUsers, activeUsers),
      },
      pendingRequests: pending.slice(0, 5).map(requestView),
      topCourses: courses
        .filter((course) => perCourse.has(course.id))
        .map((course) => ({
          ...course,
          enrolledCount: perCourse.get(course.id) ?? 0,
        }))
        .sort((a, b) => b.enrolledCount - a.enrolledCount)
        .slice(0, 5),
      recentCourses: courses.slice(0, 5),
      upcomingSessions,
      alerts: {
        pendingRequests: pending.length,
        mandatoryWithoutEnrollment: mandatoryWithoutEnrollment.map(
          (course) => ({
            id: course.id,
            title: course.title,
          }),
        ),
        publishedThisWeek: courses.filter(
          (course) => course.isPublished && course.createdAt >= weekAgo,
        ).length,
      },
    };
  }

  private async personalOverview(viewer: Viewer, now: Date) {
    const userId = viewer.user.id;
    const [catalog, enrollments, pendingRequests] = await Promise.all([
      this.prisma.course.findMany({
        where: this.catalogWhere(viewer),
        select: { id: true, title: true, isMandatory: true },
      }),
      this.prisma.courseEnrollment.findMany({
        where: {
          userId,
          status: ACTIVE_ENROLLMENT,
          course: { is: { isArchived: false } },
        },
        include: {
          course: {
            select: {
              id: true,
              title: true,
              courseType: true,
              sessions: {
                where: { startAt: { gte: now } },
                orderBy: { startAt: 'asc' },
              },
            },
          },
        },
        orderBy: { enrolledAt: 'desc' },
      }),
      this.prisma.courseRequest.count({
        where: { userId, status: CourseRequestStatus.PENDING },
      }),
    ]);
    const enrolledCourseIds = new Set(enrollments.map((item) => item.courseId));
    const inProgress = enrollments.filter(
      (item) => item.status === CourseEnrollmentStatus.ENROLLED,
    );

    return {
      mode: 'personal' as const,
      stats: {
        availableCourses: catalog.length,
        activeEnrollments: inProgress.length,
        completedEnrollments: enrollments.length - inProgress.length,
        pendingRequests,
      },
      inProgress: inProgress.slice(0, 5).map((item) => ({
        id: item.id,
        watchedPercent: item.watchedPercent,
        course: {
          id: item.course.id,
          title: item.course.title,
          courseType: item.course.courseType,
        },
      })),
      mandatoryToFollow: catalog.filter(
        (course) => course.isMandatory && !enrolledCourseIds.has(course.id),
      ),
      upcomingSessions: enrollments
        .flatMap((item) =>
          item.course.sessions.map((session) => ({
            ...session,
            course: { id: item.course.id, title: item.course.title },
          })),
        )
        .sort((a, b) => a.startAt.getTime() - b.startAt.getTime())
        .slice(0, 5),
    };
  }

  // ── Categories ──

  listCategories() {
    return this.prisma.courseCategory.findMany({ orderBy: { name: 'asc' } });
  }

  async createCategory(dto: CategoryDto) {
    try {
      return await this.prisma.courseCategory.create({
        data: {
          name: this.requiredText(dto.name),
          description: this.optionalText(dto.description),
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      throw this.uniqueConflict(error, 'Une catégorie porte déjà ce nom.');
    }
  }

  async updateCategory(id: string, dto: CategoryDto) {
    await this.findOr404(
      this.prisma.courseCategory.findUnique({ where: { id } }),
      'Category',
    );
    try {
      return await this.prisma.courseCategory.update({
        where: { id },
        data: {
          name: this.requiredText(dto.name),
          description: this.optionalText(dto.description),
          isActive: dto.isActive,
        },
      });
    } catch (error) {
      throw this.uniqueConflict(error, 'Une catégorie porte déjà ce nom.');
    }
  }

  /** Supprime une catégorie qu'aucune formation n'utilise (sinon : la désactiver). */
  async deleteCategory(id: string) {
    await this.findOr404(
      this.prisma.courseCategory.findUnique({ where: { id } }),
      'Category',
    );
    const used = await this.prisma.course.count({ where: { categoryId: id } });
    if (used) {
      throw new ConflictException(
        'This category is used by courses; deactivate it instead',
      );
    }
    await this.prisma.courseCategory.delete({ where: { id } });
    return { id };
  }

  // ── Courses ──

  /** Managers: every course (archived or not); others: the catalog they may follow. */
  async listCourses(user: AuthenticatedUser, archived = false) {
    const viewer = await this.viewer(user);
    if (archived && !viewer.manage) {
      throw new ForbiddenException(
        'Only training managers see archived courses',
      );
    }
    const courses = await this.prisma.course.findMany({
      where: viewer.manage
        ? { isArchived: archived }
        : this.catalogWhere(viewer),
      include: courseInclude,
      orderBy: { createdAt: 'desc' },
    });
    return this.presentCourses(courses, user.id);
  }

  async getCourse(id: string, user: AuthenticatedUser) {
    const viewer = await this.viewer(user);
    const where: Prisma.CourseWhereInput = viewer.manage
      ? { id }
      : {
          id,
          OR: [
            this.catalogWhere(viewer),
            {
              enrollments: {
                some: { userId: user.id, status: ACTIVE_ENROLLMENT },
              },
            },
          ],
        };
    const course = await this.prisma.course.findFirst({
      where,
      include: courseInclude,
    });
    if (!course) {
      throw new NotFoundException('Course not found');
    }
    const [presented] = await this.presentCourses([course], user.id);
    return presented;
  }

  async createCourse(dto: CourseDto, user: AuthenticatedUser) {
    const data = await this.courseData(dto, null);
    const course = await this.prisma.course.create({
      data: {
        ...data,
        code: await this.nextCourseCode(),
        createdById: user.id,
        audiences: { create: this.audienceRows(dto) },
        sessions: { create: this.sessionRows(dto.sessions) },
      },
      include: courseInclude,
    });
    await this.syncRequiredCourse(course, null, true);
    return (await this.presentCourses([course], user.id))[0];
  }

  async updateCourse(id: string, dto: CourseDto, user: AuthenticatedUser) {
    const existing = await this.findOr404(
      this.prisma.course.findUnique({
        where: { id },
        select: {
          id: true,
          isArchived: true,
          isPublished: true,
          categoryId: true,
          attendanceRequired: true,
          scheduledDate: true,
          scheduledTime: true,
        },
      }),
      'Course',
    );
    if (existing.isArchived) {
      throw new BadRequestException('Restore the course before editing it');
    }
    const data = await this.courseData(dto, existing);
    if (dto.seats) {
      const enrolled = await this.prisma.courseEnrollment.count({
        where: { courseId: id, status: ACTIVE_ENROLLMENT },
      });
      if (dto.seats < enrolled) {
        throw new BadRequestException(
          `This course already has ${enrolled} enrollments; seats cannot be lower`,
        );
      }
    }
    const course = await this.prisma.$transaction(async (tx) => {
      await tx.courseAudience.deleteMany({ where: { courseId: id } });
      await tx.courseSession.deleteMany({ where: { courseId: id } });
      return tx.course.update({
        where: { id },
        data: {
          ...data,
          audiences: { create: this.audienceRows(dto) },
          sessions: { create: this.sessionRows(dto.sessions) },
        },
        include: courseInclude,
      });
    });
    await this.syncRequiredCourse(course, existing, true);
    return (await this.presentCourses([course], user.id))[0];
  }

  /** Archive avec un motif de la liste (« Autre » exige un commentaire). */
  async archiveCourse(
    id: string,
    reason: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ) {
    const existing = await this.findOr404(
      this.prisma.course.findUnique({ where: { id } }),
      'Course',
    );
    if (existing.isArchived) {
      throw new BadRequestException('The course is already archived');
    }
    const note = this.optionalText(comment);
    if (reason === 'Autre' && !note) {
      throw new BadRequestException('Explain the reason in the comment');
    }
    const course = await this.prisma.course.update({
      where: { id },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        archivedReason: this.requiredText(reason),
        archivedComment: note,
        archivedById: user.id,
      },
      include: courseInclude,
    });
    // Archivée : elle quitte le calendrier.
    await this.syncRequiredCourse(course, null, false);
    return (await this.presentCourses([course], user.id))[0];
  }

  async restoreCourse(
    id: string,
    comment: string | undefined,
    user: AuthenticatedUser,
  ) {
    const existing = await this.findOr404(
      this.prisma.course.findUnique({ where: { id } }),
      'Course',
    );
    if (!existing.isArchived) {
      throw new BadRequestException('The course is not archived');
    }
    const course = await this.prisma.course.update({
      where: { id },
      data: {
        isArchived: false,
        archivedAt: null,
        archivedReason: null,
        archivedComment: null,
        archivedById: null,
        restoredAt: new Date(),
        restoreComment: this.optionalText(comment),
      },
      include: courseInclude,
    });
    // Restaurée : elle revient au calendrier, sans prévenir à nouveau.
    await this.syncRequiredCourse(course, null, false);
    return (await this.presentCourses([course], user.id))[0];
  }

  /** Supprime une formation jamais utilisée ; sinon il faut l'archiver (l'historique est gardé). */
  async deleteCourse(id: string) {
    const existing = await this.findOr404(
      this.prisma.course.findUnique({
        where: { id },
        select: { id: true, calendarEventId: true },
      }),
      'Course',
    );
    const [enrollments, requests] = await Promise.all([
      this.prisma.courseEnrollment.count({ where: { courseId: id } }),
      this.prisma.courseRequest.count({ where: { courseId: id } }),
    ]);
    if (enrollments || requests) {
      throw new ConflictException(
        'This course has enrollments or requests; archive it instead',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.courseAudience.deleteMany({ where: { courseId: id } });
      await tx.courseSession.deleteMany({ where: { courseId: id } });
      await tx.course.delete({ where: { id } });
      if (existing.calendarEventId) {
        await tx.calendarEvent.deleteMany({
          where: { id: existing.calendarEventId },
        });
      }
    });
    return { id };
  }

  /** Choices for the course form and the enroll dialog. */
  /** Comptes de son périmètre (inscriptions), unités et catégories. */
  async options(user?: AuthenticatedUser) {
    const scope = user ? this.readScope(user) : undefined;
    const [users, departments, teams, categories] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          status: UserStatus.ACTIVE,
          ...(scope ? { AND: [scope] } : {}),
        },
        select: personSelect,
        orderBy: { email: 'asc' },
      }),
      this.prisma.department.findMany({
        select: { id: true, name: true, branchId: true, companyId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.team.findMany({
        select: { id: true, name: true, departmentId: true },
        orderBy: { name: 'asc' },
      }),
      this.listCategories(),
    ]);
    const [companies, branches, people] = await Promise.all([
      this.prisma.company.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.branch.findMany({
        select: { id: true, name: true, companyId: true },
        orderBy: { name: 'asc' },
      }),
      this.audiencePeople(users.map((item) => item.id)),
    ]);
    const units = {
      companies,
      branches,
      departments: departments.map((item) => ({
        ...item,
        branchId: item.branchId ?? null,
      })),
      teams,
    };
    if (!user) return { users, ...units, people, categories };
    const visible = await visibleUnits(
      this.prisma,
      scopeForAny(user, [TRAINING_READ_ALL, TRAINING_MANAGE]),
    );
    return {
      users,
      // Une entreprise n'est proposée que si le périmètre la couvre en entier.
      companies: visible.all
        ? units.companies
        : units.companies.filter((item) =>
            visible.covered.companies.has(item.id),
          ),
      branches: keepVisible(units.branches, visible, 'branches'),
      departments: keepVisible(units.departments, visible, 'departments'),
      teams: keepVisible(units.teams, visible, 'teams'),
      people,
      categories,
    };
  }

  // ── Enrollments ──

  async enrollUsers(
    courseId: string,
    userIds: string[],
    manager?: AuthenticatedUser,
  ) {
    const course = await this.enrollableCourse(courseId);
    const unique = [...new Set(userIds)];
    const found = await this.prisma.user.count({
      where: { id: { in: unique }, status: UserStatus.ACTIVE },
    });
    if (found !== unique.length) {
      throw new BadRequestException('Every user must exist and be active');
    }
    // Inscriptions limitées aux comptes de son périmètre (organigramme).
    const allowed = manager
      ? userScopeWhere(scopeFor(manager, TRAINING_MANAGE), manager.id)
      : undefined;
    if (
      allowed &&
      (await this.prisma.user.count({
        where: { AND: [{ id: { in: unique } }, allowed] },
      })) !== unique.length
    ) {
      throw new ForbiddenException(
        'Certains employés sont hors de votre périmètre : vous ne pouvez pas les inscrire.',
      );
    }
    return this.enroll(course, unique, CourseEnrollmentSource.MANUAL);
  }

  /** Enrolls every active user the mandatory course is meant for. */
  async enrollAudience(courseId: string, manager?: AuthenticatedUser) {
    const course = await this.enrollableCourse(courseId);
    if (!course.isMandatory) {
      throw new BadRequestException(
        'Only mandatory courses enroll their whole audience',
      );
    }
    const audiences = await this.prisma.courseAudience.findMany({
      where: { courseId },
    });
    const where = this.audienceUsersWhere(course.visibility, audiences);
    const allowed = manager
      ? userScopeWhere(scopeFor(manager, TRAINING_MANAGE), manager.id)
      : undefined;
    const users = await this.prisma.user.findMany({
      where: allowed ? { AND: [where, allowed] } : where,
      select: { id: true },
    });
    return this.enroll(
      course,
      users.map((item) => item.id),
      CourseEnrollmentSource.MANDATORY,
    );
  }

  /**
   * « S'inscrire » depuis le catalogue : la formation doit être ouverte à l'utilisateur,
   * en inscription libre, dans ses dates et avec une place disponible.
   */
  async selfEnroll(
    courseId: string,
    user: AuthenticatedUser,
    now = new Date(),
  ) {
    const viewer = await this.viewer(user);
    const course = await this.prisma.course.findFirst({
      where: { AND: [{ id: courseId }, this.catalogWhere(viewer)] },
      select: {
        id: true,
        seats: true,
        selfEnrollment: true,
        availableFrom: true,
        availableUntil: true,
      },
    });
    if (!course) {
      throw new NotFoundException('Course not found in your catalog');
    }
    if (course.selfEnrollment !== true) {
      throw new BadRequestException('This course needs an approved request');
    }
    this.assertAvailable(course, now);
    const existing = await this.prisma.courseEnrollment.findUnique({
      where: { courseId_userId: { courseId, userId: user.id } },
    });
    if (existing && existing.status !== CourseEnrollmentStatus.CANCELLED) {
      throw new ConflictException('You are already enrolled in this course');
    }
    await this.assertSeats(courseId, course.seats, 1);
    const enrollment = existing
      ? await this.prisma.courseEnrollment.update({
          where: { id: existing.id },
          data: {
            status: CourseEnrollmentStatus.ENROLLED,
            source: CourseEnrollmentSource.SELF,
            enrolledAt: now,
            completedAt: null,
          },
        })
      : await this.prisma.courseEnrollment.create({
          data: {
            courseId,
            userId: user.id,
            source: CourseEnrollmentSource.SELF,
          },
        });
    // Une demande encore en attente pour cette formation n'a plus d'objet.
    await this.prisma.courseRequest.updateMany({
      where: { courseId, userId: user.id, status: CourseRequestStatus.PENDING },
      data: { status: CourseRequestStatus.CANCELLED },
    });
    return enrollment;
  }

  /**
   * « Mon équipe » (chef d'équipe, manager de département) : les membres encadrés,
   * leurs inscriptions, leur avancement et les formations obligatoires qu'il leur manque.
   */
  async team(user: AuthenticatedUser) {
    const empty = {
      isLead: false,
      teams: [] as string[],
      departments: [] as string[],
      pendingToValidate: 0,
      members: [] as unknown[],
    };
    const me = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!me) {
      return empty;
    }
    const [teams, departments] = await Promise.all([
      this.prisma.team.findMany({
        where: { leadEmployeeId: me.id },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.department.findMany({
        where: { managerEmployeeId: me.id },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    if (!teams.length && !departments.length) {
      return empty;
    }
    const employees = await this.prisma.employee.findMany({
      where: {
        id: { not: me.id },
        OR: [
          { teamId: { in: teams.map((item) => item.id) } },
          { departmentId: { in: departments.map((item) => item.id) } },
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        employeeNumber: true,
        userId: true,
        teamId: true,
        departmentId: true,
        team: { select: { name: true } },
        department: { select: { name: true } },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
    const members = employees.filter(
      (item): item is typeof item & { userId: string } => !!item.userId,
    );
    const userIds = members.map((item) => item.userId);
    const [enrollments, mandatory, pending] = await Promise.all([
      this.prisma.courseEnrollment.findMany({
        where: {
          userId: { in: userIds },
          status: ACTIVE_ENROLLMENT,
          course: { is: { isArchived: false } },
        },
        select: {
          id: true,
          userId: true,
          status: true,
          source: true,
          watchedPercent: true,
          enrolledAt: true,
          completedAt: true,
          course: {
            select: {
              id: true,
              title: true,
              courseType: true,
              youtubeVideoId: true,
              playlistId: true,
              isMandatory: true,
            },
          },
        },
        orderBy: { enrolledAt: 'desc' },
      }),
      this.prisma.course.findMany({
        where: { isArchived: false, isPublished: true, isMandatory: true },
        select: {
          id: true,
          title: true,
          visibility: true,
          audiences: {
            select: {
              scope: true,
              departmentId: true,
              teamId: true,
              userId: true,
            },
          },
        },
      }),
      this.listRequests(user, 'pending'),
    ]);

    return {
      isLead: true,
      teams: teams.map((item) => item.name),
      departments: departments.map((item) => item.name),
      pendingToValidate: pending.filter((item) => item.canDecide).length,
      members: members.map((member) => {
        const own = enrollments.filter((item) => item.userId === member.userId);
        const completed = own.filter(
          (item) => item.status === CourseEnrollmentStatus.COMPLETED,
        ).length;
        const followed = new Set(own.map((item) => item.course.id));
        return {
          id: member.id,
          userId: member.userId,
          firstName: member.firstName,
          lastName: member.lastName,
          employeeNumber: member.employeeNumber,
          team: member.team?.name ?? null,
          department: member.department?.name ?? null,
          stats: {
            total: own.length,
            inProgress: own.length - completed,
            completed,
            completionRate: this.percent(completed, own.length),
          },
          mandatoryMissing: mandatory
            .filter(
              (course) =>
                !followed.has(course.id) &&
                (course.visibility === CourseVisibility.PUBLIC ||
                  course.audiences.some(
                    (audience) =>
                      (audience.scope === CourseAudienceScope.USER &&
                        audience.userId === member.userId) ||
                      (audience.scope === CourseAudienceScope.TEAM &&
                        !!member.teamId &&
                        audience.teamId === member.teamId) ||
                      (audience.scope === CourseAudienceScope.DEPARTMENT &&
                        !!member.departmentId &&
                        audience.departmentId === member.departmentId),
                  )),
            )
            .map((course) => ({ id: course.id, title: course.title })),
          enrollments: own,
        };
      }),
    };
  }

  async listEnrollments(
    user: AuthenticatedUser,
    scope: 'mine' | 'all' = 'mine',
  ) {
    if (scope === 'all' && !this.canViewAll(user)) {
      throw new ForbiddenException(
        'Only training managers see every enrollment',
      );
    }
    const users = this.readScope(user);
    return this.prisma.courseEnrollment.findMany({
      where:
        scope === 'all'
          ? users
            ? { user: { is: users } }
            : {}
          : { userId: user.id },
      include: {
        user: { select: personSelect },
        course: {
          select: {
            id: true,
            title: true,
            courseType: true,
            youtubeVideoId: true,
            playlistId: true,
            isArchived: true,
            location: true,
            meetingLink: true,
            materialUrl: true,
            category: { select: { name: true } },
            sessions: { orderBy: { startAt: 'asc' } },
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });
  }

  async updateEnrollmentStatus(
    id: string,
    status: CourseEnrollmentStatus,
    manager?: AuthenticatedUser,
  ) {
    const enrollment = await this.findOr404(
      this.prisma.courseEnrollment.findUnique({
        where: { id },
        include: { course: { select: { seats: true } } },
      }),
      'Enrollment',
    );
    if (manager) await this.assertManagesUser(manager, enrollment.userId);
    if (
      enrollment.status === CourseEnrollmentStatus.CANCELLED &&
      status !== CourseEnrollmentStatus.CANCELLED
    ) {
      await this.assertSeats(enrollment.courseId, enrollment.course.seats, 1);
    }
    return this.prisma.courseEnrollment.update({
      where: { id },
      data: {
        status,
        completedAt:
          status === CourseEnrollmentStatus.COMPLETED ? new Date() : null,
      },
    });
  }

  /** Saves how much of the video the learner watched; completes the course at 80 %. */
  async updateProgress(
    id: string,
    watchedPercent: number,
    user: AuthenticatedUser,
  ) {
    const enrollment = await this.prisma.courseEnrollment.findFirst({
      where: { id, userId: user.id },
      include: {
        course: {
          select: { youtubeVideoId: true, playlistId: true, isArchived: true },
        },
      },
    });
    if (!enrollment) {
      throw new NotFoundException('Enrollment not found');
    }
    if (
      enrollment.status === CourseEnrollmentStatus.CANCELLED ||
      enrollment.course.isArchived
    ) {
      throw new BadRequestException('This enrollment is no longer active');
    }
    if (!enrollment.course.youtubeVideoId && !enrollment.course.playlistId) {
      throw new BadRequestException(
        'Progress is tracked for video courses only',
      );
    }
    const percent = Math.max(enrollment.watchedPercent, watchedPercent);
    const completes =
      percent >= COMPLETION_PERCENT &&
      enrollment.status !== CourseEnrollmentStatus.COMPLETED;
    if (percent === enrollment.watchedPercent && !completes) {
      return enrollment;
    }
    return this.prisma.courseEnrollment.update({
      where: { id },
      data: {
        watchedPercent: percent,
        ...(completes
          ? {
              status: CourseEnrollmentStatus.COMPLETED,
              completedAt: new Date(),
            }
          : {}),
      },
    });
  }

  // ── Requests ──

  async createRequest(dto: CreateCourseRequestDto, user: AuthenticatedUser) {
    const customTitle = this.optionalText(dto.customCourseTitle);
    if (!!dto.courseId === !!customTitle) {
      throw new BadRequestException(
        'Choose a course from the catalog or describe a new one',
      );
    }
    if (dto.courseId) {
      const viewer = await this.viewer(user);
      const course = await this.prisma.course.findFirst({
        where: { AND: [{ id: dto.courseId }, this.catalogWhere(viewer)] },
        select: {
          id: true,
          seats: true,
          availableFrom: true,
          availableUntil: true,
        },
      });
      if (!course) {
        throw new NotFoundException('Course not found in your catalog');
      }
      this.assertAvailable(course, new Date());
      await this.assertSeats(course.id, course.seats, 1);
      const [enrolled, pending] = await Promise.all([
        this.prisma.courseEnrollment.count({
          where: {
            courseId: course.id,
            userId: user.id,
            status: ACTIVE_ENROLLMENT,
          },
        }),
        this.prisma.courseRequest.count({
          where: {
            courseId: course.id,
            userId: user.id,
            status: CourseRequestStatus.PENDING,
          },
        }),
      ]);
      if (enrolled) {
        throw new ConflictException('You are already enrolled in this course');
      }
      if (pending) {
        throw new ConflictException(
          'You already have a pending request for this course',
        );
      }
    }

    // Circuit de validation (Configuration › Workflows › Formations).
    const approvalSteps = await this.workflows.startFlow(
      WorkflowRequestType.TRAINING,
      null,
      user.id,
    );
    const firstStep = currentStepIndex(approvalSteps);

    return this.prisma.$transaction(async (tx) => {
      const request = await tx.courseRequest.create({
        data: {
          approvalSteps,
          currentStep: firstStep,
          userId: user.id,
          courseId: dto.courseId ?? null,
          justification: this.optionalText(dto.justification),
          isCustomRequest: !dto.courseId,
          customCourseTitle: customTitle,
          customCourseDescription: dto.courseId
            ? null
            : this.optionalText(dto.customCourseDescription),
          provider: dto.courseId ? null : this.optionalText(dto.provider),
          providerUrl: dto.courseId ? null : this.optionalText(dto.providerUrl),
          requestedAmountMillimes:
            dto.courseId || !dto.requestedAmount
              ? null
              : tndToMillimes(dto.requestedAmount, true),
          ...this.preferredSlot(dto),
        },
        include: requestInclude,
      });
      await this.workflows.notifyApprovers(
        tx,
        approvalSteps[firstStep],
        {
          type: NotificationType.TRAINING_REQUEST_SUBMITTED,
          title: 'Nouvelle demande de formation',
          message: `${this.personName(request.requester)} demande la formation « ${
            request.course?.title ?? request.customCourseTitle
          } ».`,
          entityId: request.id,
        },
        request.requester.employee,
      );
      return requestView(request);
    });
  }

  /**
   * mine : mes demandes. pending : les demandes en attente — toutes pour les RH,
   * sinon celles dont l'étape en cours revient à l'utilisateur (chef d'équipe, manager).
   */
  async listRequests(
    user: AuthenticatedUser,
    scope: 'mine' | 'pending' = 'mine',
  ) {
    const requests = await this.prisma.courseRequest.findMany({
      where:
        scope === 'pending'
          ? { status: CourseRequestStatus.PENDING }
          : { userId: user.id },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    const withApproval = requests.map((request) =>
      this.withApproval(requestView(request), user),
    );
    if (scope !== 'pending') return withApproval;
    // RH : les demandes de leur périmètre ; sinon celles dont l'étape leur revient.
    const readable = scopeFor(user, TRAINING_READ_ALL);
    return withApproval.filter(
      (request) =>
        request.canDecide ||
        (this.canViewAll(user) &&
          employeeInScope(readable, request.requester?.employee)),
    );
  }

  private withApproval<
    T extends {
      status: CourseRequestStatus;
      userId: string;
      approvalSteps: ApprovalStepState[];
      requester?: { employee?: Partial<PlacementSource> | null };
    },
  >(request: T, user: AuthenticatedUser) {
    const steps = this.workflows.stepsOf(request);
    const index = currentStepIndex(steps);
    const step =
      request.status === CourseRequestStatus.PENDING ? steps[index] : undefined;
    return {
      ...request,
      approvalSteps: steps,
      currentStepLabel: step ? stepLabel(step) : null,
      canDecide: canActOnStep(
        step,
        user,
        request.userId,
        TRAINING_MANAGE,
        request.requester ? (request.requester.employee ?? null) : undefined,
      ),
      /** Vrai si l'étape en cours est la dernière : l'approuver clôt la demande. */
      isFinalStep: !!step && this.isLastPending(steps, index),
    };
  }

  /**
   * « Hors catalogue » (RH) : toutes les demandes hors catalogue non annulées, leur suivi
   * après approbation et le budget dépensé.
   */
  async externalTrainings(user: AuthenticatedUser) {
    const users = this.readScope(user);
    const rows = await this.prisma.courseRequest.findMany({
      where: {
        isCustomRequest: true,
        status: { not: CourseRequestStatus.CANCELLED },
        ...(users ? { requester: { is: users } } : {}),
      },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    const requests = rows.map((row) =>
      this.withApproval(requestView(row), user),
    );
    const approved = requests.filter(
      (item) => item.status === CourseRequestStatus.APPROVED,
    );
    const followUp = (status: ExternalTrainingStatus) =>
      approved.filter(
        (item) =>
          (item.followUpStatus ?? ExternalTrainingStatus.IN_PROGRESS) ===
          status,
      ).length;
    const paid = approved.filter((item) => item.isPaid);
    return {
      stats: {
        pending: requests.filter(
          (item) => item.status === CourseRequestStatus.PENDING,
        ).length,
        inProgress: followUp(ExternalTrainingStatus.IN_PROGRESS),
        completed: followUp(ExternalTrainingStatus.COMPLETED),
        abandoned: followUp(ExternalTrainingStatus.ABANDONED),
        paidCount: paid.length,
        freeCount: approved.length - paid.length,
        // Somme en millimes pour éviter les erreurs d'arrondi, puis en TND.
        totalSpent: millimesToTnd(
          paid.reduce(
            (sum, item) => sum + Math.round((item.paidAmount ?? 0) * 1000),
            0,
          ),
        ),
      },
      requests,
    };
  }

  /** Le RH suit une formation hors catalogue approuvée : en cours, terminée, abandonnée. */
  async updateFollowUp(id: string, dto: FollowUpDto, user: AuthenticatedUser) {
    const request = await this.findOr404(
      this.prisma.courseRequest.findUnique({ where: { id } }),
      'Request',
    );
    await this.assertManagesUser(user, request.userId);
    if (
      !request.isCustomRequest ||
      request.status !== CourseRequestStatus.APPROVED
    ) {
      throw new BadRequestException(
        'Only approved off-catalogue requests are followed up',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.courseRequest.update({
        where: { id },
        data: {
          followUpStatus: dto.status,
          followUpNote: this.optionalText(dto.note),
          followUpAt: new Date(),
        },
        include: requestInclude,
      });
      if (dto.status !== request.followUpStatus) {
        const title = request.customCourseTitle ?? 'formation';
        await this.notifications.notifyUser(tx, request.userId, {
          type: NotificationType.TRAINING_REQUEST_UPDATED,
          title: 'Suivi de votre formation',
          message: `« ${title} » : ${FOLLOW_UP_LABELS[dto.status]}.`,
          entityId: id,
        });
      }
      return this.withApproval(requestView(updated), user);
    });
  }

  /** Decided requests, newest decision first. */
  async history(user?: AuthenticatedUser) {
    const users = user ? this.readScope(user) : undefined;
    const requests = await this.prisma.courseRequest.findMany({
      where: {
        status: {
          in: [CourseRequestStatus.APPROVED, CourseRequestStatus.REJECTED],
        },
        ...(users ? { requester: { is: users } } : {}),
      },
      include: requestInclude,
      orderBy: [{ reviewedAt: 'desc' }, { createdAt: 'desc' }],
    });
    return requests.map(requestView);
  }

  async cancelRequest(id: string, user: AuthenticatedUser) {
    const request = await this.prisma.courseRequest.findFirst({
      where: { id, userId: user.id },
    });
    if (!request) {
      throw new NotFoundException('Request not found');
    }
    if (request.status !== CourseRequestStatus.PENDING) {
      throw new BadRequestException('Only pending requests can be cancelled');
    }
    return requestView(
      await this.prisma.courseRequest.update({
        where: { id },
        data: { status: CourseRequestStatus.CANCELLED },
        include: requestInclude,
      }),
    );
  }

  /** Approving a catalog request enrolls the requester. */
  async decideRequest(
    id: string,
    dto: DecideCourseRequestDto,
    reviewer: AuthenticatedUser,
  ) {
    const request = await this.findOr404(
      this.prisma.courseRequest.findUnique({
        where: { id },
        include: {
          course: {
            select: { id: true, title: true, isArchived: true, seats: true },
          },
          requester: { select: { employee: { select: placementSelect } } },
        },
      }),
      'Request',
    );
    if (request.status !== CourseRequestStatus.PENDING) {
      throw new BadRequestException('This request has already been handled');
    }
    if (request.userId === reviewer.id) {
      throw new ForbiddenException(
        'Vous ne pouvez pas valider votre propre demande.',
      );
    }
    const approve = dto.action === 'APPROVE';
    const steps = this.workflows.stepsOf(request);
    const stepIndex = currentStepIndex(steps);
    if (
      !canActOnStep(
        steps[stepIndex],
        reviewer,
        request.userId,
        TRAINING_MANAGE,
        request.requester.employee,
      )
    ) {
      throw new ForbiddenException(
        `Cette étape revient à : ${steps[stepIndex] ? stepLabel(steps[stepIndex]) : 'personne'}.`,
      );
    }
    const comment = this.optionalText(dto.comment);
    const result = applyDecision(steps, reviewer.id, approve, comment);
    const title =
      request.course?.title ?? request.customCourseTitle ?? 'formation';
    // Approbation finale hors catalogue : le RH a acheté ou trouvé la formation ;
    // le motif porte les informations d'accès envoyées à l'employé.
    const purchase =
      result.outcome === 'APPROVED' && request.isCustomRequest
        ? this.purchaseOf(dto, comment)
        : null;

    // Accord intermédiaire : l'étape suivante est prévenue, la demande reste en attente.
    if (!result.outcome && result.next) {
      const next = result.next;
      const done = steps[stepIndex];
      return this.prisma.$transaction(async (tx) => {
        const moved = await tx.courseRequest.updateMany({
          where: {
            id,
            status: CourseRequestStatus.PENDING,
            currentStep: request.currentStep,
          },
          data: {
            approvalSteps: result.steps,
            currentStep: currentStepIndex(result.steps),
          },
        });
        if (moved.count !== 1) {
          throw new ConflictException(
            'Cette demande vient d’être traitée ; rechargez la page.',
          );
        }
        await this.workflows.notifyApprovers(
          tx,
          next,
          {
            type: NotificationType.TRAINING_REQUEST_SUBMITTED,
            title: 'Demande de formation à valider',
            message:
              'Une demande de formation validée à l’étape précédente attend votre décision.',
            entityId: id,
          },
          request.requester.employee,
        );
        await this.notifications.notifyUser(tx, request.userId, {
          type: NotificationType.TRAINING_REQUEST_UPDATED,
          title: 'Demande de formation : étape validée',
          message: `Votre demande « ${title} » a été validée (${stepLabel(done)}). Elle attend maintenant : ${stepLabel(next)}.`,
          entityId: id,
        });
        return requestView(
          await tx.courseRequest.findUniqueOrThrow({
            where: { id },
            include: requestInclude,
          }),
        );
      });
    }

    if (approve && request.course) {
      if (request.course.isArchived) {
        throw new BadRequestException('The course is archived');
      }
      const existing = await this.prisma.courseEnrollment.findUnique({
        where: {
          courseId_userId: {
            courseId: request.course.id,
            userId: request.userId,
          },
        },
      });
      if (!existing || existing.status === CourseEnrollmentStatus.CANCELLED) {
        await this.assertSeats(request.course.id, request.course.seats, 1);
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.courseRequest.update({
        where: { id },
        data: {
          status: approve
            ? CourseRequestStatus.APPROVED
            : CourseRequestStatus.REJECTED,
          reviewerId: reviewer.id,
          reviewComment: comment,
          reviewedAt: new Date(),
          approvalSteps: result.steps,
          currentStep: steps.length,
          ...(purchase ?? {}),
        },
        include: requestInclude,
      });
      if (approve && request.course) {
        await tx.courseEnrollment.upsert({
          where: {
            courseId_userId: {
              courseId: request.course.id,
              userId: request.userId,
            },
          },
          create: {
            courseId: request.course.id,
            userId: request.userId,
            source: CourseEnrollmentSource.REQUEST_APPROVED,
          },
          update: {
            status: CourseEnrollmentStatus.ENROLLED,
            source: CourseEnrollmentSource.REQUEST_APPROVED,
            enrolledAt: new Date(),
            completedAt: null,
          },
        });
      }
      // Hors catalogue approuvé avec une date souhaitée : ajouté au calendrier de l'employé.
      const scheduled =
        approve && request.isCustomRequest && request.preferredDate
          ? await this.addRequestToCalendar(tx, request, title, reviewer.id)
          : false;
      await this.notifications.notifyUser(tx, request.userId, {
        type: NotificationType.TRAINING_REQUEST_DECIDED,
        title: approve
          ? 'Demande de formation approuvée'
          : 'Demande de formation refusée',
        message:
          this.decisionMessage(title, approve, !!request.course, comment) +
          (scheduled && request.preferredDate
            ? ` Elle a été ajoutée à votre calendrier ${whenLabel(request.preferredDate, request.preferredTime)}.`
            : ''),
        entityId: request.id,
      });
      return requestView(
        scheduled
          ? await tx.courseRequest.findUniqueOrThrow({
              where: { id },
              include: requestInclude,
            })
          : updated,
      );
    });
  }

  /** Date, heure et lieu souhaités d'une demande hors catalogue (rien pour le catalogue). */
  private preferredSlot(dto: CreateCourseRequestDto) {
    if (dto.courseId) {
      return { preferredDate: null, preferredTime: null, preferredPlace: null };
    }
    if (dto.preferredTime && !dto.preferredDate) {
      throw new BadRequestException(
        'Renseignez la date souhaitée avec son heure.',
      );
    }
    return {
      preferredDate: dto.preferredDate
        ? this.parseDate(dto.preferredDate)
        : null,
      preferredTime: dto.preferredDate ? (dto.preferredTime ?? null) : null,
      preferredPlace: this.optionalText(dto.preferredPlace),
    };
  }

  /** Événement du calendrier de l'employé pour sa formation hors catalogue approuvée. */
  private async addRequestToCalendar(
    tx: Prisma.TransactionClient,
    request: {
      id: string;
      userId: string;
      preferredDate: Date | null;
      preferredTime: string | null;
      preferredPlace: string | null;
      provider: string | null;
    },
    title: string,
    reviewerId: string,
  ): Promise<boolean> {
    const employee = await tx.employee.findUnique({
      where: { userId: request.userId },
      select: { id: true, firstName: true, lastName: true },
    });
    if (!employee || !request.preferredDate) return false;
    const event = await tx.calendarEvent.create({
      data: {
        ...requestEventData({
          title,
          employeeName: `${employee.firstName} ${employee.lastName}`.trim(),
          employeeId: employee.id,
          preferredDate: request.preferredDate,
          preferredTime: request.preferredTime,
          preferredPlace: request.preferredPlace,
          provider: request.provider,
        }),
        createdById: reviewerId,
      },
    });
    await tx.courseRequest.update({
      where: { id: request.id },
      data: { calendarEventId: event.id },
    });
    return true;
  }

  /**
   * Formation à présence obligatoire (publiée, datée) : son événement au calendrier de son
   * public, et le public prévenu à l'activation ou au changement de date. Sinon, l'événement
   * est retiré.
   */
  private async syncRequiredCourse(
    course: CourseRecord,
    previous: {
      attendanceRequired: boolean | null;
      isPublished: boolean;
      isArchived: boolean;
      scheduledDate: Date | null;
      scheduledTime: string | null;
    } | null,
    notify: boolean,
  ): Promise<void> {
    if (!needsCalendar(course) || !course.scheduledDate) {
      if (course.calendarEventId) {
        await this.prisma.calendarEvent.deleteMany({
          where: { id: course.calendarEventId },
        });
        await this.prisma.course.update({
          where: { id: course.id },
          data: { calendarEventId: null },
        });
      }
      return;
    }
    const userIds = course.audiences
      .filter((audience) => audience.scope === CourseAudienceScope.USER)
      .map((audience) => audience.userId)
      .filter((id): id is string => !!id);
    const employees = userIds.length
      ? await this.prisma.employee.findMany({
          where: { userId: { in: userIds } },
          select: { id: true },
        })
      : [];
    const data = courseEventData(
      course,
      employees.map((employee) => employee.id),
    );
    const existing = course.calendarEventId
      ? await this.prisma.calendarEvent.findUnique({
          where: { id: course.calendarEventId },
          select: { id: true },
        })
      : null;
    if (existing) {
      await this.prisma.calendarEvent.update({
        where: { id: existing.id },
        data,
      });
    } else {
      const event = await this.prisma.calendarEvent.create({
        data: { ...data, createdById: course.createdById },
      });
      await this.prisma.course.update({
        where: { id: course.id },
        data: { calendarEventId: event.id },
      });
    }

    const date = course.scheduledDate;
    const changed =
      !previous ||
      !needsCalendar(previous) ||
      previous.scheduledDate?.getTime() !== date.getTime() ||
      (previous.scheduledTime ?? null) !== (course.scheduledTime ?? null);
    if (!notify || !changed) return;
    const users = await this.prisma.user.findMany({
      where: this.audienceUsersWhere(course.visibility, course.audiences),
      select: { id: true },
    });
    if (!users.length) return;
    await this.prisma.notification.createMany({
      data: users.map((user) => ({
        userId: user.id,
        type: NotificationType.TRAINING_REQUIRED,
        title: 'Formation obligatoire',
        message: requiredMessage({
          title: course.title,
          scheduledDate: date,
          scheduledTime: course.scheduledTime,
        }),
        entityId: course.id,
      })),
    });
  }

  /**
   * Personnes du ciblage hiérarchique (entreprise > branche > département > équipe > personne) : les comptes
   * ayant une fiche employé, identifiés par leur compte (un cours vise des comptes).
   */
  private async audiencePeople(userIds: string[]) {
    if (!userIds.length) return [];
    const employees = await this.prisma.employee.findMany({
      where: { userId: { in: userIds } },
      select: {
        userId: true,
        employeeNumber: true,
        firstName: true,
        lastName: true,
        companyId: true,
        branchId: true,
        departmentId: true,
        teamId: true,
        team: { select: { name: true } },
        department: { select: { name: true } },
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });
    return employees
      .filter((employee) => !!employee.userId)
      .map((employee) => ({
        id: employee.userId as string,
        employeeNumber: employee.employeeNumber,
        name: `${employee.firstName} ${employee.lastName}`.trim(),
        group: employee.team?.name ?? employee.department?.name ?? null,
        companyId: employee.companyId ?? null,
        branchId: employee.branchId ?? null,
        departmentId: employee.departmentId ?? null,
        teamId: employee.teamId ?? null,
      }));
  }

  /** Comptes actifs visés par un cours : tout le personnel, ou son public ciblé. */
  private audienceUsersWhere(
    visibility: CourseVisibility,
    audiences: {
      scope: CourseAudienceScope;
      companyId?: string | null;
      branchId?: string | null;
      departmentId: string | null;
      teamId: string | null;
      userId: string | null;
    }[],
  ): Prisma.UserWhereInput {
    return visibility === CourseVisibility.PUBLIC
      ? { status: UserStatus.ACTIVE }
      : { status: UserStatus.ACTIVE, OR: this.audienceUserFilters(audiences) };
  }

  /** Text of the notification the requester receives when the request is closed. */
  private decisionMessage(
    title: string,
    approve: boolean,
    fromCatalog: boolean,
    comment: string | null,
  ): string {
    if (!approve) {
      return `Votre demande pour « ${title} » a été refusée.${comment ? ` Motif : ${comment}` : ''}`;
    }
    const base = fromCatalog
      ? `Votre demande pour « ${title} » a été approuvée : vous êtes inscrit(e), retrouvez-la dans Mes inscriptions.`
      : `Votre demande pour « ${title} » a été approuvée.`;
    return comment ? `${base} Message : ${comment}` : base;
  }

  /** What HR records when approving an off-catalogue request: paid or free, amount, access details. */
  private purchaseOf(dto: DecideCourseRequestDto, comment: string | null) {
    if (!comment) {
      throw new BadRequestException(
        'Add the access details for the employee in the reason',
      );
    }
    if (dto.isPaid === undefined) {
      throw new BadRequestException('Say whether the training is paid or free');
    }
    if (dto.isPaid && !dto.paidAmount) {
      throw new BadRequestException('Enter the amount paid for the training');
    }
    return {
      isPaid: dto.isPaid,
      paidAmountMillimes:
        dto.isPaid && dto.paidAmount ? tndToMillimes(dto.paidAmount) : null,
      followUpStatus: ExternalTrainingStatus.IN_PROGRESS,
      followUpAt: new Date(),
    };
  }

  /** True if no step after `index` still waits for a decision. */
  private isLastPending(steps: ApprovalStepState[], index: number): boolean {
    return steps
      .slice(index + 1)
      .every((step) => step.status !== ApprovalStepStatus.PENDING);
  }

  // ── Helpers ──

  private canViewAll(user: AuthenticatedUser): boolean {
    return user.permissions.includes(TRAINING_READ_ALL);
  }

  /** Refuse une action sur le compte d'un employé hors du périmètre de « training.manage ». */
  private async assertManagesUser(
    manager: AuthenticatedUser,
    userId: string,
  ): Promise<void> {
    const allowed = userScopeWhere(scopeFor(manager, TRAINING_MANAGE));
    if (!allowed) return;
    const count = await this.prisma.user.count({
      where: { AND: [{ id: userId }, allowed] },
    });
    if (count === 0) {
      throw new ForbiddenException(
        'Cet employé est hors de votre périmètre d’accès.',
      );
    }
  }

  /** Comptes couverts par « training.all.read » (organigramme), plus soi-même. */
  private readScope(
    user: AuthenticatedUser,
  ): Prisma.UserWhereInput | undefined {
    return userScopeWhere(scopeFor(user, TRAINING_READ_ALL), user.id);
  }

  private async viewer(user: AuthenticatedUser): Promise<Viewer> {
    const employee = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: {
        companyId: true,
        branchId: true,
        departmentId: true,
        teamId: true,
        branch: { select: { companyId: true } },
        team: {
          select: {
            departmentId: true,
            department: { select: { branchId: true, companyId: true } },
          },
        },
        department: { select: { branchId: true, companyId: true } },
      },
    });
    return {
      user,
      // Vue d'ensemble, catalogue complet et archives : lecture de tout (incluse dans la gestion).
      manage: this.canViewAll(user),
      companyId:
        employee?.companyId ??
        employee?.department?.companyId ??
        employee?.team?.department?.companyId ??
        employee?.branch?.companyId ??
        null,
      branchId:
        employee?.branchId ??
        employee?.department?.branchId ??
        employee?.team?.department?.branchId ??
        null,
      departmentId:
        employee?.departmentId ?? employee?.team?.departmentId ?? null,
      teamId: employee?.teamId ?? null,
    };
  }

  /** Published, not archived, and public or aimed at the user, their team or department. */
  private catalogWhere(viewer: Viewer): Prisma.CourseWhereInput {
    const targets: Prisma.CourseAudienceWhereInput[] = [
      { scope: CourseAudienceScope.USER, userId: viewer.user.id },
    ];
    if (viewer.teamId) {
      targets.push({ scope: CourseAudienceScope.TEAM, teamId: viewer.teamId });
    }
    if (viewer.departmentId) {
      targets.push({
        scope: CourseAudienceScope.DEPARTMENT,
        departmentId: viewer.departmentId,
      });
    }
    if (viewer.branchId) {
      targets.push({
        scope: CourseAudienceScope.BRANCH,
        branchId: viewer.branchId,
      });
    }
    if (viewer.companyId) {
      targets.push({
        scope: CourseAudienceScope.COMPANY,
        companyId: viewer.companyId,
      });
    }
    return {
      isArchived: false,
      isPublished: true,
      OR: [
        { visibility: CourseVisibility.PUBLIC },
        {
          visibility: CourseVisibility.TARGETED,
          audiences: { some: { OR: targets } },
        },
      ],
    };
  }

  private audienceUserFilters(
    audiences: {
      scope: CourseAudienceScope;
      companyId?: string | null;
      branchId?: string | null;
      departmentId: string | null;
      teamId: string | null;
      userId: string | null;
    }[],
  ): Prisma.UserWhereInput[] {
    const filters: Prisma.UserWhereInput[] = [];
    for (const audience of audiences) {
      if (audience.scope === CourseAudienceScope.USER && audience.userId) {
        filters.push({ id: audience.userId });
      } else if (
        audience.scope === CourseAudienceScope.TEAM &&
        audience.teamId
      ) {
        filters.push({ employee: { is: { teamId: audience.teamId } } });
      } else if (
        audience.scope === CourseAudienceScope.DEPARTMENT &&
        audience.departmentId
      ) {
        // Le département, y compris ses équipes (employés rangés seulement par équipe).
        filters.push({
          employee: {
            is: {
              OR: [
                { departmentId: audience.departmentId },
                { team: { is: { departmentId: audience.departmentId } } },
              ],
            },
          },
        });
      } else if (
        audience.scope === CourseAudienceScope.BRANCH &&
        audience.branchId
      ) {
        // La branche, y compris ses départements et leurs équipes.
        const branchId = audience.branchId;
        filters.push({
          employee: {
            is: {
              OR: [
                { branchId },
                { department: { is: { branchId } } },
                { team: { is: { department: { is: { branchId } } } } },
              ],
            },
          },
        });
      } else if (
        audience.scope === CourseAudienceScope.COMPANY &&
        audience.companyId
      ) {
        // L'entreprise, y compris ses branches, départements et équipes.
        const companyId = audience.companyId;
        filters.push({
          employee: {
            is: {
              OR: [
                { companyId },
                { branch: { is: { companyId } } },
                { department: { is: { companyId } } },
                { team: { is: { department: { is: { companyId } } } } },
              ],
            },
          },
        });
      }
    }
    return filters.length ? filters : [{ id: { in: [] } }];
  }

  private async presentCourses(courses: CourseRecord[], userId: string) {
    const ids = courses.map((course) => course.id);
    const [counts, mine, pending] = await Promise.all([
      this.prisma.courseEnrollment.groupBy({
        by: ['courseId'],
        where: { courseId: { in: ids }, status: ACTIVE_ENROLLMENT },
        _count: { _all: true },
      }),
      this.prisma.courseEnrollment.findMany({
        where: { courseId: { in: ids }, userId },
        select: {
          id: true,
          courseId: true,
          status: true,
          watchedPercent: true,
        },
      }),
      this.prisma.courseRequest.findMany({
        where: {
          courseId: { in: ids },
          userId,
          status: CourseRequestStatus.PENDING,
        },
        select: { courseId: true },
      }),
    ]);
    const countOf = new Map(
      counts.map((item) => [item.courseId, item._count._all]),
    );
    const pendingIds = new Set(pending.map((item) => item.courseId));
    return courses.map(({ budgetMillimes, ...course }) => {
      const enrolledCount = countOf.get(course.id) ?? 0;
      return {
        ...course,
        budget: budgetMillimes === null ? null : budgetMillimes / 1000,
        enrolledCount,
        seatsLeft:
          course.seats === null
            ? null
            : Math.max(course.seats - enrolledCount, 0),
        myEnrollment: mine.find((item) => item.courseId === course.id) ?? null,
        hasPendingRequest: pendingIds.has(course.id),
      };
    });
  }

  /** Checks the form and turns it into course columns. */
  /** Code suivant des cours (FOR-0001…). */
  private async nextCourseCode(): Promise<string> {
    const { prefix, width } = CODE_PREFIXES.course;
    const courses = await this.prisma.course.findMany({
      where: { code: { startsWith: `${prefix}-` } },
      select: { code: true },
    });
    return nextSequentialCode(
      prefix,
      courses.map((course) => course.code),
      width,
    );
  }

  private async courseData(
    dto: CourseDto,
    existing: { id: string; categoryId: string | null } | null,
  ): Promise<Omit<Prisma.CourseUncheckedCreateInput, 'createdById'>> {
    if (dto.courseType === CourseType.YOUTUBE && !dto.youtubeVideoId) {
      throw new BadRequestException('A YouTube course needs a video');
    }
    if (dto.courseType === CourseType.PLAYLIST && !dto.playlistId) {
      throw new BadRequestException('A playlist course needs a playlist');
    }
    const scheduledDate = dto.scheduledDate
      ? this.parseDate(dto.scheduledDate)
      : null;
    if (dto.scheduledTime && !scheduledDate) {
      throw new BadRequestException(
        'Renseignez la date de la formation avec son heure.',
      );
    }
    if (dto.attendanceRequired && !scheduledDate) {
      throw new BadRequestException(
        'Une formation obligatoire doit avoir une date, pour l’ajouter au calendrier des employés.',
      );
    }
    const availableFrom = dto.availableFrom
      ? this.parseDate(dto.availableFrom)
      : null;
    const availableUntil = dto.availableUntil
      ? this.parseDate(dto.availableUntil)
      : null;
    if (availableFrom && availableUntil && availableUntil < availableFrom) {
      throw new BadRequestException(
        'The availability end must follow its start',
      );
    }
    if (
      dto.visibility === CourseVisibility.TARGETED &&
      dto.audiences.length === 0
    ) {
      throw new BadRequestException(
        'A targeted course needs at least one audience',
      );
    }
    this.assertSessions(dto.sessions);
    if (dto.visibility === CourseVisibility.TARGETED) {
      await this.assertAudiences(dto.audiences);
    }
    if (dto.categoryId && dto.categoryId !== existing?.categoryId) {
      const category = await this.prisma.courseCategory.findUnique({
        where: { id: dto.categoryId },
      });
      if (!category?.isActive) {
        throw new BadRequestException('Category not found or inactive');
      }
    }
    // Champs gardés selon le type (en ligne : vidéo YouTube du support possible).
    const fields = detailsFor(dto.courseType);
    const video = fields.video && dto.courseType !== CourseType.PLAYLIST;
    const playlist = fields.video && dto.courseType !== CourseType.YOUTUBE;
    const free = dto.isPaid === false;
    return {
      title: this.requiredText(dto.title),
      description: this.optionalText(dto.description),
      courseType: dto.courseType,
      youtubeVideoId: video ? (dto.youtubeVideoId ?? null) : null,
      playlistId: playlist ? (dto.playlistId ?? null) : null,
      isMandatory: dto.isMandatory,
      isPublished: dto.isPublished,
      selfEnrollment: dto.selfEnrollment ?? false,
      visibility: dto.visibility,
      availableFrom,
      availableUntil,
      seats: dto.seats ?? null,
      categoryId: dto.categoryId ?? null,
      provider: fields.provider ? this.optionalText(dto.provider) : null,
      instructorName: this.optionalText(dto.instructorName),
      location: fields.location ? this.optionalText(dto.location) : null,
      meetingLink: fields.meetingLink
        ? this.optionalText(dto.meetingLink)
        : null,
      materialUrl: this.optionalText(dto.materialUrl),
      durationHours: dto.durationHours || null,
      durationMinutes: dto.durationMinutes || null,
      isPaid: dto.isPaid ?? null,
      budgetMillimes:
        free || dto.budget === undefined || dto.budget === null
          ? null
          : tndToMillimes(dto.budget, true),
      scheduledDate,
      scheduledTime: scheduledDate ? (dto.scheduledTime ?? null) : null,
      attendanceRequired: dto.attendanceRequired ?? false,
    };
  }

  private audienceRows(dto: CourseDto) {
    if (dto.visibility !== CourseVisibility.TARGETED) {
      return [];
    }
    return dto.audiences.map((audience) => ({
      scope: audience.scope,
      companyId:
        audience.scope === CourseAudienceScope.COMPANY
          ? audience.companyId
          : null,
      branchId:
        audience.scope === CourseAudienceScope.BRANCH
          ? audience.branchId
          : null,
      departmentId:
        audience.scope === CourseAudienceScope.DEPARTMENT
          ? audience.departmentId
          : null,
      teamId:
        audience.scope === CourseAudienceScope.TEAM ? audience.teamId : null,
      userId:
        audience.scope === CourseAudienceScope.USER ? audience.userId : null,
    }));
  }

  private sessionRows(sessions: CourseSessionDto[]) {
    return sessions.map((session) => ({
      title: this.optionalText(session.title),
      startAt: new Date(session.startAt),
      endAt: new Date(session.endAt),
      location: this.optionalText(session.location),
      isOnline: session.isOnline ?? false,
      meetingLink: this.optionalText(session.meetingLink),
      capacity: session.capacity ?? null,
    }));
  }

  private assertSessions(sessions: CourseSessionDto[]): void {
    for (const session of sessions) {
      if (new Date(session.endAt) <= new Date(session.startAt)) {
        throw new BadRequestException('A session must end after it starts');
      }
    }
  }

  private async assertAudiences(audiences: CourseAudienceDto[]): Promise<void> {
    const ids = {
      company: [] as string[],
      branch: [] as string[],
      department: [] as string[],
      team: [] as string[],
      user: [] as string[],
    };
    const kind = {
      [CourseAudienceScope.COMPANY]: 'company',
      [CourseAudienceScope.BRANCH]: 'branch',
      [CourseAudienceScope.DEPARTMENT]: 'department',
      [CourseAudienceScope.TEAM]: 'team',
      [CourseAudienceScope.USER]: 'user',
    } as const;
    for (const audience of audiences) {
      const id = {
        [CourseAudienceScope.COMPANY]: audience.companyId,
        [CourseAudienceScope.BRANCH]: audience.branchId,
        [CourseAudienceScope.DEPARTMENT]: audience.departmentId,
        [CourseAudienceScope.TEAM]: audience.teamId,
        [CourseAudienceScope.USER]: audience.userId,
      }[audience.scope];
      if (!id) {
        throw new BadRequestException(
          'Each audience needs its company, branch, department, team or user',
        );
      }
      ids[kind[audience.scope]].push(id);
    }
    const [companies, branches, departments, teams, users] = await Promise.all([
      ids.company.length
        ? this.prisma.company.count({ where: { id: { in: ids.company } } })
        : 0,
      ids.branch.length
        ? this.prisma.branch.count({ where: { id: { in: ids.branch } } })
        : 0,
      this.prisma.department.count({ where: { id: { in: ids.department } } }),
      this.prisma.team.count({ where: { id: { in: ids.team } } }),
      this.prisma.user.count({ where: { id: { in: ids.user } } }),
    ]);
    if (
      companies !== new Set(ids.company).size ||
      branches !== new Set(ids.branch).size ||
      departments !== new Set(ids.department).size ||
      teams !== new Set(ids.team).size ||
      users !== new Set(ids.user).size
    ) {
      throw new BadRequestException(
        'An audience refers to an unknown company, branch, department, team or user',
      );
    }
  }

  private async enrollableCourse(courseId: string) {
    const course = await this.findOr404(
      this.prisma.course.findUnique({ where: { id: courseId } }),
      'Course',
    );
    if (course.isArchived) {
      throw new BadRequestException('The course is archived');
    }
    return course;
  }

  /** Enrolls the users not yet enrolled, re-enrolls cancelled ones, within the seats. */
  private async enroll(
    course: { id: string; title: string; seats: number | null },
    userIds: string[],
    source: CourseEnrollmentSource,
  ) {
    const existing = await this.prisma.courseEnrollment.findMany({
      where: { courseId: course.id, userId: { in: userIds } },
      select: { id: true, userId: true, status: true },
    });
    const byUser = new Map(existing.map((item) => [item.userId, item]));
    const fresh = userIds.filter((id) => !byUser.has(id));
    const revived = existing.filter(
      (item) => item.status === CourseEnrollmentStatus.CANCELLED,
    );
    await this.assertSeats(
      course.id,
      course.seats,
      fresh.length + revived.length,
    );

    await this.prisma.$transaction(async (tx) => {
      if (fresh.length) {
        await tx.courseEnrollment.createMany({
          data: fresh.map((userId) => ({
            courseId: course.id,
            userId,
            source,
          })),
        });
      }
      if (revived.length) {
        await tx.courseEnrollment.updateMany({
          where: { id: { in: revived.map((item) => item.id) } },
          data: {
            status: CourseEnrollmentStatus.ENROLLED,
            source,
            enrolledAt: new Date(),
            completedAt: null,
          },
        });
      }
      // Chaque employé inscrit par les RH est prévenu.
      const mandatory = source === CourseEnrollmentSource.MANDATORY;
      const notified = [...fresh, ...revived.map((item) => item.userId)];
      if (notified.length) {
        await tx.notification.createMany({
          data: notified.map((userId) => ({
            userId,
            type: NotificationType.TRAINING_ENROLLED,
            title: mandatory
              ? 'Formation obligatoire'
              : 'Inscription à une formation',
            message: mandatory
              ? `Vous êtes inscrit(e) à la formation obligatoire « ${course.title} ». Retrouvez-la dans Mes inscriptions.`
              : `Les RH vous ont inscrit(e) à « ${course.title} ». Retrouvez-la dans Mes inscriptions.`,
            entityId: course.id,
          })),
        });
      }
    });
    return {
      enrolled: fresh.length + revived.length,
      alreadyEnrolled: userIds.length - fresh.length - revived.length,
    };
  }

  private async assertSeats(
    courseId: string,
    seats: number | null,
    adding: number,
  ) {
    if (seats === null || adding === 0) {
      return;
    }
    const taken = await this.prisma.courseEnrollment.count({
      where: { courseId, status: ACTIVE_ENROLLMENT },
    });
    if (taken + adding > seats) {
      throw new BadRequestException(
        `Not enough seats: ${Math.max(seats - taken, 0)} left for ${adding} enrollment(s)`,
      );
    }
  }

  /** La date du jour doit tomber dans la période de disponibilité (bornes incluses). */
  private assertAvailable(
    course: { availableFrom: Date | null; availableUntil: Date | null },
    now: Date,
  ): void {
    if (course.availableFrom && now < course.availableFrom) {
      throw new BadRequestException('This course is not open yet');
    }
    if (
      course.availableUntil &&
      now.getTime() >= course.availableUntil.getTime() + 24 * 3600 * 1000
    ) {
      throw new BadRequestException('This course is no longer available');
    }
  }

  private personName(person: {
    email: string;
    employee: { firstName: string; lastName: string } | null;
  }): string {
    return person.employee
      ? `${person.employee.firstName} ${person.employee.lastName}`
      : person.email;
  }

  private percent(part: number, total: number): number {
    return total > 0 ? Math.round((part / total) * 100) : 0;
  }

  private async findOr404<T>(
    query: Promise<T | null>,
    label: string,
  ): Promise<T> {
    const found = await query;
    if (!found) {
      throw new NotFoundException(`${label} not found`);
    }
    return found;
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  private requiredText(value: string): string {
    const text = value.trim();
    if (!text) {
      throw new BadRequestException('A value is required');
    }
    return text;
  }

  private optionalText(value?: string | null): string | null {
    const text = value?.trim();
    return text ? text : null;
  }

  private uniqueConflict(error: unknown, message: string): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException(message);
    }
    return error;
  }
}
