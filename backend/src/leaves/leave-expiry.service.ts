import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  EmployeeStatus,
  LeaveRequestStatus,
  LeaveType,
  LeaveTypeCompanySetting,
  NotificationType,
  Prisma,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RemindBalanceDto } from './dto/leave.dto';
import { roundDays } from './leave-accrual';
import { LeavesService } from './leaves.service';
import { effectiveType, sameDeadline } from './leave-type-overrides';

/**
 * Échéance appliquée à un groupe d'employés : la règle commune d'un type (moins les
 * entreprises qui ont leur propre échéance), ou la personnalisation d'une entreprise.
 */
interface DeadlineVariant {
  type: LeaveType;
  companyId: string | null;
  companyName: string | null;
  setting: LeaveTypeCompanySetting | null;
  employees: Prisma.EmployeeWhereInput;
}

function andWhere(
  ...parts: (Prisma.EmployeeWhereInput | undefined)[]
): Prisma.EmployeeWhereInput | undefined {
  const defined = parts.filter(
    (part): part is Prisma.EmployeeWhereInput =>
      !!part && Object.keys(part).length > 0,
  );
  if (defined.length === 0) return undefined;
  return defined.length === 1 ? defined[0] : { AND: defined };
}

const DAY_MS = 24 * 60 * 60 * 1000;

type DeadlineFields = Pick<
  LeaveType,
  'balanceDeadlineDay' | 'balanceDeadlineMonth'
>;

/** Date limite du solde de l'année (29 février ramené au 28 les années non bissextiles). */
export function deadlineFor(type: DeadlineFields, year: number): Date | null {
  const day = type.balanceDeadlineDay;
  const month = type.balanceDeadlineMonth;
  if (!day || !month) return null;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(day, last)));
}

function startOfDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

function frenchDate(date: Date): string {
  return date.toISOString().slice(0, 10).split('-').reverse().join('/');
}

function daysLabel(days: number): string {
  return `${days.toLocaleString('fr-FR')} j`;
}

/** Un type à échéance, vu par les RH. */
export interface ExpiryTypeView {
  id: string;
  /** Entreprise à échéance propre (personnalisation) ; null = règle commune. */
  companyId: string | null;
  companyName: string | null;
  code: string;
  name: string;
  deadline: string;
  daysLeft: number;
  reminderDaysBefore: number | null;
  reminderFrom: string | null;
  /** UPCOMING : avant la période de rappel ; REMINDER : pendant ; PASSED : échéance dépassée. */
  status: 'UPCOMING' | 'REMINDER' | 'PASSED';
  hrAlertSent: boolean;
  employeesRemindedAt: Date | null;
  totalRemainingDays: number;
  employees: ExpiringBalance[];
}

/** Employé qui a encore des jours sur le solde d'un type à échéance. */
export interface ExpiringBalance {
  employeeId: string;
  employeeNumber: string;
  name: string;
  team: string | null;
  userId: string | null;
  /** Droit restant (droit − pris). */
  remainingDays: number;
  /** Jours déjà demandés, en attente de validation. */
  pendingDays: number;
  /** Jours restant à planifier (restant − en attente). */
  unplannedDays: number;
}

/**
 * Échéance des soldes : chaque type peut fixer une date limite d'utilisation du solde de
 * l'année et un rappel automatique. Les RH sont alertés au début de la période de rappel, puis
 * préviennent les employés concernés de leurs jours restants.
 */
