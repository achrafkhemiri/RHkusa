import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  EmployeeHistoryType,
  EmployeeStatus,
  JobSheetStatus,
  NotificationType,
  Prisma,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  assertEmployeeInScope,
  employeeScopeWhere,
  scopeFor,
} from '../auth/data-scope';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextSequentialCode,
} from '../common/sequential-code';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateJobSheetDto,
  JobSheetCategoryDto,
  UpdateJobSheetCategoryDto,
  UpdateJobSheetDto,
} from './dto/job-sheet.dto';
import { sanitizeSheetHtml, sheetPlainText } from './rich-text';

type Actor = Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>;

/** Catégories proposées au premier démarrage (les RH les modifient ensuite). */
export const DEFAULT_JOB_SHEET_CATEGORIES = [
  'Fiche de poste',
  'Missions et responsabilités',
  'Règles professionnelles',
  'Procédures',
  'Obligations',
  'Limites des fonctions',
];

/**
 * Attribution en cours : removedAt vaut null ou n'existe pas (MongoDB n'écrit pas les
 * champs facultatifs absents à la création).
 */
export const ACTIVE_ASSIGNMENT = {
  OR: [{ removedAt: null }, { removedAt: { isSet: false } }],
} satisfies Prisma.JobSheetAssignmentWhereInput;

const sheetSummarySelect = {
  id: true,
  code: true,
  title: true,
  summary: true,
  status: true,
  version: true,
  allowDownload: true,
  updatedAt: true,
  category: { select: { id: true, name: true } },
} satisfies Prisma.JobSheetSelect;

