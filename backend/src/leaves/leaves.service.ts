import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalStepStatus,
  EmployeeStatus,
  LeaveAccrualMethod,
  LeaveRequestStatus,
  LeaveType,
  NotificationType,
  Prisma,
  WorkflowRequestType,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  assertEmployeeInScope,
  employeeScopeWhere,
  placementSelect,
  scopeFor,
  scopeForAny,
} from '../auth/data-scope';
import { WorkCalendarService } from '../configuration/work-calendar.service';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextSequentialCode,
} from '../common/sequential-code';
import {
  ApprovalStepState,
  groupRoleCode,
  stepLabel,
  applyDecision,
  canActOnStep,
  currentStepIndex,
} from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  CompanySetting,
  effectiveType,
  OVERRIDABLE_FIELDS,
  settingKey,
} from './leave-type-overrides';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateLeaveRequestDto,
  CreateLeaveTypeDto,
  LeaveDecision,
  ReviewLeaveRequestDto,
  SetLeaveBalanceDto,
  UpdateLeaveTypeDto,
} from './dto/leave.dto';
import { NotificationsService } from '../notifications/notifications.service';
import {
  interimAssignedNotice,
  interimCancelledNotice,
  joinNames,
} from './leave-interim';
import { interimLinksOf, partnerIdsOf } from '../employees/interim-links';
import {
  accruedDaysForYear,
  carriedOverDays,
  roundDays,
} from './leave-accrual';

const requestInclude = {
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      // Place du demandeur : périmètre des valideurs et des lecteurs.
      ...placementSelect,
    },
  },
  leaveType: true,
  reviewer: { select: { id: true, email: true } },
} satisfies Prisma.LeaveRequestInclude;

/** Permissions qui ouvrent les listes de congés des autres employés. */
const LEAVE_READERS = ['leave.all.read', 'leave.configure'];

const DAY_MS = 24 * 60 * 60 * 1000;

interface DayBucket {
  year: number;
  days: number;
}

interface BalanceScope {
  employeeIds?: string[];
  leaveTypeIds?: string[];
}

type AccrualFields = Pick<
  LeaveType,
  | 'tracksBalance'
  | 'accrualMethod'
  | 'accrualDays'
  | 'accrueAtPeriodStart'
  | 'prorateOnHire'
  | 'maxDaysPerYear'
  | 'carryOverMaxDays'
  | 'carryOverEnabled'
  | 'prorateOpeningPeriod'
  | 'balanceDeadlineDay'
  | 'balanceDeadlineMonth'
  | 'reminderDaysBefore'
>;

/** Ignore les champs absents du DTO (undefined) lors d'une fusion. */
function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as Partial<T>;
}

const ACCRUAL_DEFAULTS = {
  accrualMethod: LeaveAccrualMethod.MANUAL,
  accrualDays: 0,
  accrueAtPeriodStart: true,
  prorateOnHire: true,
  maxDaysPerYear: null,
  carryOverMaxDays: null,
  carryOverEnabled: null,
  prorateOpeningPeriod: null,
  balanceDeadlineDay: null,
  balanceDeadlineMonth: null,
  reminderDaysBefore: null,
} satisfies Omit<AccrualFields, 'tracksBalance'>;

/**
 * Les soldes de l'employé existent-ils pour `year` ? Ils commencent l'année de la date
 * d'initialisation des soldes (à défaut, de l'embauche) ; sans date, dès toujours.
 */
function startsBy(
  employee: { hiredAt: Date | null; balanceStartDate?: Date | null },
  year: number,
): boolean {
  const start = employee.balanceStartDate ?? employee.hiredAt;
  return !start || start.getUTCFullYear() <= year;
}

/** Un type commun s'applique à tous ; un type propre, aux employés de son entreprise. */
function typeAppliesTo(
  type: { companyId?: string | null },
  employee: { companyId?: string | null },
): boolean {
  return !type.companyId || type.companyId === employee.companyId;
}