@Injectable()
export class LeaveExpiryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LeaveExpiryService.name);
  private timer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly leaves: LeavesService,
  ) {}

  onModuleInit(): void {
    // Un passage peu après le démarrage, puis chaque jour à 8 h.
    this.schedule(15_000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  /** Types à échéance, avec les employés qui ont encore des jours à prendre. */
  async overview(
    year: number,
    now = new Date(),
    /** Périmètre du lecteur (organigramme) ; absent : tous les employés. */
    employees?: Prisma.EmployeeWhereInput,
  ) {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('Year must be between 2000 and 2100');
    }
    const today = startOfDay(now);
    const variants = (await this.deadlineVariants()).sort(
      (a, b) =>
        (deadlineFor(a.type, year)?.getTime() ?? 0) -
        (deadlineFor(b.type, year)?.getTime() ?? 0),
    );
    const result: ExpiryTypeView[] = [];
    for (const variant of variants) {
      const type = variant.type;
      const deadline = deadlineFor(type, year)!;
      const reminderFrom =
        type.reminderDaysBefore !== null &&
        type.reminderDaysBefore !== undefined
          ? new Date(deadline.getTime() - type.reminderDaysBefore * DAY_MS)
          : null;
      const rows = await this.expiringBalances(
        type,
        year,
        andWhere(variant.employees, employees),
      );
      result.push({
        id: type.id,
        companyId: variant.companyId,
        companyName: variant.companyName,
        code: type.code,
        name: type.name,
        deadline: deadline.toISOString().slice(0, 10),
        daysLeft: Math.round((deadline.getTime() - today.getTime()) / DAY_MS),
        reminderDaysBefore: type.reminderDaysBefore ?? null,
        reminderFrom: reminderFrom?.toISOString().slice(0, 10) ?? null,
        status:
          deadline < today
            ? 'PASSED'
            : reminderFrom && today >= reminderFrom
              ? 'REMINDER'
              : 'UPCOMING',
        hrAlertSent:
          (variant.setting
            ? variant.setting.reminderSentYear
            : type.reminderSentYear) === year,
        employeesRemindedAt:
          (variant.setting
            ? variant.setting.employeesRemindedAt
            : type.employeesRemindedAt) ?? null,
        totalRemainingDays: roundDays(
          rows.reduce((sum, row) => sum + row.remainingDays, 0),
        ),
        employees: rows,
      });
    }
    return { year, types: result };
  }

  /** Prévient les employés concernés (tous, ou ceux choisis) de leurs jours restants. */
  async remindEmployees(
    typeId: string,
    dto: RemindBalanceDto,
    now = new Date(),
    employees?: Prisma.EmployeeWhereInput,
  ) {
    const stored = await this.prisma.leaveType.findUnique({
      where: { id: typeId },
    });
    if (!stored) throw new NotFoundException('Leave type not found');
    const variant = (await this.deadlineVariants()).find(
      (item) =>
        item.type.id === typeId && item.companyId === (dto.companyId ?? null),
    );
    const type = variant?.type ?? stored;
    const year = now.getUTCFullYear();
    const deadline = variant ? deadlineFor(type, year) : null;
    if (!variant || !deadline) {
      throw new BadRequestException('This leave type has no balance deadline');
    }
    const chosen = dto.employeeIds?.length ? new Set(dto.employeeIds) : null;
    const rows = (
      await this.expiringBalances(
        type,
        year,
        andWhere(variant.employees, employees),
      )
    ).filter((row) => !chosen || chosen.has(row.employeeId));
    const withAccount = rows.filter((row) => row.userId);
    const note = dto.message?.trim();
    if (withAccount.length) {
      await this.prisma.notification.createMany({
        data: withAccount.map((row) => ({
          userId: row.userId!,
          type: NotificationType.LEAVE_BALANCE_REMINDER,
          title: 'Congés à planifier avant échéance',
          message: `Il vous reste ${daysLabel(row.remainingDays)} de ${type.name} à prendre avant le ${frenchDate(deadline)}${
            row.pendingDays > 0
              ? ` (dont ${daysLabel(row.pendingDays)} déjà demandés, en attente de validation)`
              : ''
          }. Pensez à les planifier.${note ? ` Message des RH : ${note}` : ''}`,
          entityId: type.id,
        })),
      });
    }
    if (variant.setting) {
      await this.prisma.leaveTypeCompanySetting.update({
        where: { id: variant.setting.id },
        data: { employeesRemindedAt: now },
      });
    } else {
      await this.prisma.leaveType.update({
        where: { id: type.id },
        data: { employeesRemindedAt: now },
      });
    }
    return {
      notified: withAccount.length,
      withoutAccount: rows.filter((row) => !row.userId).map((row) => row.name),
    };
  }

  /**
   * Alerte des RH au début de la période de rappel (une fois par an et par type) : combien
   * d'employés ont encore des jours avant l'échéance.
   */
  async alertHr(now = new Date()): Promise<number> {
    const today = startOfDay(now);
    const year = today.getUTCFullYear();
    let sent = 0;
    for (const variant of await this.deadlineVariants()) {
      const type = variant.type;
      const sentYear = variant.setting
        ? variant.setting.reminderSentYear
        : type.reminderSentYear;
      if (
        type.reminderDaysBefore === null ||
        type.reminderDaysBefore === undefined
      )
        continue;
      if (sentYear === year) continue;
      const deadline = deadlineFor(type, year)!;
      const reminderFrom = new Date(
        deadline.getTime() - type.reminderDaysBefore * DAY_MS,
      );
      if (today < reminderFrom || today > deadline) continue;

      // Réservation : une seule alerte même si deux passages se croisent.
      const notSentYet = [
        { reminderSentYear: null },
        { reminderSentYear: { isSet: false } },
        { reminderSentYear: { lt: year } },
        { reminderSentYear: { gt: year } },
      ];
      const claimed = variant.setting
        ? await this.prisma.leaveTypeCompanySetting.updateMany({
            where: { id: variant.setting.id, OR: notSentYet },
            data: { reminderSentYear: year },
          })
        : await this.prisma.leaveType.updateMany({
            where: { id: type.id, OR: notSentYet },
            data: { reminderSentYear: year },
          });
      if (claimed.count !== 1) continue;

      const rows = await this.expiringBalances(
        type,
        year,
        andWhere(variant.employees),
      );
      if (!rows.length) continue;
      const total = roundDays(
        rows.reduce((sum, row) => sum + row.remainingDays, 0),
      );
      const daysLeft = Math.round(
        (deadline.getTime() - today.getTime()) / DAY_MS,
      );
      await this.notifications.notifyRole(this.prisma, 'HR_MANAGER', {
        type: NotificationType.LEAVE_BALANCE_EXPIRING,
        title: 'Soldes de congés bientôt à échéance',
        message: `${type.name}${variant.companyName ? ` (${variant.companyName})` : ''} : échéance le ${frenchDate(deadline)} (dans ${daysLeft} j). ${rows.length} employé(s) ont encore ${daysLabel(total)} à prendre. Ouvrez « Soldes à échéance » pour leur envoyer un rappel.`,
        entityId: type.id,
      });
      sent += 1;
    }
    return sent;
  }

  /** Soldes de l'année avec des jours restants (employés actifs), du plus grand reliquat au plus petit. */
  async expiringBalances(
    type: Pick<LeaveType, 'id'>,
    year: number,
    employees?: Prisma.EmployeeWhereInput,
  ): Promise<ExpiringBalance[]> {
    await this.leaves.syncAccruedBalances(year, { leaveTypeIds: [type.id] });
    const [balances, pending] = await Promise.all([
      this.prisma.leaveBalance.findMany({
        where: {
          leaveTypeId: type.id,
          year,
          ...(employees ? { employee: { is: employees } } : {}),
        },
        include: {
          employee: {
            select: {
              id: true,
              employeeNumber: true,
              firstName: true,
              lastName: true,
              userId: true,
              status: true,
              team: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          leaveTypeId: type.id,
          status: LeaveRequestStatus.PENDING,
          startDate: {
            gte: new Date(Date.UTC(year, 0, 1)),
            lt: new Date(Date.UTC(year + 1, 0, 1)),
          },
        },
        select: { employeeId: true, requestedDays: true },
      }),
    ]);
    const pendingBy = new Map<string, number>();
    for (const request of pending) {
      pendingBy.set(
        request.employeeId,
        (pendingBy.get(request.employeeId) ?? 0) + request.requestedDays,
      );
    }
    return balances
      .filter((balance) => balance.employee.status === EmployeeStatus.ACTIVE)
      .map((balance) => {
        const remainingDays = roundDays(
          Math.max(0, balance.entitledDays - balance.usedDays),
        );
        const pendingDays = roundDays(
          Math.min(remainingDays, pendingBy.get(balance.employee.id) ?? 0),
        );
        return {
          employeeId: balance.employee.id,
          employeeNumber: balance.employee.employeeNumber,
          name: `${balance.employee.firstName} ${balance.employee.lastName}`.trim(),
          team: balance.employee.team?.name ?? null,
          userId: balance.employee.userId ?? null,
          remainingDays,
          pendingDays,
          unplannedDays: roundDays(remainingDays - pendingDays),
        };
      })
      .filter((row) => row.remainingDays > 0)
      .sort(
        (a, b) =>
          b.remainingDays - a.remainingDays || a.name.localeCompare(b.name),
      );
  }

  /**
   * Échéances en vigueur : pour chaque type, la règle commune, et à part chaque entreprise
   * qui a personnalisé son échéance ou son activation.
   */
  private async deadlineVariants(): Promise<DeadlineVariant[]> {
    const [types, settings] = await Promise.all([
      this.prisma.leaveType.findMany({ where: { tracksBalance: true } }),
      this.prisma.leaveTypeCompanySetting.findMany(),
    ]);
    const companyIds = [...new Set(settings.map((s) => s.companyId))];
    const companies = companyIds.length
      ? await this.prisma.company.findMany({
          where: { id: { in: companyIds } },
          select: { id: true, name: true },
        })
      : [];
    const nameOf = new Map(companies.map((c) => [c.id, c.name]));
    const hasDeadline = (type: LeaveType) =>
      type.isActive && deadlineFor(type, 2024) !== null;

    const variants: DeadlineVariant[] = [];
    for (const type of types) {
      const own = type.companyId
        ? []
        : settings
            .filter((setting) => setting.leaveTypeId === type.id)
            .filter(
              (setting) => !sameDeadline(effectiveType(type, setting), type),
            );
      if (hasDeadline(type)) {
        variants.push({
          type,
          companyId: null,
          companyName: null,
          setting: null,
          employees: own.length
            ? { NOT: { companyId: { in: own.map((s) => s.companyId) } } }
            : {},
        });
      }
      for (const setting of own) {
        const effective = effectiveType(type, setting);
        if (!hasDeadline(effective)) continue;
        variants.push({
          type: effective,
          companyId: setting.companyId,
          companyName: nameOf.get(setting.companyId) ?? null,
          setting,
          employees: { companyId: setting.companyId },
        });
      }
    }
    return variants;
  }

  private schedule(delay?: number): void {
    const now = new Date();
    const next = new Date(now);
    next.setHours(8, 0, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    this.timer = setTimeout(
      () => {
        void this.alertHr()
          .catch((error: unknown) =>
            this.logger.error(
              'Leave balance deadline alerts failed',
              error instanceof Error ? error.stack : String(error),
            ),
          )
          .finally(() => this.schedule());
      },
      delay ?? next.getTime() - now.getTime(),
    );
    this.timer.unref();
  }
}
