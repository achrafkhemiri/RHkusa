import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmployeeStatus,
  Prisma,
  ProjectRole,
  ProjectStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  ArchiveProjectDto,
  CreateProjectDto,
  ListProjectsQueryDto,
  ProjectMemberDto,
  UpdateProjectDto,
} from './dto/project.dto';

export const PROJECT_MANAGE = 'project.manage';

const projectInclude = {
  branch: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  createdBy: { select: { id: true, email: true } },
  members: {
    select: {
      id: true,
      role: true,
      employee: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeNumber: true,
          userId: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ProjectInclude;

type ProjectRecord = Prisma.ProjectGetPayload<{
  include: typeof projectInclude;
}>;

/** Roles allowed to edit a project they belong to, as in kusa-erp. */
const PROJECT_EDITOR_ROLES: ProjectRole[] = [
  ProjectRole.SCRUM_MASTER,
  ProjectRole.PRODUCT_OWNER,
];

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthenticatedUser, query: ListProjectsQueryDto) {
    const archived = query.archived === true;
    if (archived && !this.canManage(user)) {
      throw new ForbiddenException(
        'Only project managers see archived projects',
      );
    }
    const and: Prisma.ProjectWhereInput[] = [
      { isArchived: archived },
      this.visibleTo(user),
    ];
    const name = query.name?.trim();
    if (name) {
      and.push({ name: { contains: name, mode: 'insensitive' } });
    }
    if (query.status) {
      and.push({ status: query.status });
    }
    if (query.from) {
      and.push({ endDate: { gte: this.parseDate(query.from) } });
    }
    if (query.to) {
      and.push({ startDate: { lte: this.parseDate(query.to) } });
    }
    const projects = await this.prisma.project.findMany({
      where: { AND: and },
      include: projectInclude,
      orderBy: [{ startDate: 'desc' }, { name: 'asc' }],
    });
    return projects.map((project) => this.present(project, user));
  }

  /** Counts for the dashboard cards, over the projects the user can see. */
  async summary(user: AuthenticatedUser, today = new Date()) {
    const projects = await this.prisma.project.findMany({
      where: { AND: [{ isArchived: false }, this.visibleTo(user)] },
      select: { status: true, endDate: true },
    });
    const startOfToday = this.startOfDay(today);
    return {
      total: projects.length,
      active: projects.filter((item) => item.status === ProjectStatus.ACTIVE)
        .length,
      scheduled: projects.filter(
        (item) => item.status === ProjectStatus.SCHEDULED,
      ).length,
      closed: projects.filter((item) => item.status === ProjectStatus.CLOSED)
        .length,
      delayed: projects.filter((item) => this.isDelayed(item, startOfToday))
        .length,
    };
  }

  async findOne(id: string, user: AuthenticatedUser) {
    const project = await this.prisma.project.findFirst({
      where: { AND: [{ id }, this.visibleTo(user)] },
      include: projectInclude,
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return this.present(project, user);
  }

  /** Choices for the project form: active employees and the organization. */
  async options() {
    const [employees, branches, departments, teams] = await Promise.all([
      this.prisma.employee.findMany({
        where: { status: EmployeeStatus.ACTIVE },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeNumber: true,
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      this.prisma.branch.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.department.findMany({
        select: { id: true, name: true, branchId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.team.findMany({
        select: { id: true, name: true, departmentId: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return { employees, branches, departments, teams };
  }

  async create(dto: CreateProjectDto, user: AuthenticatedUser) {
    const startDate = this.parseDate(dto.startDate);
    const endDate = this.parseDate(dto.endDate);
    this.assertDateRange(startDate, endDate);
    const members = dto.members ?? [];
    await this.assertMembers(members);
    await this.assertOrganization(dto.branchId, dto.departmentId, dto.teamId);

    try {
      const project = await this.prisma.project.create({
        data: {
          name: this.requiredText(dto.name),
          description: this.optionalText(dto.description),
          status: dto.status ?? ProjectStatus.SCHEDULED,
          startDate,
          endDate,
          sprintDurationWeeks: dto.sprintDurationWeeks ?? 2,
          branchId: dto.branchId ?? null,
          departmentId: dto.departmentId ?? null,
          teamId: dto.teamId ?? null,
          createdById: user.id,
          members: {
            create: members.map(({ employeeId, role }) => ({
              employeeId,
              role,
            })),
          },
        },
        include: projectInclude,
      });
      return this.present(project, user);
    } catch (error) {
      throw this.translateUniqueName(error);
    }
  }

  async update(id: string, dto: UpdateProjectDto, user: AuthenticatedUser) {
    const existing = await this.prisma.project.findUnique({
      where: { id },
      include: projectInclude,
    });
    if (!existing) {
      throw new NotFoundException('Project not found');
    }
    if (!this.canEdit(existing, user)) {
      throw new ForbiddenException('You cannot edit this project');
    }
    if (existing.isArchived) {
      throw new BadRequestException('Restore the project before editing it');
    }

    const startDate = dto.startDate
      ? this.parseDate(dto.startDate)
      : existing.startDate;
    const endDate = dto.endDate
      ? this.parseDate(dto.endDate)
      : existing.endDate;
    this.assertDateRange(startDate, endDate);
    if (dto.members) {
      await this.assertMembers(dto.members);
    }
    const branchId =
      dto.branchId === undefined ? existing.branchId : dto.branchId;
    const departmentId =
      dto.departmentId === undefined ? existing.departmentId : dto.departmentId;
    const teamId = dto.teamId === undefined ? existing.teamId : dto.teamId;
    await this.assertOrganization(branchId, departmentId, teamId);

    try {
      const project = await this.prisma.$transaction(async (tx) => {
        if (dto.members) {
          await tx.projectMember.deleteMany({ where: { projectId: id } });
          await tx.projectMember.createMany({
            data: dto.members.map(({ employeeId, role }) => ({
              projectId: id,
              employeeId,
              role,
            })),
          });
        }
        return tx.project.update({
          where: { id },
          data: {
            name:
              dto.name === undefined ? undefined : this.requiredText(dto.name),
            description:
              dto.description === undefined
                ? undefined
                : this.optionalText(dto.description),
            status: dto.status,
            startDate,
            endDate,
            sprintDurationWeeks: dto.sprintDurationWeeks,
            branchId,
            departmentId,
            teamId,
          },
          include: projectInclude,
        });
      });
      return this.present(project, user);
    } catch (error) {
      throw this.translateUniqueName(error);
    }
  }

  async archive(id: string, dto: ArchiveProjectDto, user: AuthenticatedUser) {
    await this.findExisting(id);
    const project = await this.prisma.project.update({
      where: { id },
      data: {
        isArchived: true,
        archivedAt: new Date(),
        archivedReason: this.requiredText(dto.reason),
      },
      include: projectInclude,
    });
    return this.present(project, user);
  }

  async restore(id: string, user: AuthenticatedUser) {
    await this.findExisting(id);
    const project = await this.prisma.project.update({
      where: { id },
      data: { isArchived: false, archivedAt: null, archivedReason: null },
      include: projectInclude,
    });
    return this.present(project, user);
  }

  private canManage(user: AuthenticatedUser): boolean {
    return user.permissions.includes(PROJECT_MANAGE);
  }

  /** Managers see every project; others only those they are a member of. */
  private visibleTo(user: AuthenticatedUser): Prisma.ProjectWhereInput {
    if (this.canManage(user)) {
      return {};
    }
    return { members: { some: { employee: { is: { userId: user.id } } } } };
  }

  private canEdit(project: ProjectRecord, user: AuthenticatedUser): boolean {
    return (
      this.canManage(user) ||
      project.members.some(
        (member) =>
          member.employee.userId === user.id &&
          PROJECT_EDITOR_ROLES.includes(member.role),
      )
    );
  }

  private present(project: ProjectRecord, user: AuthenticatedUser) {
    const startOfToday = this.startOfDay(new Date());
    return {
      ...project,
      isDelayed: this.isDelayed(project, startOfToday),
      progress: this.progress(project, startOfToday),
      canEdit: !project.isArchived && this.canEdit(project, user),
    };
  }

  /** Not closed and past its end date. */
  private isDelayed(
    project: { status: ProjectStatus; endDate: Date },
    startOfToday: Date,
  ): boolean {
    return (
      project.status !== ProjectStatus.CLOSED && project.endDate < startOfToday
    );
  }

  /** Share of the planned period already elapsed, 0–100; 100 once closed. */
  private progress(
    project: { status: ProjectStatus; startDate: Date; endDate: Date },
    startOfToday: Date,
  ): number {
    if (project.status === ProjectStatus.CLOSED) {
      return 100;
    }
    const total = project.endDate.getTime() - project.startDate.getTime();
    if (total <= 0) {
      return startOfToday >= project.startDate ? 100 : 0;
    }
    const elapsed = startOfToday.getTime() - project.startDate.getTime();
    return Math.round(Math.min(Math.max(elapsed / total, 0), 1) * 100);
  }

  private async findExisting(id: string) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  private async assertMembers(members: ProjectMemberDto[]): Promise<void> {
    const employeeIds = members.map((member) => member.employeeId);
    if (new Set(employeeIds).size !== employeeIds.length) {
      throw new BadRequestException(
        'An employee can only appear once in a project',
      );
    }
    for (const role of PROJECT_EDITOR_ROLES) {
      if (members.filter((member) => member.role === role).length > 1) {
        throw new BadRequestException(`A project has at most one ${role}`);
      }
    }
    if (employeeIds.length === 0) {
      return;
    }
    const found = await this.prisma.employee.count({
      where: { id: { in: employeeIds }, status: EmployeeStatus.ACTIVE },
    });
    if (found !== employeeIds.length) {
      throw new BadRequestException('Every member must be an active employee');
    }
  }

  /** Branch, department and team must exist and belong to each other. */
  private async assertOrganization(
    branchId?: string | null,
    departmentId?: string | null,
    teamId?: string | null,
  ): Promise<void> {
    if (branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: branchId },
        select: { id: true },
      });
      if (!branch) {
        throw new BadRequestException('Branch not found');
      }
    }
    if (departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: departmentId },
        select: { branchId: true },
      });
      if (!department) {
        throw new BadRequestException('Department not found');
      }
      if (branchId && department.branchId && department.branchId !== branchId) {
        throw new BadRequestException(
          'The department does not belong to this branch',
        );
      }
    }
    if (teamId) {
      const team = await this.prisma.team.findUnique({
        where: { id: teamId },
        select: { departmentId: true },
      });
      if (!team) {
        throw new BadRequestException('Team not found');
      }
      if (!departmentId || team.departmentId !== departmentId) {
        throw new BadRequestException(
          'The team must belong to the chosen department',
        );
      }
    }
  }

  private assertDateRange(startDate: Date, endDate: Date): void {
    if (endDate < startDate) {
      throw new BadRequestException(
        'The end date must be on or after the start date',
      );
    }
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  private startOfDay(date: Date): Date {
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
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

  private translateUniqueName(error: unknown): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      return new ConflictException('A project with this name already exists');
    }
    return error;
  }
}
