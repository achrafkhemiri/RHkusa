import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  NotificationType,
  Prisma,
  ProjectRole,
  ProjectTaskStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { memberRoleLabel } from './projects.service';
import { canAssignTasks, memberKey } from './task-assigners';
import {
  CreateProjectTaskDto,
  UpdateProjectTaskDto,
  UpdateProjectTaskStatusDto,
} from './dto/project-task.dto';
import { PROJECT_MANAGE, PROJECT_READ_ALL } from './projects.service';
import { placementInScope, scopeFor, unitPlacement } from '../auth/data-scope';

const taskInclude = {
  assignee: {
    select: { id: true, firstName: true, lastName: true, employeeNumber: true },
  },
  project: {
    select: {
      id: true,
      name: true,
      status: true,
      company: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.ProjectTaskInclude;

const projectAccess = {
  id: true,
  name: true,
  isArchived: true,
  taskAssignerRoles: true,
  // Unités du projet : périmètre des lecteurs et gestionnaires (organigramme).
  companyId: true,
  branchId: true,
  departmentId: true,
  teamId: true,
  department: { select: { branchId: true } },
  team: { select: { departmentId: true } },
  company: { select: { name: true } },
  members: {
    select: {
      role: true,
      frameKey: true,
      frameLabel: true,
      qualification: { select: { label: true } },
      employee: {
        select: { id: true, userId: true, firstName: true, lastName: true },
      },
    },
  },
} satisfies Prisma.ProjectSelect;

type ProjectAccess = Prisma.ProjectGetPayload<{ select: typeof projectAccess }>;

/**
 * Tâches des projets : les cadres choisis dans « Qui assigne les tâches » (ou un gestionnaire
 * de projets) les créent et les assignent aux membres ; l'employé suit les siennes et en change le statut.
 */
@Injectable()
export class ProjectTasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Tâches d'un projet, pour ses membres et les gestionnaires. */
  async list(projectId: string, user: AuthenticatedUser) {
    const project = await this.project(projectId);
    if (
      !placementInScope(
        scopeFor(user, PROJECT_READ_ALL),
        unitPlacement(project),
      ) &&
      !this.isMember(project, user)
    ) {
      throw new NotFoundException('Projet introuvable.');
    }
    const tasks = await this.prisma.projectTask.findMany({
      where: { projectId },
      include: taskInclude,
      orderBy: { createdAt: 'desc' },
    });
    const canEdit = this.canEdit(project, user);
    const myEmployeeId = this.myEmployeeId(project, user);
    return {
      project: { id: project.id, name: project.name },
      canEdit,
      members: this.groupMembers(project),
      tasks: tasks.map((task) => this.present(task, canEdit, myEmployeeId)),
    };
  }

  async create(
    projectId: string,
    dto: CreateProjectTaskDto,
    user: AuthenticatedUser,
  ) {
    const project = await this.editableProject(projectId, user);
    const assigneeId = this.assertAssignee(project, dto.assigneeEmployeeId);
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.projectTask.create({
        data: {
          projectId,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          priority: dto.priority,
          dueDate: dto.dueDate ? this.parseDate(dto.dueDate) : null,
          assigneeEmployeeId: assigneeId,
          createdById: user.id,
        },
        include: taskInclude,
      });
      await this.notifyAssignee(tx, project, task, assigneeId, user);
      return this.present(task, true, null);
    });
  }

  async update(
    taskId: string,
    dto: UpdateProjectTaskDto,
    user: AuthenticatedUser,
  ) {
    const existing = await this.task(taskId);
    const project = await this.editableProject(existing.projectId, user);
    const assigneeId =
      dto.assigneeEmployeeId === undefined
        ? existing.assigneeEmployeeId
        : this.assertAssignee(project, dto.assigneeEmployeeId);
    return this.prisma.$transaction(async (tx) => {
      const task = await tx.projectTask.update({
        where: { id: taskId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.dueDate !== undefined
            ? { dueDate: dto.dueDate ? this.parseDate(dto.dueDate) : null }
            : {}),
          ...(dto.status !== undefined ? this.statusData(dto.status) : {}),
          assigneeEmployeeId: assigneeId,
        },
        include: taskInclude,
      });
      if (assigneeId && assigneeId !== existing.assigneeEmployeeId) {
        await this.notifyAssignee(tx, project, task, assigneeId, user);
      }
      return this.present(task, true, null);
    });
  }

  /** Statut : l'employé assigné, ou un responsable du projet. */
  async updateStatus(
    taskId: string,
    dto: UpdateProjectTaskStatusDto,
    user: AuthenticatedUser,
  ) {
    const existing = await this.task(taskId);
    const project = await this.project(existing.projectId);
    const isAssignee = project.members.some(
      (member) =>
        member.employee.id === existing.assigneeEmployeeId &&
        member.employee.userId === user.id,
    );
    const canEdit = this.canEdit(project, user);
    if (!isAssignee && !canEdit) {
      throw new ForbiddenException(
        'Seul l’employé assigné ou un responsable du projet peut changer ce statut.',
      );
    }
    if (project.isArchived) {
      throw new BadRequestException('Ce projet est archivé.');
    }
    const task = await this.prisma.projectTask.update({
      where: { id: taskId },
      data: this.statusData(dto.status),
      include: taskInclude,
    });
    return this.present(task, canEdit, this.myEmployeeId(project, user));
  }

  async remove(taskId: string, user: AuthenticatedUser) {
    const existing = await this.task(taskId);
    await this.editableProject(existing.projectId, user);
    await this.prisma.projectTask.delete({ where: { id: taskId } });
    return { id: taskId };
  }

  /**
   * « Mes projets et tâches » : les projets dont l'employé est membre (avec son rôle
   * et l'avancement des tâches) et les tâches qui lui sont assignées.
   */
  async myWork(user: AuthenticatedUser) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: { id: true },
    });
    if (!employee) {
      return { hasEmployee: false, projects: [], tasks: [] };
    }
    const [memberships, tasks] = await Promise.all([
      this.prisma.projectMember.findMany({
        where: { employeeId: employee.id, project: { isArchived: false } },
        select: {
          role: true,
          frameKey: true,
          frameLabel: true,
          qualification: { select: { label: true } },
          project: {
            select: {
              id: true,
              name: true,
              description: true,
              status: true,
              startDate: true,
              endDate: true,
              company: { select: { id: true, name: true } },
              taskAssignerRoles: true,
              tasks: { select: { status: true, assigneeEmployeeId: true } },
            },
          },
        },
      }),
      this.prisma.projectTask.findMany({
        where: {
          assigneeEmployeeId: employee.id,
          project: { isArchived: false },
        },
        include: taskInclude,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      hasEmployee: true,
      projects: this.groupMemberships(memberships)
        .map(({ roles, roleLabels, project }) => ({
          id: project.id,
          name: project.name,
          description: project.description,
          status: project.status,
          startDate: project.startDate,
          endDate: project.endDate,
          company: project.company,
          role: roles[0],
          roles,
          roleLabels,
          canEditTasks: canAssignTasks(project.taskAssignerRoles, roles),
          taskCount: project.tasks.length,
          doneCount: project.tasks.filter(
            (task) => task.status === ProjectTaskStatus.DONE,
          ).length,
          myOpenTasks: project.tasks.filter(
            (task) =>
              task.assigneeEmployeeId === employee.id &&
              task.status !== ProjectTaskStatus.DONE,
          ).length,
        }))
        .sort((a, b) => a.endDate.getTime() - b.endDate.getTime()),
      tasks: tasks.map((task) => ({ ...task, canChangeStatus: true })),
    };
  }

  // ─── Outils ─────────────────────────────────────────────────────────────────

  /** Une ligne par personne, avec tous ses rôles (cumul possible selon Configuration › Projets). */
  private groupMembers(project: ProjectAccess) {
    const byEmployee = new Map<
      string,
      {
        employeeId: string;
        name: string;
        role: string;
        roles: string[];
        roleLabels: string[];
      }
    >();
    for (const member of project.members) {
      const existing = byEmployee.get(member.employee.id);
      if (existing) {
        existing.roles.push(memberKey(member));
        existing.roleLabels.push(memberRoleLabel(member));
        continue;
      }
      byEmployee.set(member.employee.id, {
        employeeId: member.employee.id,
        name: `${member.employee.firstName} ${member.employee.lastName}`,
        role: memberKey(member),
        roles: [memberKey(member)],
        roleLabels: [memberRoleLabel(member)],
      });
    }
    return [...byEmployee.values()];
  }

  /** Un projet par entrée, avec les rôles de l'employé dans ce projet. */
  private groupMemberships<T extends { id: string }>(
    memberships: {
      role: ProjectRole;
      frameKey?: string | null;
      frameLabel?: string | null;
      qualification?: { label: string } | null;
      project: T;
    }[],
  ): { roles: string[]; roleLabels: string[]; project: T }[] {
    const byProject = new Map<
      string,
      { roles: string[]; roleLabels: string[]; project: T }
    >();
    for (const membership of memberships) {
      const { project } = membership;
      const role = memberKey(membership);
      const label = memberRoleLabel(membership);
      const existing = byProject.get(project.id);
      if (existing) {
        existing.roles.push(role);
        existing.roleLabels.push(label);
      } else {
        byProject.set(project.id, {
          roles: [role],
          roleLabels: [label],
          project,
        });
      }
    }
    return [...byProject.values()];
  }

  private present<T extends { assigneeEmployeeId: string | null }>(
    task: T,
    canEdit: boolean,
    myEmployeeId: string | null,
  ) {
    const mine = !!myEmployeeId && task.assigneeEmployeeId === myEmployeeId;
    return { ...task, canEdit, canChangeStatus: canEdit || mine };
  }

  private myEmployeeId(
    project: ProjectAccess,
    user: AuthenticatedUser,
  ): string | null {
    return (
      project.members.find((member) => member.employee.userId === user.id)
        ?.employee.id ?? null
    );
  }

  private statusData(status: ProjectTaskStatus) {
    return {
      status,
      completedAt: status === ProjectTaskStatus.DONE ? new Date() : null,
    };
  }

  /** Gestionnaire de projets dont le périmètre couvre ce projet. */
  private canManage(project: ProjectAccess, user: AuthenticatedUser): boolean {
    return placementInScope(
      scopeFor(user, PROJECT_MANAGE),
      unitPlacement(project),
    );
  }

  private isMember(project: ProjectAccess, user: AuthenticatedUser): boolean {
    return project.members.some((member) => member.employee.userId === user.id);
  }

  private canEdit(project: ProjectAccess, user: AuthenticatedUser): boolean {
    if (project.isArchived) return false;
    // Rôles choisis pour ce projet (« Qui assigne les tâches »), par défaut SM et PO.
    const myRoles = project.members
      .filter((member) => member.employee.userId === user.id)
      .map((member) => memberKey(member));
    return (
      this.canManage(project, user) ||
      canAssignTasks(project.taskAssignerRoles, myRoles)
    );
  }

  private async project(projectId: string): Promise<ProjectAccess> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: projectAccess,
    });
    if (!project) {
      throw new NotFoundException('Projet introuvable.');
    }
    return project;
  }

  private async editableProject(projectId: string, user: AuthenticatedUser) {
    const project = await this.project(projectId);
    if (!this.canEdit(project, user)) {
      throw new ForbiddenException(
        project.isArchived
          ? 'Ce projet est archivé.'
          : 'Seuls le Scrum Master, le Product Owner ou un gestionnaire de projets gèrent les tâches.',
      );
    }
    return project;
  }

  private async task(taskId: string) {
    const task = await this.prisma.projectTask.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true, assigneeEmployeeId: true },
    });
    if (!task) {
      throw new NotFoundException('Tâche introuvable.');
    }
    return task;
  }

  /** Une tâche ne peut être assignée qu'à un membre du projet. */
  private assertAssignee(
    project: ProjectAccess,
    employeeId: string | null | undefined,
  ): string | null {
    if (!employeeId) return null;
    if (!project.members.some((member) => member.employee.id === employeeId)) {
      throw new BadRequestException(
        'La tâche doit être assignée à un membre du projet.',
      );
    }
    return employeeId;
  }

  private async notifyAssignee(
    tx: Prisma.TransactionClient,
    project: ProjectAccess,
    task: { id: string; title: string },
    assigneeId: string | null,
    actor: AuthenticatedUser,
  ) {
    if (!assigneeId) return;
    const member = project.members.find(
      (item) => item.employee.id === assigneeId,
    );
    // Pas de notification à soi-même.
    if (!member?.employee.userId || member.employee.userId === actor.id) return;
    const company = project.company ? ` (${project.company.name})` : '';
    await this.notifications.notifyUser(tx, member.employee.userId, {
      type: NotificationType.PROJECT_TASK_ASSIGNED,
      title: 'Nouvelle tâche',
      message: `Projet « ${project.name} »${company} : la tâche « ${task.title} » vous a été assignée.`,
      // La tâche elle-même : un clic sur la notification la montre dans « Mes tâches ».
      entityId: task.id,
    });
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Date invalide.');
    }
    return date;
  }
}
