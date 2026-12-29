import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmployeeStatus,
  NotificationType,
  Prisma,
  ProjectRole,
  ProjectStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeScopeWhere,
  keepVisible,
  placementInScope,
  projectScopeWhere,
  scopeFor,
  scopeForAny,
  unitPlacement,
  visibleUnits,
} from '../auth/data-scope';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ALL_MEMBERS,
  LEGACY_EDITOR_FRAMES,
  LEGACY_TYPE_KEY,
  ProjectRuleValues,
  ProjectRulesService,
  ProjectType,
  frameBounds,
} from './project-rules.service';
import { memberKey, taskAssigners } from './task-assigners';
import {
  ArchiveProjectDto,
  CreateProjectDto,
  ListProjectsQueryDto,
  ProjectMemberDto,
  UpdateProjectDto,
} from './dto/project.dto';

export const PROJECT_MANAGE = 'project.manage';
export const PROJECT_READ_ALL = 'project.all.read';

const projectInclude = {
  company: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true } },
  department: { select: { id: true, name: true, branchId: true } },
  team: { select: { id: true, name: true, departmentId: true } },
  createdBy: { select: { id: true, email: true } },
  members: {
    select: {
      id: true,
      role: true,
      frameKey: true,
      frameLabel: true,
      qualification: { select: { id: true, label: true } },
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

const ROLE_LABELS: Record<ProjectRole, string> = {
  SCRUM_MASTER: 'Scrum Master',
  PRODUCT_OWNER: 'Product Owner',
  DEVELOPER: 'Développeur',
  TESTER: 'Testeur',
  FRAME: 'Cadre',
};

/** Rôle affiché d'un membre : son cadre (Chef de projet…), sinon sa spécialité, sinon son rôle. */
export function memberRoleLabel(member: {
  role: ProjectRole;
  frameLabel?: string | null;
  qualification?: { label: string } | null;
}): string {
  return (
    member.frameLabel ?? member.qualification?.label ?? ROLE_LABELS[member.role]
  );
}

/** Membre prêt à enregistrer : rôle, cadre et spécialité. */
interface ResolvedMember {
  employeeId: string;
  role: ProjectRole;
  frameKey: string | null;
  frameLabel: string | null;
  qualificationId: string | null;
}

/** Type de projet, membres, objectif et « Qui assigne les tâches » contrôlés selon la règle. */
interface Composition {
  rules: ProjectRuleValues;
  type: ProjectType;
  members: ResolvedMember[];
  objective: string | null;
  taskAssignerRoles: string[];
  editorFrameKeys: string[];
}

/** Périmètre du projet : les membres doivent y être affectés. */
interface ProjectScope {
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly rules: ProjectRulesService,
  ) {}

  async list(user: AuthenticatedUser, query: ListProjectsQueryDto) {
    const archived = query.archived === true;
    if (archived && !this.canViewAll(user)) {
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
      orderBy: { createdAt: 'desc' },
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

  /**
   * Choices for the project form: companies, their organization, and active
   * employees with their assignment so the form only proposes those in scope.
   */
  /** Le nom est unique (index Prisma) : signalé dès la saisie plutôt qu'à l'enregistrement. */
  async nameAvailability(rawName: string, excludeId?: string) {
    const name = rawName.trim();
    if (!name) return { name, available: true };
    const existing = await this.prisma.project.findFirst({
      where: { name, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
      select: { id: true },
    });
    return { name, available: !existing };
  }

  /** Choix du formulaire projet : unités et employés de son périmètre (organigramme). */
  async options(user?: AuthenticatedUser) {
    const scope = user
      ? scopeForAny(user, [PROJECT_READ_ALL, PROJECT_MANAGE])
      : null;
    const visible = scope ? await visibleUnits(this.prisma, scope) : null;
    const employeeScope = scope
      ? employeeScopeWhere(scope, user?.id)
      : undefined;
    const [
      allCompanies,
      employees,
      allBranches,
      allDepartments,
      allTeams,
      qualifications,
    ] = await Promise.all([
      this.prisma.company.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.employee.findMany({
        where: {
          status: EmployeeStatus.ACTIVE,
          ...(employeeScope ? { AND: [employeeScope] } : {}),
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          employeeNumber: true,
          qualificationId: true,
          qualificationLinks: { select: { qualificationId: true } },
          companyId: true,
          branchId: true,
          departmentId: true,
          teamId: true,
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      this.prisma.branch.findMany({
        select: { id: true, name: true, companyId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.department.findMany({
        select: { id: true, name: true, companyId: true, branchId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.team.findMany({
        select: { id: true, name: true, departmentId: true },
        orderBy: { name: 'asc' },
      }),
      // Spécialités proposées comme rôle des membres, regroupées par poste
      this.prisma.qualification.findMany({
        where: { isActive: true },
        select: {
          id: true,
          label: true,
          role: { select: { id: true, name: true } },
        },
        orderBy: { label: 'asc' },
      }),
    ]);
    const keep = <T extends { id: string }>(
      items: T[],
      kind: 'companies' | 'branches' | 'departments' | 'teams',
    ) => (visible ? keepVisible(items, visible, kind) : items);
    return {
      companies: keep(allCompanies, 'companies'),
      employees,
      branches: keep(allBranches, 'branches'),
      departments: keep(allDepartments, 'departments'),
      teams: keep(allTeams, 'teams'),
      qualifications,
    };
  }

  async create(dto: CreateProjectDto, user: AuthenticatedUser) {
    const startDate = this.parseDate(dto.startDate);
    const endDate = this.parseDate(dto.endDate);
    this.assertDateRange(startDate, endDate);
    const members = dto.members ?? [];
    const scope: ProjectScope = {
      companyId: dto.companyId,
      branchId: dto.branchId ?? null,
      departmentId: dto.departmentId ?? null,
      teamId: dto.teamId ?? null,
    };
    await this.assertOrganization(scope);
    await this.assertManageScope(user, scope);
    const composition = await this.compose(scope, {
      projectTypeKey: dto.projectTypeKey,
      objective: dto.objective,
      members,
      taskAssignerRoles: dto.taskAssignerRoles,
    });
    await this.assertMembers(composition, scope);

    try {
      const project = await this.prisma.$transaction(async (tx) => {
        const created = await tx.project.create({
          data: {
            name: this.requiredText(dto.name),
            description: this.optionalText(dto.description),
            status: dto.status ?? ProjectStatus.SCHEDULED,
            startDate,
            endDate,
            sprintDurationWeeks: dto.sprintDurationWeeks ?? 2,
            ...this.compositionData(composition),
            ...scope,
            createdById: user.id,
            members: { create: composition.members },
          },
          include: projectInclude,
        });
        await this.notifyNewMembers(tx, created, new Set());
        return created;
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
    const scope: ProjectScope = {
      companyId: dto.companyId ?? existing.companyId,
      branchId: dto.branchId === undefined ? existing.branchId : dto.branchId,
      departmentId:
        dto.departmentId === undefined
          ? existing.departmentId
          : dto.departmentId,
      teamId: dto.teamId === undefined ? existing.teamId : dto.teamId,
    };
    await this.assertOrganization(scope);
    // Rattachement modifié par un gestionnaire : la nouvelle unité doit être dans son périmètre.
    const moved = (
      ['companyId', 'branchId', 'departmentId', 'teamId'] as const
    ).some((field) => scope[field] !== existing[field]);
    if (moved && this.canManage(user)) {
      await this.assertManageScope(user, scope);
    }
    // Les membres (nouveaux ou actuels) doivent rester dans le périmètre du projet.
    const members: ProjectMemberDto[] =
      dto.members ??
      existing.members.map((item) => ({
        employeeId: item.employee.id,
        role: item.role,
        frameKey: item.frameKey,
        qualificationId: item.qualification?.id ?? null,
      }));
    const composition = await this.compose(
      scope,
      {
        projectTypeKey: dto.projectTypeKey,
        objective: dto.objective,
        members,
        taskAssignerRoles: dto.taskAssignerRoles,
      },
      existing,
    );
    await this.assertMembers(composition, scope);
    const previousMembers = new Set(
      existing.members.map((item) => item.employee.id),
    );

    try {
      const project = await this.prisma.$transaction(async (tx) => {
        // Membres envoyés, ou cadres renommés par un changement de type : on réécrit l'équipe.
        if (dto.members || dto.projectTypeKey) {
          await tx.projectMember.deleteMany({ where: { projectId: id } });
          if (composition.members.length) {
            await tx.projectMember.createMany({
              data: composition.members.map((member) => ({
                ...member,
                projectId: id,
              })),
            });
          }
        }
        const updated = await tx.project.update({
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
            ...this.compositionData(composition),
            ...scope,
          },
          include: projectInclude,
        });
        await this.notifyNewMembers(tx, updated, previousMembers);
        return updated;
      });
      return this.present(project, user);
    } catch (error) {
      throw this.translateUniqueName(error);
    }
  }

  async archive(id: string, dto: ArchiveProjectDto, user: AuthenticatedUser) {
    await this.assertManagesExisting(id, user);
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
    await this.assertManagesExisting(id, user);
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

  /** Voir tous les projets (project.all.read, inclus dans project.manage). */
  private canViewAll(user: AuthenticatedUser): boolean {
    return user.permissions.includes(PROJECT_READ_ALL);
  }

  /**
   * Projets visibles : ceux dont on est membre, plus ceux des unités de son périmètre
   * (organigramme) avec « project.all.read ».
   */
  private visibleTo(user: AuthenticatedUser): Prisma.ProjectWhereInput {
    const member: Prisma.ProjectWhereInput = {
      members: { some: { employee: { is: { userId: user.id } } } },
    };
    if (!this.canViewAll(user)) return member;
    const units = projectScopeWhere(scopeFor(user, PROJECT_READ_ALL));
    return units ? { OR: [member, units] } : {};
  }

  /** Un gestionnaire de projets ne crée ni ne rattache un projet hors de son périmètre. */
  private async assertManageScope(
    user: AuthenticatedUser,
    scope: ProjectScope,
  ): Promise<void> {
    const manage = scopeFor(user, PROJECT_MANAGE);
    if (manage.all) return;
    const [department, team] = await Promise.all([
      scope.departmentId
        ? this.prisma.department.findUnique({
            where: { id: scope.departmentId },
            select: { branchId: true },
          })
        : null,
      scope.teamId
        ? this.prisma.team.findUnique({
            where: { id: scope.teamId },
            select: { departmentId: true },
          })
        : null,
    ]);
    if (
      !placementInScope(manage, unitPlacement({ ...scope, department, team }))
    ) {
      throw new ForbiddenException(
        'Ce projet serait hors de votre périmètre : choisissez une unité que vous gérez.',
      );
    }
  }

  /** Gestionnaire de projets dont le périmètre couvre ce projet. */
  private managesProject(
    project: ProjectRecord,
    user: AuthenticatedUser,
  ): boolean {
    return (
      this.canManage(user) &&
      placementInScope(scopeFor(user, PROJECT_MANAGE), unitPlacement(project))
    );
  }

  private canEdit(project: ProjectRecord, user: AuthenticatedUser): boolean {
    return (
      this.managesProject(project, user) ||
      project.members.some(
        (member) =>
          member.employee.userId === user.id &&
          this.editorKeys(project).includes(memberKey(member)),
      )
    );
  }

  /** Cadres qui modifient le projet (copie du type) ; projets d'avant : Scrum Master et Product Owner. */
  private editorKeys(project: { editorFrameKeys?: string[] | null }) {
    return project.editorFrameKeys?.length
      ? project.editorFrameKeys
      : LEGACY_EDITOR_FRAMES;
  }

  private present(project: ProjectRecord, user: AuthenticatedUser) {
    const startOfToday = this.startOfDay(new Date());
    return {
      ...project,
      taskAssignerRoles: taskAssigners(project.taskAssignerRoles),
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

  /** Archiver ou restaurer : le projet doit être dans son périmètre de gestion. */
  private async assertManagesExisting(id: string, user: AuthenticatedUser) {
    const project = await this.prisma.project.findUnique({
      where: { id },
      include: projectInclude,
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (!this.managesProject(project, user)) {
      throw new ForbiddenException(
        'Ce projet est hors de votre périmètre de gestion.',
      );
    }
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

  /**
   * Type de projet choisi (ou celui du projet, sinon Agile / Scrum pour un projet d'avant les
   * types), puis cadres, objectif et « Qui assigne les tâches » contrôlés selon ce type.
   */
  private async compose(
    scope: ProjectScope,
    input: {
      projectTypeKey?: string;
      objective?: string | null;
      members: ProjectMemberDto[];
      taskAssignerRoles?: string[];
    },
    existing?: {
      projectTypeKey: string | null;
      objective: string | null;
      taskAssignerRoles: string[];
    },
  ): Promise<Composition> {
    const rules = await this.rules.forCompany(scope.companyId);
    const chosenKey = input.projectTypeKey ?? existing?.projectTypeKey ?? null;
    const type = chosenKey
      ? rules.projectTypes.find((item) => item.key === chosenKey)
      : (rules.projectTypes.find((item) => item.key === LEGACY_TYPE_KEY) ??
        rules.projectTypes.find((item) => item.isActive));
    if (!type) {
      throw new BadRequestException(
        'Ce type de projet n’existe pas pour cette entreprise (Configuration › Projets).',
      );
    }
    const typeChanged =
      !existing ||
      (!!input.projectTypeKey &&
        input.projectTypeKey !== existing.projectTypeKey);
    if (!type.isActive && typeChanged) {
      throw new BadRequestException(
        `Le type de projet « ${type.name} » est désactivé (Configuration › Projets).`,
      );
    }

    const members = input.members.map((member): ResolvedMember => {
      const frameKey =
        member.frameKey ??
        (member.role === ProjectRole.SCRUM_MASTER ||
        member.role === ProjectRole.PRODUCT_OWNER
          ? member.role
          : null);
      if (!frameKey) {
        if (member.role === ProjectRole.FRAME) {
          throw new BadRequestException('Précisez le cadre de chaque membre.');
        }
        return {
          employeeId: member.employeeId,
          role: member.role,
          frameKey: null,
          frameLabel: null,
          qualificationId: member.qualificationId ?? null,
        };
      }
      const frame = type.frames.find((item) => item.key === frameKey);
      if (!frame) {
        throw new BadRequestException(
          `Le type « ${type.name} » ne prévoit pas ce cadre : choisissez parmi ${type.frames.map((item) => item.label).join(', ') || 'aucun cadre'}.`,
        );
      }
      return {
        employeeId: member.employeeId,
        role:
          frameKey === ProjectRole.SCRUM_MASTER ||
          frameKey === ProjectRole.PRODUCT_OWNER
            ? frameKey
            : ProjectRole.FRAME,
        frameKey,
        frameLabel: frame.label,
        qualificationId: null,
      };
    });

    // Projet d'avant les types, sans type choisi : seuls les maximums s'appliquent.
    const enforceMinimum = !!chosenKey;
    for (const frame of type.frames) {
      const count = members.filter(
        (item) => item.frameKey === frame.key,
      ).length;
      if (frame.max !== null && count > frame.max) {
        throw new BadRequestException(
          `« ${frame.label} » : au plus ${frame.max} pour un projet « ${type.name} » (${frameBounds(frame)}).`,
        );
      }
      if (enforceMinimum && count < frame.min) {
        throw new BadRequestException(
          frame.min === 1
            ? `« ${frame.label} » est obligatoire pour un projet « ${type.name} ».`
            : `« ${frame.label} » : au moins ${frame.min} pour un projet « ${type.name} » (${frameBounds(frame)}).`,
        );
      }
    }

    let objective =
      input.objective === undefined
        ? (existing?.objective ?? null)
        : input.objective?.trim() || null;
    if (type.objectiveMode === 'HIDDEN') objective = null;
    if (type.objectiveMode === 'REQUIRED' && !objective) {
      throw new BadRequestException(
        `${type.objectiveLabel ?? 'L’objectif du projet'} : champ obligatoire pour un projet « ${type.name} ».`,
      );
    }

    const allowedAssigners = new Set([
      ALL_MEMBERS,
      ...type.frames.map((item) => item.key),
    ]);
    let taskAssignerRoles: string[];
    if (input.taskAssignerRoles?.length) {
      taskAssignerRoles = [...new Set(input.taskAssignerRoles)];
      if (taskAssignerRoles.some((role) => !allowedAssigners.has(role))) {
        throw new BadRequestException(
          `« Qui assigne les tâches » : choisissez parmi les cadres du type « ${type.name} » ou tous les membres.`,
        );
      }
    } else if (typeChanged || !existing) {
      taskAssignerRoles = type.taskAssignerRoles;
    } else {
      taskAssignerRoles = taskAssigners(existing.taskAssignerRoles);
    }

    return {
      rules,
      type,
      members,
      objective,
      taskAssignerRoles,
      editorFrameKeys: type.frames
        .filter((item) => item.canEditProject)
        .map((item) => item.key),
    };
  }

  /** Champs du projet issus du type. */
  private compositionData(composition: Composition) {
    return {
      projectTypeKey: composition.type.key,
      projectTypeName: composition.type.name,
      objective: composition.objective,
      taskAssignerRoles: composition.taskAssignerRoles,
      editorFrameKeys: composition.editorFrameKeys,
    };
  }

  private async assertMembers(
    composition: Composition,
    scope: ProjectScope,
  ): Promise<void> {
    const { members, rules } = composition;
    const pairs = new Set(
      members.map(
        (member) =>
          `${member.employeeId}:${member.frameKey ?? member.role}:${member.qualificationId ?? ''}`,
      ),
    );
    if (pairs.size !== members.length) {
      throw new BadRequestException(
        'Un employé ne peut pas avoir deux fois le même rôle dans un projet.',
      );
    }
    const employeeIds = [
      ...new Set(members.map((member) => member.employeeId)),
    ];
    if (!rules.allowMultipleRoles && employeeIds.length !== members.length) {
      throw new BadRequestException(
        'Un employé ne peut avoir qu’un seul rôle dans un projet de cette entreprise (cumul des rôles désactivé dans Configuration › Projets).',
      );
    }
    const qualificationIds = [
      ...new Set(
        members
          .map((member) => member.qualificationId)
          .filter((id): id is string => !!id),
      ),
    ];
    if (qualificationIds.length) {
      const known = await this.prisma.qualification.count({
        where: { id: { in: qualificationIds } },
      });
      if (known !== qualificationIds.length) {
        throw new BadRequestException('Spécialité introuvable.');
      }
    }
    if (employeeIds.length === 0) {
      return;
    }
    const found = await this.prisma.employee.count({
      where: { id: { in: employeeIds }, status: EmployeeStatus.ACTIVE },
    });
    if (found !== employeeIds.length) {
      throw new BadRequestException(
        'Chaque membre doit être un employé actif.',
      );
    }
    // Projet sans entreprise (créé avant cette règle) : pas de contrôle de périmètre.
    if (!scope.companyId) {
      return;
    }
    const inScope = await this.prisma.employee.count({
      where: { id: { in: employeeIds }, ...this.scopeFilter(scope) },
    });
    if (inScope !== employeeIds.length) {
      throw new BadRequestException(
        'Chaque membre doit être affecté à l’entreprise du projet, ainsi qu’à sa branche, son département et son équipe s’ils sont choisis.',
      );
    }
  }

  /** Employés affectés à l'entreprise et, s'ils sont choisis, à la branche, au département et à l'équipe. */
  private scopeFilter(scope: ProjectScope): Prisma.EmployeeWhereInput {
    return {
      companyId: scope.companyId,
      ...(scope.branchId ? { branchId: scope.branchId } : {}),
      ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
      ...(scope.teamId ? { teamId: scope.teamId } : {}),
    };
  }

  /** Prévient chaque employé ajouté au projet (ceux qui ont un compte). */
  private async notifyNewMembers(
    tx: Prisma.TransactionClient,
    project: ProjectRecord,
    previousMembers: Set<string>,
  ): Promise<void> {
    const company = project.company ? ` (${project.company.name})` : '';
    // Une seule notification par personne, avec tous ses rôles.
    const added = new Map<string, { userId: string | null; roles: string[] }>();
    for (const member of project.members) {
      if (previousMembers.has(member.employee.id)) continue;
      const entry = added.get(member.employee.id) ?? {
        userId: member.employee.userId,
        roles: [],
      };
      entry.roles.push(memberRoleLabel(member));
      added.set(member.employee.id, entry);
    }
    for (const { userId, roles } of added.values()) {
      await this.notifications.notifyUser(tx, userId, {
        type: NotificationType.PROJECT_MEMBER_ADDED,
        title: 'Nouveau projet',
        message: `Vous avez été ajouté au projet « ${project.name} »${company} en tant que ${roles.join(' et ')}.`,
        entityId: project.id,
      });
    }
  }

  /** L'entreprise existe ; branche, département et équipe lui appartiennent et s'emboîtent. */
  private async assertOrganization(scope: ProjectScope): Promise<void> {
    const { companyId, branchId, departmentId, teamId } = scope;
    if (!companyId) {
      throw new BadRequestException('Choisissez l’entreprise du projet.');
    }
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      throw new BadRequestException('Entreprise introuvable.');
    }
    if (branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: branchId },
        select: { companyId: true },
      });
      if (!branch) {
        throw new BadRequestException('Branche introuvable.');
      }
      if (branch.companyId !== companyId) {
        throw new BadRequestException(
          'La branche n’appartient pas à l’entreprise du projet.',
        );
      }
    }
    if (departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: departmentId },
        select: { companyId: true, branchId: true },
      });
      if (!department) {
        throw new BadRequestException('Département introuvable.');
      }
      if (department.companyId !== companyId) {
        throw new BadRequestException(
          'Le département n’appartient pas à l’entreprise du projet.',
        );
      }
      if (branchId && department.branchId !== branchId) {
        throw new BadRequestException(
          'Le département n’appartient pas à cette branche.',
        );
      }
    }
    if (teamId) {
      const team = await this.prisma.team.findUnique({
        where: { id: teamId },
        select: { departmentId: true },
      });
      if (!team) {
        throw new BadRequestException('Équipe introuvable.');
      }
      if (!departmentId || team.departmentId !== departmentId) {
        throw new BadRequestException(
          'L’équipe doit appartenir au département choisi.',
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
      return new ConflictException('Un projet porte déjà ce nom.');
    }
    return error;
  }
}