function cleanText(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

function requiredTitle(value: string): string {
  const title = value.trim();
  if (title.length < 2) {
    throw new BadRequestException('Le titre de la fiche est obligatoire.');
  }
  return title;
}

function cleanContent(html: string): string {
  const content = sanitizeSheetHtml(html);
  if (!sheetPlainText(content) && !/<(table|hr)\b/i.test(content)) {
    throw new BadRequestException('Le contenu de la fiche est vide.');
  }
  return content;
}

function quoted(titles: string[]): string {
  return titles.map((title) => `« ${title} »`).join(', ');
}

@Injectable()
export class JobSheetsService implements OnModuleInit {
  private readonly logger = new Logger(JobSheetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Premier démarrage : les catégories habituelles, pour commencer sans configuration. */
  async onModuleInit(): Promise<void> {
    try {
      if ((await this.prisma.jobSheetCategory.count()) > 0) return;
      await this.prisma.jobSheetCategory.createMany({
        data: DEFAULT_JOB_SHEET_CATEGORIES.map((name, position) => ({
          name,
          position,
        })),
      });
    } catch (error) {
      this.logger.warn(
        `Catégories de fiches non initialisées : ${(error as Error).message}`,
      );
    }
  }

  // ── Catégories ──

  async listCategories() {
    const [categories, sheets] = await Promise.all([
      this.prisma.jobSheetCategory.findMany({
        orderBy: [{ position: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.jobSheet.findMany({ select: { categoryId: true } }),
    ]);
    return categories.map((category) => ({
      ...category,
      sheetCount: sheets.filter((sheet) => sheet.categoryId === category.id)
        .length,
    }));
  }

  private async assertCategoryNameFree(name: string, exceptId?: string) {
    const existing = await this.prisma.jobSheetCategory.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`La catégorie « ${name} » existe déjà.`);
    }
  }

  async createCategory(dto: JobSheetCategoryDto) {
    const name = dto.name.trim();
    await this.assertCategoryNameFree(name);
    const position =
      dto.position ?? (await this.prisma.jobSheetCategory.count());
    return this.prisma.jobSheetCategory.create({
      data: { name, description: cleanText(dto.description), position },
    });
  }

  async updateCategory(id: string, dto: UpdateJobSheetCategoryDto) {
    await this.findCategory(id);
    const name = dto.name?.trim();
    if (name) await this.assertCategoryNameFree(name, id);
    return this.prisma.jobSheetCategory.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(dto.description !== undefined
          ? { description: cleanText(dto.description) }
          : {}),
        ...(dto.position !== undefined ? { position: dto.position } : {}),
      },
    });
  }

  async deleteCategory(id: string) {
    await this.findCategory(id);
    const used = await this.prisma.jobSheet.count({
      where: { categoryId: id },
    });
    if (used) {
      throw new ConflictException(
        `Cette catégorie contient ${used} fiche${used > 1 ? 's' : ''} : déplacez-les ou supprimez-les d’abord.`,
      );
    }
    await this.prisma.jobSheetCategory.delete({ where: { id } });
    return { deleted: true };
  }

  private async findCategory(id: string) {
    const category = await this.prisma.jobSheetCategory.findUnique({
      where: { id },
    });
    if (!category) throw new NotFoundException('Catégorie introuvable.');
    return category;
  }

  // ── Fiches ──

  /** Toutes les fiches (sans le contenu), avec le nombre d'employés concernés. */
  async listSheets() {
    const [sheets, assignments] = await Promise.all([
      this.prisma.jobSheet.findMany({
        omit: { contentHtml: true },
        include: { category: { select: { id: true, name: true } } },
        orderBy: [{ updatedAt: 'desc' }],
      }),
      this.prisma.jobSheetAssignment.findMany({
        where: ACTIVE_ASSIGNMENT,
        select: { sheetId: true },
      }),
    ]);
    const counts = new Map<string, number>();
    for (const { sheetId } of assignments) {
      counts.set(sheetId, (counts.get(sheetId) ?? 0) + 1);
    }
    return sheets.map((sheet) => ({
      ...sheet,
      assignedCount: counts.get(sheet.id) ?? 0,
    }));
  }

  async getSheet(id: string) {
    const sheet = await this.prisma.jobSheet.findUnique({
      where: { id },
      include: { category: { select: { id: true, name: true } } },
    });
    if (!sheet) throw new NotFoundException('Fiche introuvable.');
    return sheet;
  }

  async createSheet(dto: CreateJobSheetDto, user: Actor) {
    const actorId = user.id;
    await this.findCategory(dto.categoryId);
    const employeeIds = await this.assertAssignees(user, dto.employeeIds);
    const data = {
      title: requiredTitle(dto.title),
      summary: cleanText(dto.summary),
      categoryId: dto.categoryId,
      contentHtml: cleanContent(dto.contentHtml),
      status: dto.status ?? JobSheetStatus.DRAFT,
      allowDownload: dto.allowDownload ?? true,
      roleIds: dto.roleIds ?? [],
      departmentIds: dto.departmentIds ?? [],
      qualificationIds: dto.qualificationIds ?? [],
      createdById: actorId,
      updatedById: actorId,
    };
    const created = await this.createWithCode((code) =>
      this.prisma.jobSheet.create({
        data: { ...data, code },
        include: { category: { select: { id: true, name: true } } },
      }),
    );
    if (employeeIds.length) {
      await this.prisma.$transaction((transaction) =>
        this.syncSheetAssignees(transaction, created, employeeIds, user),
      );
    }
    return created;
  }

  /**
   * Employés choisis pour une fiche : actifs et dans le périmètre de gestion des fiches
   * de l'utilisateur. Renvoie la liste sans doublon (vide si rien n'est demandé).
   */
  private async assertAssignees(
    user: Actor,
    employeeIds: string[] | undefined,
  ): Promise<string[]> {
    const ids = [...new Set(employeeIds ?? [])];
    if (!ids.length) return [];
    const scope = employeeScopeWhere(scopeFor(user, 'jobsheet.manage'));
    const found = await this.prisma.employee.count({
      where: {
        id: { in: ids },
        status: EmployeeStatus.ACTIVE,
        ...(scope ? { AND: [scope] } : {}),
      },
    });
    if (found !== ids.length) {
      throw new BadRequestException(
        'Un des employés choisis n’existe plus, est inactif ou est hors de votre périmètre.',
      );
    }
    return ids;
  }

  /**
   * Affectations d'une fiche (liste complète) : les nouveaux employés la reçoivent (prévenus si
   * la fiche est active), les absents la perdent (l'historique garde les dates). Les employés hors
   * du périmètre de l'utilisateur ne sont jamais retirés : il ne les voit pas.
   */
  private async syncSheetAssignees(
    transaction: Prisma.TransactionClient,
    sheet: { id: string; title: string; status: JobSheetStatus },
    employeeIds: string[],
    user: Actor,
  ): Promise<void> {
    const scope = employeeScopeWhere(scopeFor(user, 'jobsheet.manage'));
    const current = await transaction.jobSheetAssignment.findMany({
      where: {
        sheetId: sheet.id,
        ...ACTIVE_ASSIGNMENT,
        // Seuls les employés actifs figurent dans l'arbre : les autres gardent leur fiche.
        employee: { status: EmployeeStatus.ACTIVE, ...(scope ?? {}) },
      },
      select: { id: true, employeeId: true },
    });
    const currentIds = new Set(current.map((item) => item.employeeId));
    const added = employeeIds.filter((id) => !currentIds.has(id));
    const removed = current.filter(
      (item) => !employeeIds.includes(item.employeeId),
    );
    if (!added.length && !removed.length) return;
    const now = new Date();
    for (const assignment of removed) {
      await transaction.jobSheetAssignment.update({
        where: { id: assignment.id },
        data: { removedAt: now, removedById: user.id },
      });
      await transaction.employeeHistory.create({
        data: {
          employeeId: assignment.employeeId,
          actorId: user.id,
          type: EmployeeHistoryType.PROFILE_UPDATED,
          description: `Fiches fonctionnelles : retirée(s) « ${sheet.title} »`,
        },
      });
    }
    for (const employeeId of added) {
      await transaction.jobSheetAssignment.create({
        data: {
          sheetId: sheet.id,
          employeeId,
          assignedById: user.id,
          assignedAt: now,
        },
      });
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId: user.id,
          type: EmployeeHistoryType.PROFILE_UPDATED,
          description: `Fiches fonctionnelles : attribuée(s) « ${sheet.title} »`,
        },
      });
    }
    // Brouillon : les employés sont prévenus quand la fiche devient active.
    if (sheet.status !== JobSheetStatus.ACTIVE || !added.length) return;
    const users = await transaction.employee.findMany({
      where: { id: { in: added } },
      select: { userId: true },
    });
    for (const { userId } of users) {
      if (!userId) continue;
      await this.notifications.notifyUser(transaction, userId, {
        type: NotificationType.JOB_SHEET_ASSIGNED,
        title: 'Nouvelle fiche fonctionnelle',
        message: `La fiche « ${sheet.title} » vous a été attribuée.`,
        entityId: sheet.id,
      });
    }
  }

  private createWithCode<T>(create: (code: string) => Promise<T>) {
    const { prefix, width } = CODE_PREFIXES.jobSheet;
    return createWithSequentialCode({
      nextCode: async () =>
        nextSequentialCode(
          prefix,
          (
            await this.prisma.jobSheet.findMany({
              where: { code: { startsWith: `${prefix}-` } },
              select: { code: true },
            })
          ).map((sheet) => sheet.code),
          width,
        ),
      create,
    });
  }

  /**
   * Modification : le titre ou le contenu modifié fait passer la fiche à la version
   * suivante, et les employés qui l'ont (fiche active) sont prévenus.
   */
  async updateSheet(id: string, dto: UpdateJobSheetDto, user: Actor) {
    const actorId = user.id;
    const current = await this.getSheet(id);
    if (dto.categoryId) await this.findCategory(dto.categoryId);
    const employeeIds =
      dto.employeeIds !== undefined
        ? await this.assertAssignees(user, dto.employeeIds)
        : undefined;
    const title =
      dto.title !== undefined ? requiredTitle(dto.title) : undefined;
    const contentHtml =
      dto.contentHtml !== undefined ? cleanContent(dto.contentHtml) : undefined;
    const contentChanged =
      (title !== undefined && title !== current.title) ||
      (contentHtml !== undefined && contentHtml !== current.contentHtml);
    const status = dto.status ?? current.status;

    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.jobSheet.update({
        where: { id },
        data: {
          ...(title !== undefined ? { title } : {}),
          ...(dto.summary !== undefined
            ? { summary: cleanText(dto.summary) }
            : {}),
          ...(dto.categoryId ? { categoryId: dto.categoryId } : {}),
          ...(contentHtml !== undefined ? { contentHtml } : {}),
          ...(dto.status ? { status: dto.status } : {}),
          ...(dto.allowDownload !== undefined
            ? { allowDownload: dto.allowDownload }
            : {}),
          ...(dto.roleIds ? { roleIds: dto.roleIds } : {}),
          ...(dto.departmentIds ? { departmentIds: dto.departmentIds } : {}),
          ...(dto.qualificationIds
            ? { qualificationIds: dto.qualificationIds }
            : {}),
          ...(contentChanged ? { version: { increment: 1 } } : {}),
          updatedById: actorId,
        },
        include: { category: { select: { id: true, name: true } } },
      });
      const becameActive =
        status === JobSheetStatus.ACTIVE &&
        current.status !== JobSheetStatus.ACTIVE;
      if (
        status === JobSheetStatus.ACTIVE &&
        (contentChanged || becameActive)
      ) {
        for (const userId of await this.assigneeUserIds(transaction, id)) {
          await this.notifications.notifyUser(transaction, userId, {
            type: NotificationType.JOB_SHEET_UPDATED,
            title: 'Fiche fonctionnelle mise à jour',
            message: `La fiche « ${updated.title} » a été mise à jour (version ${updated.version}).`,
            entityId: id,
          });
        }
      }
      // Après les avis de mise à jour : les nouveaux employés reçoivent l'avis d'attribution.
      if (employeeIds !== undefined) {
        await this.syncSheetAssignees(
          transaction,
          { id, title: updated.title, status },
          employeeIds,
          user,
        );
      }
      return updated;
    });
  }

  private async assigneeUserIds(
    transaction: Prisma.TransactionClient,
    sheetId: string,
  ): Promise<string[]> {
    const assignments = await transaction.jobSheetAssignment.findMany({
      where: { sheetId, ...ACTIVE_ASSIGNMENT },
      select: { employee: { select: { userId: true } } },
    });
    return [
      ...new Set(
        assignments
          .map((assignment) => assignment.employee.userId)
          .filter((userId): userId is string => Boolean(userId)),
      ),
    ];
  }

  /** Copie en brouillon, sans attribution. */
  async duplicateSheet(id: string, actorId: string) {
    const source = await this.getSheet(id);
    return this.createWithCode((code) =>
      this.prisma.jobSheet.create({
        data: {
          code,
          title: `${source.title} (copie)`.slice(0, 160),
          summary: source.summary,
          categoryId: source.categoryId,
          contentHtml: source.contentHtml,
          status: JobSheetStatus.DRAFT,
          allowDownload: source.allowDownload,
          roleIds: source.roleIds,
          departmentIds: source.departmentIds,
          qualificationIds: source.qualificationIds,
          createdById: actorId,
          updatedById: actorId,
        },
        include: { category: { select: { id: true, name: true } } },
      }),
    );
  }

  /** Suppression : refusée tant que des employés l'ont (l'archiver à la place). */
  async deleteSheet(id: string) {
    await this.getSheet(id);
    const active = await this.prisma.jobSheetAssignment.count({
      where: { sheetId: id, ...ACTIVE_ASSIGNMENT },
    });
    if (active) {
      throw new ConflictException(
        `Cette fiche est attribuée à ${active} employé${active > 1 ? 's' : ''} : retirez-la ou archivez-la plutôt.`,
      );
    }
    await this.prisma.$transaction([
      this.prisma.jobSheetAssignment.deleteMany({ where: { sheetId: id } }),
      this.prisma.jobSheet.delete({ where: { id } }),
    ]);
    return { deleted: true };
  }

  /** Employés qui ont la fiche, dans le périmètre de lecture de l'utilisateur. */
  async sheetAssignees(user: Actor, id: string) {
    await this.getSheet(id);
    const scope = employeeScopeWhere(scopeFor(user, 'jobsheet.read'));
    const assignments = await this.prisma.jobSheetAssignment.findMany({
      where: {
        sheetId: id,
        ...ACTIVE_ASSIGNMENT,
        ...(scope ? { employee: scope } : {}),
      },
      orderBy: { assignedAt: 'desc' },
      select: {
        id: true,
        assignedAt: true,
        employee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            employeeNumber: true,
          },
        },
      },
    });
    return assignments;
  }

  // ── Attribution aux employés ──

  /** Fiches d'un employé : en cours et historique (retirées), avec les auteurs. */
  async employeeSheets(user: Actor, employeeId: string) {
    await assertEmployeeInScope(
      this.prisma,
      user,
      'jobsheet.read',
      employeeId,
      {
        allowSelf: false,
      },
    );
    const assignments = await this.prisma.jobSheetAssignment.findMany({
      where: { employeeId },
      orderBy: { assignedAt: 'desc' },
      include: { sheet: { select: sheetSummarySelect } },
    });
    const names = await this.actorNames(
      assignments.flatMap((assignment) => [
        assignment.assignedById,
        assignment.removedById,
      ]),
    );
    return assignments.map((assignment) => ({
      id: assignment.id,
      sheet: assignment.sheet,
      assignedAt: assignment.assignedAt,
      assignedBy: names.get(assignment.assignedById ?? '') ?? null,
      removedAt: assignment.removedAt ?? null,
      removedBy: names.get(assignment.removedById ?? '') ?? null,
    }));
  }

  private async actorNames(
    userIds: (string | null | undefined)[],
  ): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        username: true,
        employee: { select: { firstName: true, lastName: true } },
      },
    });
    return new Map(
      users.map((account) => [
        account.id,
        account.employee
          ? `${account.employee.firstName} ${account.employee.lastName}`
          : account.username,
      ]),
    );
  }

  /** Les fiches existent ; une nouvelle attribution n'accepte que des fiches actives. */
  async assertAssignable(sheetIds: string[], keep: string[] = []) {
    if (!sheetIds.length) return [];
    const sheets = await this.prisma.jobSheet.findMany({
      where: { id: { in: sheetIds } },
      select: { id: true, title: true, status: true },
    });
    if (sheets.length !== sheetIds.length) {
      throw new BadRequestException('Une des fiches choisies n’existe plus.');
    }
    const inactive = sheets.filter(
      (sheet) =>
        sheet.status !== JobSheetStatus.ACTIVE && !keep.includes(sheet.id),
    );
    if (inactive.length) {
      throw new BadRequestException(
        `Seules les fiches actives s’attribuent : ${quoted(inactive.map((sheet) => sheet.title))}.`,
      );
    }
    return sheets;
  }

  /**
   * Fiches d'un employé (liste complète) : les nouvelles sont attribuées, les absentes
   * retirées (l'historique garde leurs dates). L'employé est prévenu des nouvelles.
   */
  async setEmployeeSheets(user: Actor, employeeId: string, sheetIds: string[]) {
    if (!user.permissions.includes('jobsheet.manage')) {
      throw new ForbiddenException(
        'Vous n’avez pas le droit d’attribuer des fiches fonctionnelles.',
      );
    }
    await assertEmployeeInScope(
      this.prisma,
      user,
      'jobsheet.manage',
      employeeId,
      { allowSelf: false },
    );
    const wanted = [...new Set(sheetIds)];
    const current = await this.prisma.jobSheetAssignment.findMany({
      where: { employeeId, ...ACTIVE_ASSIGNMENT },
      include: { sheet: { select: { id: true, title: true } } },
    });
    const currentIds = current.map((assignment) => assignment.sheetId);
    const sheets = await this.assertAssignable(wanted, currentIds);
    const added = sheets.filter((sheet) => !currentIds.includes(sheet.id));
    const removed = current.filter(
      (assignment) => !wanted.includes(assignment.sheetId),
    );

    if (added.length || removed.length) {
      await this.prisma.$transaction(async (transaction) => {
        const now = new Date();
        for (const assignment of removed) {
          await transaction.jobSheetAssignment.update({
            where: { id: assignment.id },
            data: { removedAt: now, removedById: user.id },
          });
        }
        for (const sheet of added) {
          await transaction.jobSheetAssignment.create({
            data: {
              sheetId: sheet.id,
              employeeId,
              assignedById: user.id,
              assignedAt: now,
            },
          });
        }
        const changes = [
          added.length
            ? `attribuée(s) ${quoted(added.map((s) => s.title))}`
            : '',
          removed.length
            ? `retirée(s) ${quoted(removed.map((a) => a.sheet.title))}`
            : '',
        ].filter(Boolean);
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId: user.id,
            type: EmployeeHistoryType.PROFILE_UPDATED,
            description: `Fiches fonctionnelles : ${changes.join(' ; ')}`,
          },
        });
        const employee = await transaction.employee.findUnique({
          where: { id: employeeId },
          select: { userId: true },
        });
        if (added.length && employee?.userId) {
          await this.notifications.notifyUser(transaction, employee.userId, {
            type: NotificationType.JOB_SHEET_ASSIGNED,
            title:
              added.length > 1
                ? 'Nouvelles fiches fonctionnelles'
                : 'Nouvelle fiche fonctionnelle',
            message:
              added.length > 1
                ? `${added.length} fiches vous ont été attribuées : ${quoted(added.map((s) => s.title))}.`
                : `La fiche « ${added[0].title} » vous a été attribuée.`,
            entityId: added[0].id,
          });
        }
      });
    }
    return this.employeeSheets(user, employeeId);
  }

  // ── Côté employé ──

  /** Mes fiches : attribuées, en cours et actives, avec leur contenu. */
  async mySheets(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!employee) return [];
    const assignments = await this.prisma.jobSheetAssignment.findMany({
      where: {
        employeeId: employee.id,
        ...ACTIVE_ASSIGNMENT,
        sheet: { status: JobSheetStatus.ACTIVE },
      },
      orderBy: { assignedAt: 'desc' },
      include: {
        sheet: { select: { ...sheetSummarySelect, contentHtml: true } },
      },
    });
    return assignments.map((assignment) => ({
      ...assignment.sheet,
      assignedAt: assignment.assignedAt,
    }));
  }
}