@Injectable()
export class LeavesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly workCalendar: WorkCalendarService,
    private readonly workflows: WorkflowsService,
  ) {}

  /**
   * Types de congés. companyId fourni (employé) : seulement les types communs et ceux
   * de son entreprise ; undefined (gestionnaires) : tous.
   */
  async listTypes(includeInactive: boolean, companyId?: string | null) {
    if (companyId === undefined) {
      // Gestionnaires : tous les types, avec les personnalisations par entreprise.
      const [types, settings] = await Promise.all([
        this.prisma.leaveType.findMany({
          where: includeInactive ? undefined : { isActive: true },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.leaveTypeCompanySetting.findMany(),
      ]);
      return types.map((type) => ({
        ...type,
        companySettings: settings.filter(
          (setting) => setting.leaveTypeId === type.id,
        ),
      }));
    }
    // Employé : règle de son entreprise (personnalisation éventuelle), types actifs.
    const types = await this.prisma.leaveType.findMany({
      where: {
        ...(companyId !== undefined
          ? {
              OR: [
                { companyId: null },
                { companyId: { isSet: false } },
                ...(companyId ? [{ companyId }] : []),
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    const settings = companyId
      ? await this.prisma.leaveTypeCompanySetting.findMany({
          where: { companyId },
        })
      : [];
    return types
      .map((type) =>
        effectiveType(
          type,
          settings.find((setting) => setting.leaveTypeId === type.id),
        ),
      )
      .filter((type) => includeInactive || type.isActive);
  }

  /** Personnalisations, indexées par « type|entreprise ». */
  private async companySettings(
    leaveTypeIds?: string[],
  ): Promise<Map<string, CompanySetting>> {
    const settings = await this.prisma.leaveTypeCompanySetting.findMany({
      where: leaveTypeIds ? { leaveTypeId: { in: leaveTypeIds } } : undefined,
    });
    return new Map(
      settings.map((setting) => [
        settingKey(setting.leaveTypeId, setting.companyId),
        setting,
      ]),
    );
  }

  /** Règle d'un type pour une entreprise donnée. */
  async typeForCompany<T extends LeaveType>(
    type: T,
    companyId: string | null | undefined,
  ): Promise<T> {
    if (!companyId || type.companyId) return type;
    const setting = await this.prisma.leaveTypeCompanySetting.findFirst({
      where: { leaveTypeId: type.id, companyId },
    });
    return effectiveType(type, setting);
  }

  /**
   * Personnalise un type commun pour une entreprise : la règle enregistrée ne s'applique
   * qu'aux employés de cette entreprise, le type commun reste inchangé pour les autres.
   */
  async saveCompanySetting(
    leaveTypeId: string,
    companyId: string,
    dto: UpdateLeaveTypeDto,
  ) {
    const type = await this.prisma.leaveType.findUnique({
      where: { id: leaveTypeId },
    });
    if (!type) throw new NotFoundException('Leave type not found');
    if (type.companyId) {
      throw new BadRequestException(
        'Seul un type commun peut être personnalisé ; modifiez directement ce type propre.',
      );
    }
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) throw new BadRequestException('Entreprise introuvable.');
    const existing = await this.prisma.leaveTypeCompanySetting.findFirst({
      where: { leaveTypeId, companyId },
    });
    const current = effectiveType(type, existing);
    const next = { ...current, ...definedOnly(dto) };
    if (dto.name !== undefined) next.name = dto.name.trim();
    if (dto.description !== undefined)
      next.description = dto.description.trim() || null;
    this.assertAccrualRule(next);
    const data = Object.fromEntries(
      OVERRIDABLE_FIELDS.map((field) => [field, next[field]]),
    ) as Pick<CompanySetting, (typeof OVERRIDABLE_FIELDS)[number]>;
    const deadlineChanged =
      next.balanceDeadlineDay !== current.balanceDeadlineDay ||
      next.balanceDeadlineMonth !== current.balanceDeadlineMonth ||
      next.reminderDaysBefore !== current.reminderDaysBefore;
    const saved = existing
      ? await this.prisma.leaveTypeCompanySetting.update({
          where: { id: existing.id },
          data: {
            ...data,
            ...(deadlineChanged ? { reminderSentYear: null } : {}),
          },
        })
      : await this.prisma.leaveTypeCompanySetting.create({
          data: { ...data, leaveTypeId, companyId },
        });
    await this.onAccrualMethodChange(
      leaveTypeId,
      current.accrualMethod,
      next.accrualMethod,
      { companyId },
    );
    return saved;
  }

  /** Supprime la personnalisation : l'entreprise revient à la règle commune. */
  async resetCompanySetting(leaveTypeId: string, companyId: string) {
    const type = await this.prisma.leaveType.findUnique({
      where: { id: leaveTypeId },
    });
    if (!type) throw new NotFoundException('Leave type not found');
    const existing = await this.prisma.leaveTypeCompanySetting.findFirst({
      where: { leaveTypeId, companyId },
    });
    if (!existing) return { reset: false };
    await this.prisma.leaveTypeCompanySetting.delete({
      where: { id: existing.id },
    });
    await this.onAccrualMethodChange(
      leaveTypeId,
      existing.accrualMethod,
      type.accrualMethod,
      { companyId },
    );
    return { reset: true };
  }

  /** Entreprise de l'employé lié au compte (null s'il n'en a pas). */
  async companyOfUser(userId: string): Promise<string | null> {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { companyId: true },
    });
    return employee?.companyId ?? null;
  }

  async createType(dto: CreateLeaveTypeDto) {
    if (dto.companyId) {
      const company = await this.prisma.company.findUnique({
        where: { id: dto.companyId },
        select: { id: true },
      });
      if (!company) throw new BadRequestException('Entreprise introuvable.');
    }
    this.assertAccrualRule({
      ...ACCRUAL_DEFAULTS,
      ...definedOnly(dto),
      tracksBalance: dto.tracksBalance,
    });
    const { prefix, width } = CODE_PREFIXES.leaveType;
    try {
      return await createWithSequentialCode({
        nextCode: async () =>
          nextSequentialCode(
            prefix,
            (
              await this.prisma.leaveType.findMany({
                where: { code: { startsWith: `${prefix}-` } },
                select: { code: true },
              })
            ).map((type) => type.code),
            width,
          ),
        create: (code) =>
          this.prisma.leaveType.create({
            data: {
              ...dto,
              code,
              name: dto.name.trim(),
              description: dto.description?.trim() || null,
              companyId: dto.companyId || null,
            },
          }),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A leave type with this code already exists',
        );
      }
      throw error;
    }
  }

  async updateType(id: string, dto: UpdateLeaveTypeDto) {
    const current = await this.prisma.leaveType.findUnique({ where: { id } });
    if (!current) {
      throw new NotFoundException('Leave type not found');
    }
    const next = { ...current, ...definedOnly(dto) };
    this.assertAccrualRule(next);
    // Échéance ou rappel modifiés : l'alerte des RH pourra repartir pour la nouvelle date.
    const deadlineChanged =
      next.balanceDeadlineDay !== current.balanceDeadlineDay ||
      next.balanceDeadlineMonth !== current.balanceDeadlineMonth ||
      next.reminderDaysBefore !== current.reminderDaysBefore;
    try {
      const updated = await this.prisma.leaveType.update({
        where: { id },
        data: {
          ...dto,
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description.trim() || null }
            : {}),
          ...(deadlineChanged ? { reminderSentYear: null } : {}),
        },
      });
      await this.onAccrualMethodChange(
        id,
        current.accrualMethod,
        next.accrualMethod,
      );
      return updated;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Leave type not found');
      }
      throw error;
    }
  }

  async deleteType(id: string) {
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!leaveType) {
      throw new NotFoundException('Leave type not found');
    }
    const [requests, balances] = await Promise.all([
      this.prisma.leaveRequest.count({ where: { leaveTypeId: id } }),
      this.prisma.leaveBalance.count({ where: { leaveTypeId: id } }),
    ]);
    if (requests + balances > 0) {
      throw new ConflictException(
        'A leave type with requests or balances cannot be deleted; deactivate it instead',
      );
    }
    await this.prisma.leaveTypeCompanySetting.deleteMany({
      where: { leaveTypeId: id },
    });
    return this.prisma.leaveType.delete({ where: { id } });
  }

  /** Employés actifs du périmètre (lecture des congés ou réglage des soldes). */
  listEmployees(user?: AuthenticatedUser) {
    const scope = user
      ? employeeScopeWhere(scopeForAny(user, LEAVE_READERS), user.id)
      : undefined;
    return this.prisma.employee.findMany({
      where: {
        status: EmployeeStatus.ACTIVE,
        ...(scope ? { AND: [scope] } : {}),
      },
      select: {
        id: true,
        employeeNumber: true,
        firstName: true,
        lastName: true,
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  async myBalances(userId: string, year: number) {
    this.validateYear(year);
    const employee = await this.employeeForUser(userId);
    await this.syncAccruedBalances(year, { employeeIds: [employee.id] });
    return this.prisma.leaveBalance.findMany({
      where: { employeeId: employee.id, year },
      include: { leaveType: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  async listBalances(year: number, user?: AuthenticatedUser) {
    this.validateYear(year);
    await this.syncAccruedBalances(year);
    const scope = user
      ? employeeScopeWhere(scopeForAny(user, LEAVE_READERS), user.id)
      : undefined;
    return this.prisma.leaveBalance.findMany({
      where: { year, ...(scope ? { employee: { is: scope } } : {}) },
      include: {
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
          },
        },
        leaveType: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async setBalance(dto: SetLeaveBalanceDto, user?: AuthenticatedUser) {
    this.validateYear(dto.year);
    await this.requireEmployee(dto.employeeId);
    if (user) {
      await assertEmployeeInScope(
        this.prisma,
        user,
        'leave.configure',
        dto.employeeId,
        { allowSelf: false },
      );
    }
    const leaveType = await this.prisma.leaveType.findUnique({
      where: { id: dto.leaveTypeId },
    });
    if (!leaveType) {
      throw new NotFoundException('Leave type not found');
    }
    if (!leaveType.tracksBalance) {
      throw new BadRequestException('This leave type does not use a balance');
    }
    if (leaveType.companyId) {
      const target = await this.prisma.employee.findUnique({
        where: { id: dto.employeeId },
        select: { companyId: true },
      });
      if (target?.companyId !== leaveType.companyId) {
        throw new BadRequestException(
          'Ce type de congé est réservé à une autre entreprise que celle de l’employé.',
        );
      }
    }

    // Le calcul automatique est d'abord mis à jour : la saisie devient un ajustement.
    await this.syncAccruedBalances(dto.year, {
      employeeIds: [dto.employeeId],
      leaveTypeIds: [leaveType.id],
    });
    const where = {
      employeeId_leaveTypeId_year: {
        employeeId: dto.employeeId,
        leaveTypeId: dto.leaveTypeId,
        year: dto.year,
      },
    };
    const existing = await this.prisma.leaveBalance.findUnique({ where });
    // Calcul automatique + solde initial : la saisie devient un ajustement par-dessus.
    const automaticDays = existing
      ? existing.accruedDays +
        existing.carriedOverDays +
        (existing.openingDays ?? 0)
      : 0;
    const entitledDays = roundDays(dto.entitledDays);
    const adjustmentDays = roundDays(entitledDays - automaticDays);

    if (!existing) {
      try {
        return await this.prisma.leaveBalance.create({
          data: {
            employeeId: dto.employeeId,
            leaveTypeId: dto.leaveTypeId,
            year: dto.year,
            entitledDays,
            adjustmentDays,
          },
          include: { employee: true, leaveType: true },
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException(
            'The leave balance was changed concurrently; reload and try again',
          );
        }
        throw error;
      }
    }

    const updated = await this.prisma.leaveBalance.updateMany({
      where: {
        id: existing.id,
        usedDays: { lte: entitledDays },
      },
      data: { entitledDays, adjustmentDays },
    });
    if (updated.count !== 1) {
      throw new BadRequestException(
        'The entitlement cannot be lower than the number of approved days already used',
      );
    }
    return this.prisma.leaveBalance.findUniqueOrThrow({
      where: { id: existing.id },
      include: { employee: true, leaveType: true },
    });
  }

  /**
   * Met à jour les soldes des types à acquisition automatique (mensuelle ou annuelle)
   * pour l'année donnée : acquis + report de l'année précédente + solde initial + ajustement RH.
   * Les soldes manquants des employés actifs sont créés. Le calcul part de la date
   * d'initialisation des soldes de l'employé (à défaut, de sa date d'embauche).
   */
  async syncAccruedBalances(year: number, scope: BalanceScope = {}) {
    const today = this.now();
    const currentYear = today.getUTCFullYear();
    if (year > currentYear + 1) return;

    // Droit annuel fixe (types manuels) : connu d'avance, on peut donc poser
    // un congé sur l'année suivante (ex. congé maternité de janvier).
    await this.createManualBalances(year, scope);

    // Types calculés : les jours de l'année suivante ne sont pas encore acquis.
    if (year > currentYear) return;

    // Tous les types à solde : une entreprise peut personnaliser la méthode ou l'activation.
    const types = await this.prisma.leaveType.findMany({
      where: {
        tracksBalance: true,
        ...(scope.leaveTypeIds ? { id: { in: scope.leaveTypeIds } } : {}),
      },
    });
    if (types.length === 0) return;
    const settings = await this.companySettings(types.map((type) => type.id));

    const employees = (
      await this.prisma.employee.findMany({
        where: {
          status: EmployeeStatus.ACTIVE,
          ...(scope.employeeIds ? { id: { in: scope.employeeIds } } : {}),
        },
        select: {
          id: true,
          hiredAt: true,
          balanceStartDate: true,
          companyId: true,
        },
      })
    ).filter((employee) => startsBy(employee, year));
    if (employees.length === 0) return;

    const balances = await this.prisma.leaveBalance.findMany({
      where: {
        year: { in: [year - 1, year] },
        leaveTypeId: { in: types.map((type) => type.id) },
        employeeId: { in: employees.map((employee) => employee.id) },
      },
    });
    const key = (employeeId: string, typeId: string, y: number) =>
      `${employeeId}|${typeId}|${y}`;
    const byKey = new Map(
      balances.map((balance) => [
        key(balance.employeeId, balance.leaveTypeId, balance.year),
        balance,
      ]),
    );

    for (const storedType of types) {
      for (const employee of employees) {
        // Type propre à une entreprise : seulement ses employés.
        if (!typeAppliesTo(storedType, employee)) continue;
        const type = effectiveType(
          storedType,
          employee.companyId
            ? settings.get(settingKey(storedType.id, employee.companyId))
            : null,
        );
        if (!type.isActive || type.accrualMethod === LeaveAccrualMethod.MANUAL)
          continue;
        // Année précédente : ses jours acquis sont définitifs, ils servent au report.
        // Rien avant l'année d'initialisation des soldes : le solde initial couvre le reliquat.
        let previous = startsBy(employee, year - 1)
          ? (byKey.get(key(employee.id, type.id, year - 1)) ?? null)
          : null;
        if (previous) {
          const accruedDays = accruedDaysForYear(
            type,
            employee.hiredAt,
            year - 1,
            today,
            employee.balanceStartDate,
          );
          const entitledDays = roundDays(
            accruedDays +
              previous.carriedOverDays +
              (previous.openingDays ?? 0) +
              previous.adjustmentDays,
          );
          if (
            accruedDays !== previous.accruedDays ||
            entitledDays !== previous.entitledDays
          ) {
            previous = await this.prisma.leaveBalance.update({
              where: { id: previous.id },
              data: { accruedDays, entitledDays },
            });
          }
        }

        const accruedDays = accruedDaysForYear(
          type,
          employee.hiredAt,
          year,
          today,
          employee.balanceStartDate,
        );
        const carried = carriedOverDays(type, previous);
        const current = byKey.get(key(employee.id, type.id, year));
        const entitledDays = roundDays(
          accruedDays +
            carried +
            (current?.openingDays ?? 0) +
            (current?.adjustmentDays ?? 0),
        );

        if (!current) {
          try {
            await this.prisma.leaveBalance.create({
              data: {
                employeeId: employee.id,
                leaveTypeId: type.id,
                year,
                accruedDays,
                carriedOverDays: carried,
                entitledDays,
              },
            });
          } catch (error) {
            // Créé en parallèle par une autre requête : rien à faire.
            if (!(
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === 'P2002'
            )) {
              throw error;
            }
          }
        } else if (
          accruedDays !== current.accruedDays ||
          carried !== current.carriedOverDays ||
          entitledDays !== current.entitledDays
        ) {
          await this.prisma.leaveBalance.update({
            where: { id: current.id },
            data: { accruedDays, carriedOverDays: carried, entitledDays },
          });
        }
      }
    }
  }

  /** Mes demandes, avec l'étape où chacune en est. */
  async myRequests(actor: AuthenticatedUser) {
    const employee = await this.employeeForUser(actor.id);
    const requests = await this.prisma.leaveRequest.findMany({
      where: { employeeId: employee.id },
      include: requestInclude,
      orderBy: { createdAt: 'desc' },
    });
    return requests.map((request) => this.withApproval(request, actor));
  }

  /** Toutes les demandes (RH), avec l'état du circuit et le droit de décider. */
  async listRequests(actor: AuthenticatedUser) {
    const scope = employeeScopeWhere(
      scopeFor(actor, 'leave.all.read'),
      actor.id,
    );
    const requests = await this.prisma.leaveRequest.findMany({
      where: scope ? { employee: { is: scope } } : undefined,
      include: requestInclude,
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    });
    return requests.map((request) => this.withApproval(request, actor));
  }

  /** Demandes en attente dont l'étape en cours revient à ce valideur (chef d'équipe, manager…). */
  async requestsToApprove(actor: AuthenticatedUser) {
    const requests = await this.prisma.leaveRequest.findMany({
      where: { status: LeaveRequestStatus.PENDING },
      include: requestInclude,
      orderBy: { createdAt: 'asc' },
    });
    return requests
      .map((request) => this.withApproval(request, actor))
      .filter((request) => request.canDecide);
  }

  private withApproval<
    T extends {
      status: LeaveRequestStatus;
      approvalSteps: ApprovalStepState[];
      employee: { userId: string | null };
    },
  >(request: T, actor: AuthenticatedUser) {
    const steps = this.workflows.stepsOf(request);
    const step =
      request.status === LeaveRequestStatus.PENDING
        ? steps[currentStepIndex(steps)]
        : undefined;
    return {
      ...request,
      approvalSteps: steps,
      currentStepLabel: step ? stepLabel(step) : null,
      canDecide: canActOnStep(
        step,
        actor,
        request.employee.userId ?? '',
        'leave.manage',
        request.employee,
      ),
    };
  }

  /**
   * Durée d'une demande avant envoi : jours travaillés selon l'horaire de l'entreprise
   * de l'employé connecté (ses jours de repos), hors jours fériés.
   */
  async estimateRequest(
    userId: string,
    startDate: string,
    endDate: string,
    leaveTypeId?: string,
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true, status: true, companyId: true },
    });
    const hasEmployee = employee?.status === EmployeeStatus.ACTIVE;
    const start = this.parseDate(startDate);
    const end = this.parseDate(endDate);
    const days =
      end < start
        ? 0
        : await this.workCalendar.countWorkingDays(
            start,
            end,
            hasEmployee ? employee.companyId : null,
            hasEmployee ? employee.id : null,
          );
    // Solde du type choisi (null : type non déduit d'un solde, ou pas de fiche employé).
    let availableDays: number | null = null;
    let overBalanceDays = 0;
    if (hasEmployee && leaveTypeId && days > 0) {
      const leaveType = await this.prisma.leaveType.findUnique({
        where: { id: leaveTypeId },
        select: { id: true, tracksBalance: true },
      });
      if (leaveType?.tracksBalance) {
        const check = await this.balanceCheck(
          employee.id,
          leaveType.id,
          start,
          end,
          employee.companyId,
        );
        availableDays = check.availableDays;
        overBalanceDays = check.overBalanceDays;
      }
    }
    return { days, hasEmployee, availableDays, overBalanceDays };
  }

  async createRequest(userId: string, dto: CreateLeaveRequestDto) {
    const employee = await this.employeeForUser(userId);
    const storedType = await this.prisma.leaveType.findUnique({
      where: { id: dto.leaveTypeId },
    });
    // Règle de l'entreprise de l'employé (nom, activation… personnalisés).
    const leaveType = storedType
      ? await this.typeForCompany(storedType, employee.companyId)
      : null;
    if (!leaveType || !leaveType.isActive) {
      throw new NotFoundException('Type de congé introuvable ou désactivé.');
    }
    if (leaveType.companyId && leaveType.companyId !== employee.companyId) {
      throw new BadRequestException(
        'Ce type de congé n’est pas proposé dans votre entreprise.',
      );
    }

    const startDate = this.parseDate(dto.startDate);
    const endDate = this.parseDate(dto.endDate);
    if (endDate < startDate) {
      throw new BadRequestException(
        'La date de fin doit être postérieure ou égale à la date de début.',
      );
    }
    // Jours travaillés selon le plan d'horaire, hors jours fériés (section Configuration).
    const requestedDays = await this.workCalendar.countWorkingDays(
      startDate,
      endDate,
      employee.companyId,
      employee.id,
    );
    if (requestedDays < 1) {
      throw new BadRequestException(
        'La période choisie ne contient aucun jour travaillé (week-end ou jours fériés).',
      );
    }

    const overlap = await this.prisma.leaveRequest.findFirst({
      where: {
        employeeId: employee.id,
        status: {
          in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED],
        },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        status: true,
        leaveType: { select: { name: true } },
      },
    });
    if (overlap) {
      // La demande existante est renvoyée pour que l'écran propose un lien vers elle.
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message:
          'Cette période chevauche une demande déjà en attente ou approuvée.',
        conflictingRequest: {
          id: overlap.id,
          startDate: overlap.startDate,
          endDate: overlap.endDate,
          status: overlap.status,
          leaveTypeName: overlap.leaveType.name,
        },
      });
    }

    // Dépassement du solde : la demande part quand même, avec une alerte pour les valideurs.
    const overBalanceDays = leaveType.tracksBalance
      ? (
          await this.balanceCheck(
            employee.id,
            leaveType.id,
            startDate,
            endDate,
            employee.companyId,
          )
        ).overBalanceDays
      : 0;

    // Circuit de validation (Configuration › Workflows), figé pour cette demande.
    const approvalSteps = await this.workflows.startFlow(
      WorkflowRequestType.LEAVE,
      leaveType.code,
      userId,
    );
    const firstStep = currentStepIndex(approvalSteps);

    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.create({
        data: {
          employeeId: employee.id,
          leaveTypeId: leaveType.id,
          startDate,
          endDate,
          requestedDays,
          overBalanceDays,
          reason: dto.reason.trim(),
          approvalSteps,
          currentStep: firstStep,
        },
        include: requestInclude,
      });
      await this.workflows.notifyApprovers(
        transaction,
        approvalSteps[firstStep],
        {
          type: NotificationType.LEAVE_REQUEST_SUBMITTED,
          title: 'Nouvelle demande de congé',
          message: `${request.employee.firstName} ${request.employee.lastName} a soumis une demande de ${request.leaveType.name} : à vous de la valider.${
            overBalanceDays > 0
              ? ` Attention : elle dépasse son solde de ${overBalanceDays.toLocaleString('fr-FR')} j.`
              : ''
          }`,
          entityId: request.id,
        },
        request.employee,
      );
      return request;
    });
  }

  /**
   * Décision du valideur de l'étape en cours : un refus clôt la demande, un accord
   * passe à l'étape suivante ; le solde n'est débité qu'au dernier accord.
   */
  async decideRequest(
    requestId: string,
    actor: AuthenticatedUser,
    dto: ReviewLeaveRequestDto,
  ) {
    const reviewerId = actor.id;
    if (dto.decision === LeaveDecision.APPROVE) {
      const pending = await this.prisma.leaveRequest.findUnique({
        where: { id: requestId },
        select: {
          employeeId: true,
          leaveTypeId: true,
          startDate: true,
          endDate: true,
        },
      });
      if (pending) {
        for (const bucket of await this.dayBuckets(
          pending.startDate,
          pending.endDate,
          await this.companyOf(pending.employeeId),
          pending.employeeId,
        )) {
          await this.syncAccruedBalances(bucket.year, {
            employeeIds: [pending.employeeId],
            leaveTypeIds: [pending.leaveTypeId],
          });
        }
      }
    }
    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.findUnique({
        where: { id: requestId },
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              ...placementSelect,
            },
          },
          leaveType: { select: { tracksBalance: true, name: true } },
        },
      });
      if (!request) {
        throw new NotFoundException('Leave request not found');
      }
      if (request.status !== LeaveRequestStatus.PENDING) {
        throw new ConflictException('Only pending requests can be reviewed');
      }
      if (request.employee.userId === reviewerId) {
        throw new ForbiddenException(
          'Vous ne pouvez pas valider votre propre demande.',
        );
      }

      const steps = this.workflows.stepsOf(request);
      const stepIndex = currentStepIndex(steps);
      if (
        !canActOnStep(
          steps[stepIndex],
          actor,
          request.employee.userId ?? '',
          'leave.manage',
          request.employee,
        )
      ) {
        throw new ForbiddenException(
          `Cette étape revient à : ${steps[stepIndex] ? stepLabel(steps[stepIndex]) : 'personne'}.`,
        );
      }
      const note = dto.reviewerNote?.trim() || null;
      const result = applyDecision(
        steps,
        reviewerId,
        dto.decision === LeaveDecision.APPROVE,
        note,
      );

      // Accord intermédiaire : la demande reste en attente, l'étape suivante est prévenue.
      if (!result.outcome && result.next) {
        const moved = await transaction.leaveRequest.updateMany({
          where: {
            id: requestId,
            status: LeaveRequestStatus.PENDING,
            currentStep: request.currentStep,
          },
          data: {
            approvalSteps: result.steps,
            currentStep: currentStepIndex(result.steps),
          },
        });
        if (moved.count !== 1) {
          throw new ConflictException(
            'This request was already reviewed; reload and try again',
          );
        }
        await this.workflows.notifyApprovers(
          transaction,
          result.next,
          {
            type: NotificationType.LEAVE_REQUEST_SUBMITTED,
            title: 'Demande de congé à valider',
            message: `${request.leaveType.name} : validée à l’étape précédente, à vous de décider.`,
            entityId: requestId,
          },
          request.employee,
        );
        return transaction.leaveRequest.findUniqueOrThrow({
          where: { id: requestId },
          include: requestInclude,
        });
      }

      if (
        dto.decision === LeaveDecision.APPROVE &&
        request.leaveType.tracksBalance
      ) {
        await this.consumeBalance(
          transaction,
          request.employeeId,
          request.leaveTypeId,
          await this.dayBuckets(
            request.startDate,
            request.endDate,
            await this.companyOf(request.employeeId),
            request.employeeId,
          ),
        );
      }

      // Congé approuvé : ses binômes d'intérim actifs sont retenus sur la demande et prévenus.
      const interims =
        dto.decision === LeaveDecision.APPROVE
          ? await this.activeInterimsOf(transaction, request.employeeId)
          : [];
      const interimNames = interims.map(
        (interim) => `${interim.firstName} ${interim.lastName}`,
      );

      const updated = await transaction.leaveRequest.updateMany({
        where: { id: requestId, status: LeaveRequestStatus.PENDING },
        data: {
          ...(interims.length
            ? { interimEmployeeIds: interims.map((interim) => interim.id) }
            : {}),
          status:
            dto.decision === LeaveDecision.APPROVE
              ? LeaveRequestStatus.APPROVED
              : LeaveRequestStatus.REJECTED,
          reviewerId,
          reviewerNote: note,
          reviewedAt: new Date(),
          approvalSteps: result.steps,
          currentStep: steps.length,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This request was already reviewed; reload and try again',
        );
      }

      const reviewedRequest = await transaction.leaveRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: requestInclude,
      });
      await this.notifications.notifyUser(
        transaction,
        request.employee.userId,
        {
          type: NotificationType.LEAVE_REQUEST_DECIDED,
          title:
            dto.decision === LeaveDecision.APPROVE
              ? 'Demande de congé approuvée'
              : 'Demande de congé refusée',
          message: `${request.leaveType.name} : votre demande a été ${
            dto.decision === LeaveDecision.APPROVE ? 'approuvée' : 'refusée'
          }.${
            interims.length
              ? ` ${interims.length > 1 ? 'Intérimaires' : 'Intérimaire'} pendant votre absence : ${joinNames(interimNames)}.`
              : ''
          }`,
          entityId: requestId,
        },
      );
      if (interims.length) {
        const workingDates = await this.workCalendar.workingDates(
          request.startDate,
          request.endDate,
          await this.companyOf(request.employeeId),
          request.employeeId,
        );
        for (const [index, interim] of interims.entries()) {
          const notice = interimAssignedNotice({
            absentName: `${request.employee.firstName} ${request.employee.lastName}`,
            leaveTypeName: request.leaveType.name,
            startDate: request.startDate,
            endDate: request.endDate,
            workingDates,
            // Les autres binômes qui couvrent aussi ce congé.
            coInterims: interimNames.filter((_name, other) => other !== index),
          });
          await this.notifications.notifyUser(transaction, interim.userId, {
            type: NotificationType.LEAVE_INTERIM_ASSIGNED,
            ...notice,
            entityId: requestId,
          });
        }
      }
      return reviewedRequest;
    });
  }

  async cancelRequest(requestId: string, userId: string, reason?: string) {
    return this.prisma.$transaction(async (transaction) => {
      const request = await transaction.leaveRequest.findUnique({
        where: { id: requestId },
        include: {
          employee: {
            select: { userId: true, firstName: true, lastName: true },
          },
          leaveType: { select: { tracksBalance: true, name: true } },
        },
      });
      if (!request) {
        throw new NotFoundException('Leave request not found');
      }
      if (request.employee.userId !== userId) {
        throw new ForbiddenException('You can only cancel your own requests');
      }
      if (
        request.status !== LeaveRequestStatus.PENDING &&
        request.status !== LeaveRequestStatus.APPROVED
      ) {
        throw new ConflictException(
          'Only pending or approved requests can be cancelled',
        );
      }

      if (
        request.status === LeaveRequestStatus.APPROVED &&
        request.leaveType.tracksBalance
      ) {
        await this.refundBalance(
          transaction,
          request.employeeId,
          request.leaveTypeId,
          await this.dayBuckets(
            request.startDate,
            request.endDate,
            await this.companyOf(request.employeeId),
            request.employeeId,
          ),
        );
      }

      const updated = await transaction.leaveRequest.updateMany({
        where: { id: requestId, status: request.status },
        data: { status: LeaveRequestStatus.CANCELLED },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This request changed while being cancelled; reload and try again',
        );
      }
      await this.notifyCancellation(transaction, request, userId, reason);
      return transaction.leaveRequest.findUniqueOrThrow({
        where: { id: requestId },
        include: requestInclude,
      });
    });
  }

  /**
   * Prévient les responsables de la demande annulée : ceux qui l'ont déjà validée,
   * et les valideurs de l'étape en cours (chef d'équipe, manager, RH…), sans doublon.
   */
  private async notifyCancellation(
    transaction: Prisma.TransactionClient,
    request: {
      id: string;
      status: LeaveRequestStatus;
      startDate: Date;
      endDate: Date;
      approvalSteps?: ApprovalStepState[] | null;
      interimEmployeeIds?: string[] | null;
      /** Ancien format (un seul intérimaire). */
      interimEmployeeId?: string | null;
      employee: { firstName: string; lastName: string };
      leaveType: { name: string };
    },
    requesterUserId: string,
    reason?: string,
  ): Promise<void> {
    const steps = this.workflows.stepsOf(request);
    const current = currentStepIndex(steps);
    const reached =
      request.status === LeaveRequestStatus.APPROVED || current < 0
        ? steps
        : steps.slice(0, current + 1);
    const users = new Set<string>();
    const roles = new Set<string>();
    for (const step of reached) {
      if (step.status === ApprovalStepStatus.SKIPPED) continue;
      const userOfStep =
        step.status === ApprovalStepStatus.APPROVED && step.decidedById
          ? step.decidedById
          : step.approverUserId;
      if (userOfStep) {
        users.add(userOfStep);
      } else {
        roles.add(groupRoleCode(step));
      }
    }
    users.delete(requesterUserId);
    if (!users.size && !roles.size) roles.add('HR_MANAGER');

    const day = (date: Date) =>
      date.toISOString().slice(0, 10).split('-').reverse().join('/');
    const period =
      day(request.startDate) === day(request.endDate)
        ? `le ${day(request.startDate)}`
        : `du ${day(request.startDate)} au ${day(request.endDate)}`;
    const trimmed = reason?.trim();
    const notification = {
      type: NotificationType.LEAVE_REQUEST_CANCELLED,
      title: 'Demande de congé annulée',
      message: `${request.employee.firstName} ${request.employee.lastName} a annulé sa demande de ${request.leaveType.name} ${period}${
        request.status === LeaveRequestStatus.APPROVED
          ? ' (elle était approuvée)'
          : ''
      }.${trimmed ? ` Motif : ${trimmed}` : ''}`,
      entityId: request.id,
    };
    for (const role of roles) {
      await this.notifications.notifyRole(transaction, role, notification);
    }
    for (const user of users) {
      await this.notifications.notifyUser(transaction, user, notification);
    }

    // Congé approuvé annulé : les intérimaires prévenus à l'approbation n'ont plus à remplacer.
    const interimIds = [
      ...new Set([
        ...(request.interimEmployeeIds ?? []),
        ...(request.interimEmployeeId ? [request.interimEmployeeId] : []),
      ]),
    ];
    if (request.status === LeaveRequestStatus.APPROVED && interimIds.length) {
      const interims = await transaction.employee.findMany({
        where: { id: { in: interimIds }, status: EmployeeStatus.ACTIVE },
        select: { userId: true },
      });
      const notice = interimCancelledNotice({
        absentName: `${request.employee.firstName} ${request.employee.lastName}`,
        leaveTypeName: request.leaveType.name,
        startDate: request.startDate,
        endDate: request.endDate,
      });
      for (const { userId } of interims) {
        if (!userId || userId === requesterUserId) continue;
        await this.notifications.notifyUser(transaction, userId, {
          type: NotificationType.LEAVE_REQUEST_CANCELLED,
          ...notice,
          entityId: request.id,
        });
      }
    }
  }

  /** Binômes d'intérim actifs de l'employé (relation réciproque), triés par nom. */
  private async activeInterimsOf(
    transaction: Prisma.TransactionClient,
    employeeId: string,
  ) {
    const links = await transaction.interimLink.findMany({
      where: interimLinksOf(employeeId),
      select: { employeeAId: true, employeeBId: true },
    });
    const ids = partnerIdsOf(employeeId, links);
    if (ids.length === 0) return [];
    return transaction.employee.findMany({
      where: { id: { in: ids }, status: EmployeeStatus.ACTIVE },
      select: { id: true, userId: true, firstName: true, lastName: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
  }

  /** Congés validés du mois : les siens, plus ceux de son périmètre avec « leave.all.read ». */
  async calendar(user: AuthenticatedUser, year: number, month: number) {
    const userId = user.id;
    const canManage = user.permissions.includes('leave.all.read');
    this.validateYear(year);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Month must be between 1 and 12');
    }
    const startDate = new Date(Date.UTC(year, month - 1, 1));
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
    const employee = canManage ? null : await this.employeeForUser(userId);
    const scope = canManage
      ? employeeScopeWhere(scopeFor(user, 'leave.all.read'), userId)
      : undefined;
    return this.prisma.leaveRequest.findMany({
      where: {
        status: LeaveRequestStatus.APPROVED,
        startDate: { lte: endDate },
        endDate: { gte: startDate },
        ...(employee ? { employeeId: employee.id } : {}),
        ...(scope ? { employee: { is: scope } } : {}),
      },
      include: {
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
          },
        },
        leaveType: {
          select: { id: true, code: true, name: true, isPaid: true },
        },
      },
      orderBy: [{ startDate: 'asc' }, { employee: { lastName: 'asc' } }],
    });
  }

  private async employeeForUser(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
    });
    if (!employee || employee.status !== EmployeeStatus.ACTIVE) {
      throw new ForbiddenException(
        'Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas demander de congé. Connectez-vous avec le compte de l’employé.',
      );
    }
    return employee;
  }

  private async requireEmployee(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, status: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (employee.status !== EmployeeStatus.ACTIVE) {
      throw new BadRequestException(
        'Balances can only be assigned to active employees',
      );
    }
    return employee;
  }

  /**
   * Solde disponible sur les années de la période et jours qui le dépassent
   * (soldes mis à jour au préalable, y compris le droit fixe de l'année suivante).
   */
  private async balanceCheck(
    employeeId: string,
    leaveTypeId: string,
    startDate: Date,
    endDate: Date,
    companyId: string | null,
  ): Promise<{ availableDays: number; overBalanceDays: number }> {
    const buckets = await this.dayBuckets(
      startDate,
      endDate,
      companyId,
      employeeId,
    );
    let availableDays = 0;
    let overBalanceDays = 0;
    for (const bucket of buckets) {
      await this.syncAccruedBalances(bucket.year, {
        employeeIds: [employeeId],
        leaveTypeIds: [leaveTypeId],
      });
      const balance = await this.prisma.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
          },
        },
      });
      const available = balance
        ? roundDays(balance.entitledDays - balance.usedDays)
        : 0;
      availableDays += Math.max(0, available);
      overBalanceDays += Math.max(0, bucket.days - Math.max(0, available));
    }
    return {
      availableDays: roundDays(availableDays),
      overBalanceDays: roundDays(overBalanceDays),
    };
  }

  private async consumeBalance(
    transaction: Prisma.TransactionClient,
    employeeId: string,
    leaveTypeId: string,
    buckets: DayBucket[],
  ): Promise<void> {
    for (const bucket of buckets) {
      const balance = await transaction.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
          },
        },
      });
      // Approuvée par le valideur même au-delà du solde : le solde peut devenir négatif.
      if (!balance) {
        await transaction.leaveBalance.create({
          data: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
            entitledDays: 0,
            usedDays: bucket.days,
          },
        });
        continue;
      }
      const updated = await transaction.leaveBalance.updateMany({
        where: { id: balance.id, usedDays: balance.usedDays },
        data: { usedDays: { increment: bucket.days } },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'The leave balance changed concurrently; retry the approval',
        );
      }
    }
  }

  private async refundBalance(
    transaction: Prisma.TransactionClient,
    employeeId: string,
    leaveTypeId: string,
    buckets: DayBucket[],
  ): Promise<void> {
    for (const bucket of buckets) {
      const balance = await transaction.leaveBalance.findUnique({
        where: {
          employeeId_leaveTypeId_year: {
            employeeId,
            leaveTypeId,
            year: bucket.year,
          },
        },
      });
      if (!balance) {
        throw new ConflictException(
          `The leave balance for ${bucket.year} no longer exists`,
        );
      }
      const updated = await transaction.leaveBalance.updateMany({
        where: { id: balance.id, usedDays: { gte: bucket.days } },
        data: { usedDays: { decrement: bucket.days } },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          `The leave balance for ${bucket.year} cannot be refunded`,
        );
      }
    }
  }

  /**
   * Types manuels avec un droit annuel saisi (accrualDays) : chaque employé actif reçoit
   * ce nombre de jours pour l'année, s'il n'a pas encore de solde. Les soldes existants
   * (saisis ou corrigés dans « Soldes ») ne sont jamais modifiés.
   */
  private async createManualBalances(year: number, scope: BalanceScope) {
    const types = await this.prisma.leaveType.findMany({
      where: {
        tracksBalance: true,
        ...(scope.leaveTypeIds ? { id: { in: scope.leaveTypeIds } } : {}),
      },
      select: {
        id: true,
        isActive: true,
        accrualMethod: true,
        accrualDays: true,
        companyId: true,
      },
    });
    if (types.length === 0) return;
    const settings = await this.companySettings(types.map((type) => type.id));
    const employees = await this.prisma.employee.findMany({
      where: {
        status: EmployeeStatus.ACTIVE,
        ...(scope.employeeIds ? { id: { in: scope.employeeIds } } : {}),
      },
      select: {
        id: true,
        hiredAt: true,
        balanceStartDate: true,
        companyId: true,
      },
    });
    const eligible = employees.filter((employee) => startsBy(employee, year));
    if (eligible.length === 0) return;
    const existing = await this.prisma.leaveBalance.findMany({
      where: {
        year,
        leaveTypeId: { in: types.map((type) => type.id) },
        employeeId: { in: eligible.map((employee) => employee.id) },
      },
      select: { employeeId: true, leaveTypeId: true },
    });
    const has = new Set(
      existing.map((balance) => `${balance.employeeId}|${balance.leaveTypeId}`),
    );
    for (const storedType of types) {
      for (const employee of eligible) {
        if (!typeAppliesTo(storedType, employee)) continue;
        const type = effectiveType(
          storedType,
          employee.companyId
            ? settings.get(settingKey(storedType.id, employee.companyId))
            : null,
        );
        if (
          !type.isActive ||
          type.accrualMethod !== LeaveAccrualMethod.MANUAL ||
          !(type.accrualDays > 0)
        )
          continue;
        if (has.has(`${employee.id}|${type.id}`)) continue;
        const days = roundDays(type.accrualDays);
        try {
          await this.prisma.leaveBalance.create({
            data: {
              employeeId: employee.id,
              leaveTypeId: type.id,
              year,
              entitledDays: days,
              adjustmentDays: days,
            },
          });
        } catch (error) {
          // Créé en parallèle : rien à faire.
          if (!(
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          )) {
            throw error;
          }
        }
      }
    }
  }

  /**
   * Passage manuel → automatique : le calcul remplace les droits saisis à la main
   * (ajustements remis à 0 à partir de l'année en cours).
   * Passage automatique → manuel : le droit actuel est figé et devient manuel.
   */
  private async onAccrualMethodChange(
    leaveTypeId: string,
    previous: LeaveAccrualMethod,
    next: LeaveAccrualMethod,
    /** Personnalisation d'une entreprise : seulement les soldes de ses employés. */
    only?: { companyId: string },
  ): Promise<void> {
    const wasManual = previous === LeaveAccrualMethod.MANUAL;
    const isManual = next === LeaveAccrualMethod.MANUAL;
    if (wasManual === isManual) return;

    const year = this.now().getUTCFullYear();
    const employeeFilter = only
      ? { employee: { is: { companyId: only.companyId } } }
      : {};
    if (wasManual) {
      await this.prisma.leaveBalance.updateMany({
        where: { leaveTypeId, year: { gte: year }, ...employeeFilter },
        data: { adjustmentDays: 0 },
      });
      return;
    }
    const balances = await this.prisma.leaveBalance.findMany({
      where: { leaveTypeId, year: { gte: year }, ...employeeFilter },
      select: { id: true, entitledDays: true, openingDays: true },
    });
    for (const balance of balances) {
      // Le solde initial reste à part : seul le reste du droit devient un ajustement.
      await this.prisma.leaveBalance.update({
        where: { id: balance.id },
        data: {
          accruedDays: 0,
          carriedOverDays: 0,
          adjustmentDays: roundDays(
            balance.entitledDays - (balance.openingDays ?? 0),
          ),
        },
      });
    }
  }

  /** Horloge (remplaçable dans les tests). */
  protected now(): Date {
    return new Date();
  }

  private assertAccrualRule(rule: AccrualFields): void {
    this.assertDeadline(rule);
    if (rule.accrualMethod === LeaveAccrualMethod.MANUAL) {
      // Droit annuel par défaut (facultatif, 0 = saisi employé par employé).
      if (rule.accrualDays < 0 || rule.accrualDays > 366) {
        throw new BadRequestException(
          'Le droit annuel doit être compris entre 0 et 366 jours.',
        );
      }
      return;
    }
    if (!rule.tracksBalance) {
      throw new BadRequestException(
        "Un calcul automatique nécessite un type déduit d'un solde.",
      );
    }
    if (!(rule.accrualDays > 0)) {
      throw new BadRequestException(
        'Indiquez le nombre de jours acquis (supérieur à 0).',
      );
    }
    if (
      rule.accrualMethod === LeaveAccrualMethod.MONTHLY &&
      rule.accrualDays > 31
    ) {
      throw new BadRequestException(
        'Un calcul mensuel ne peut pas dépasser 31 jours par mois.',
      );
    }
  }

  /** Date limite du solde : jour et mois ensemble, date existante, type à solde ; rappel lié. */
  private assertDeadline(rule: AccrualFields): void {
    const day = rule.balanceDeadlineDay ?? null;
    const month = rule.balanceDeadlineMonth ?? null;
    if ((day === null) !== (month === null)) {
      throw new BadRequestException(
        'Indiquez le jour et le mois de la date limite.',
      );
    }
    if (day !== null && month !== null) {
      if (!rule.tracksBalance) {
        throw new BadRequestException(
          "Une date limite ne s'applique qu'à un type déduit d'un solde.",
        );
      }
      // 29 février accepté (ramené au 28 les années non bissextiles).
      if (day > new Date(Date.UTC(2024, month, 0)).getUTCDate()) {
        throw new BadRequestException("Cette date limite n'existe pas.");
      }
    }
    if ((rule.reminderDaysBefore ?? null) !== null && day === null) {
      throw new BadRequestException(
        'Un rappel automatique nécessite une date limite.',
      );
    }
  }

  private parseDate(value: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid leave date');
    }
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
  }

  /** Entreprise de l'employé : ses horaires (jours de repos) servent au décompte. */
  private async companyOf(employeeId: string): Promise<string | null> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { companyId: true },
    });
    return employee?.companyId ?? null;
  }

  private async dayBuckets(
    startDate: Date,
    endDate: Date,
    companyId: string | null,
    /** Son horaire spécifique, s'il en a un, remplace celui de l'entreprise. */
    employeeId?: string,
  ): Promise<DayBucket[]> {
    const buckets: DayBucket[] = [];
    let segmentStart = startDate;
    while (segmentStart <= endDate) {
      const year = segmentStart.getUTCFullYear();
      const nextYear = new Date(Date.UTC(year + 1, 0, 1));
      const segmentEnd = new Date(
        Math.min(endDate.getTime(), nextYear.getTime() - DAY_MS),
      );
      const days = await this.workCalendar.countWorkingDays(
        segmentStart,
        segmentEnd,
        companyId,
        employeeId,
      );
      if (days > 0) {
        buckets.push({ year, days });
      }
      segmentStart = new Date(segmentEnd.getTime() + DAY_MS);
    }
    return buckets;
  }

  private validateYear(year: number): void {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('Year must be between 2000 and 2100');
    }
  }
}
