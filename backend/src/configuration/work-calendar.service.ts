import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeStatus, Prisma } from '@prisma/client';
import {
  formatHours,
  REGIME_LABELS,
  REGIME_MAX_WEEKLY_HOURS,
  weeklyMinutes,
  type WorkRegime,
} from './work-regimes';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateHolidayDto,
  SessionDto,
  UpdateHolidayDto,
  WorkScheduleDto,
} from './dto/configuration.dto';
import {
  WEEK_DAYS,
  countWorkingDays,
  isHoliday,
  isWorkingDay,
  schedulesForEmployee,
} from './working-calendar';

/** Entreprise d'un employé : la sienne, sinon celle de sa branche, son département ou son équipe. */
export function employeeCompany(employee: {
  companyId: string | null;
  branch?: { companyId: string } | null;
  department?: { companyId: string } | null;
  team?: { department?: { companyId: string } | null } | null;
}): string | null {
  return (
    employee.companyId ??
    employee.department?.companyId ??
    employee.team?.department?.companyId ??
    employee.branch?.companyId ??
    null
  );
}

/** Horaires généraux : sans entreprise (champ absent sur les anciens documents). */
const GENERAL_SCOPE: Prisma.WorkScheduleWhereInput = {
  OR: [{ companyId: null }, { companyId: { isSet: false } }],
};

/** Jours fériés qui s'appliquent à une entreprise : les généraux, plus les siens. */
export function holidaysForCompany(
  companyId?: string | null,
): Prisma.PublicHolidayWhereInput {
  return {
    OR: [
      { companyId: null },
      { companyId: { isSet: false } },
      ...(companyId ? [{ companyId }] : []),
    ],
  };
}

const DAY_LABELS: Record<string, string> = {
  MONDAY: 'lundi',
  TUESDAY: 'mardi',
  WEDNESDAY: 'mercredi',
  THURSDAY: 'jeudi',
  FRIDAY: 'vendredi',
  SATURDAY: 'samedi',
  SUNDAY: 'dimanche',
};

/** Jours fériés, plan d'horaire, et calcul des jours travaillés pour les congés. */
@Injectable()
export class WorkCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Jours travaillés ───────────────────────────────────────────────────────

  /**
   * Jours travaillés de la période (bornes incluses), hors jours fériés actifs, selon
   * l'horaire spécifique de l'employé s'il en a un, sinon les horaires de son entreprise
   * (sinon les horaires généraux).
   */
  async countWorkingDays(
    startDate: Date,
    endDate: Date,
    companyId?: string | null,
    employeeId?: string | null,
  ): Promise<number> {
    const { schedules, holidays } = await this.calendarOf(
      companyId,
      employeeId,
    );
    return countWorkingDays(startDate, endDate, schedules, holidays);
  }

  /**
   * Jours travaillés de la période (bornes incluses, minuit UTC), dans l'ordre : mêmes règles
   * que countWorkingDays (ex. les jours qu'un intérimaire doit couvrir).
   */
  async workingDates(
    startDate: Date,
    endDate: Date,
    companyId?: string | null,
    employeeId?: string | null,
  ): Promise<Date[]> {
    const { schedules, holidays } = await this.calendarOf(
      companyId,
      employeeId,
    );
    const dates: Date[] = [];
    for (
      let time = startDate.getTime();
      time <= endDate.getTime();
      time += 24 * 60 * 60 * 1000
    ) {
      const date = new Date(time);
      if (isWorkingDay(date, schedules, holidays)) dates.push(date);
    }
    return dates;
  }

  /** Horaires applicables (spécifique de l'employé, sinon de l'entreprise) et jours fériés. */
  private async calendarOf(
    companyId?: string | null,
    employeeId?: string | null,
  ) {
    const [schedules, holidays, employee] = await Promise.all([
      this.prisma.workSchedule.findMany({
        where: { isActive: true },
        select: {
          id: true,
          companyId: true,
          isStandard: true,
          isSpecific: true,
          startDate: true,
          endDate: true,
          workingDays: true,
          priority: true,
        },
      }),
      this.prisma.publicHoliday.findMany({
        where: { isActive: true, ...holidaysForCompany(companyId) },
        select: { date: true, isRecurring: true },
      }),
      employeeId
        ? this.prisma.employee.findUnique({
            where: { id: employeeId },
            select: { workScheduleId: true },
          })
        : null,
    ]);
    return {
      schedules: schedulesForEmployee(
        schedules,
        companyId,
        employee?.workScheduleId,
      ),
      holidays,
    };
  }

  // ─── Jours fériés ───────────────────────────────────────────────────────────

  listHolidays() {
    return this.prisma.publicHoliday.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  async createHoliday(dto: CreateHolidayDto) {
    const date = this.parseDate(dto.date);
    const companyId = dto.companyId || null;
    await this.assertCompany(companyId);
    await this.assertHolidayFree(date, dto.isRecurring, companyId);
    return this.prisma.publicHoliday.create({
      data: {
        name: dto.name,
        companyId,
        date,
        isRecurring: dto.isRecurring,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateHoliday(id: string, dto: UpdateHolidayDto) {
    const existing = await this.prisma.publicHoliday.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Jour férié introuvable.');
    }
    const date = dto.date ? this.parseDate(dto.date) : existing.date;
    const isRecurring = dto.isRecurring ?? existing.isRecurring;
    await this.assertHolidayFree(
      date,
      isRecurring,
      existing.companyId ?? null,
      id,
    );
    return this.prisma.publicHoliday.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        date,
        isRecurring,
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async deleteHoliday(id: string) {
    await this.findHoliday(id);
    await this.prisma.publicHoliday.delete({ where: { id } });
    return { id };
  }

  private async findHoliday(id: string) {
    const holiday = await this.prisma.publicHoliday.findUnique({
      where: { id },
    });
    if (!holiday) {
      throw new NotFoundException('Jour férié introuvable.');
    }
    return holiday;
  }

  /**
   * Un même jour ne peut pas être déclaré férié deux fois : ni dans la même portée,
   * ni pour une entreprise quand il l'est déjà pour toutes.
   */
  private async assertHolidayFree(
    date: Date,
    isRecurring: boolean,
    companyId: string | null,
    exceptId?: string,
  ) {
    const others = await this.prisma.publicHoliday.findMany({
      where: {
        ...(companyId
          ? holidaysForCompany(companyId)
          : { OR: [{ companyId: null }, { companyId: { isSet: false } }] }),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { name: true, date: true, isRecurring: true },
    });
    const clash = others.find((other) =>
      isRecurring
        ? other.isRecurring &&
          other.date.getUTCMonth() === date.getUTCMonth() &&
          other.date.getUTCDate() === date.getUTCDate()
        : isHoliday(date, [other]),
    );
    if (clash) {
      throw new ConflictException(
        `Ce jour est déjà férié : « ${clash.name} ».`,
      );
    }
  }

  // ─── Plan d'horaire ─────────────────────────────────────────────────────────

  /** Horaires, avec les employés de chaque horaire spécifique. */
  async listSchedules() {
    const schedules = await this.prisma.workSchedule.findMany({
      orderBy: { createdAt: 'desc' },
    });
    const specificIds = schedules
      .filter((schedule) => schedule.isSpecific)
      .map((schedule) => schedule.id);
    const employees = specificIds.length
      ? await this.prisma.employee.findMany({
          where: { workScheduleId: { in: specificIds } },
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
            workScheduleId: true,
          },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        })
      : [];
    return schedules.map((schedule) => {
      const members = schedule.isSpecific
        ? employees.filter((item) => item.workScheduleId === schedule.id)
        : [];
      return {
        ...schedule,
        employeeIds: members.map((item) => item.id),
        employees: members.map((item) => ({
          id: item.id,
          employeeNumber: item.employeeNumber,
          name: `${item.firstName} ${item.lastName}`.trim(),
        })),
      };
    });
  }

  /**
   * Organisation pour choisir les employés d'un horaire spécifique : entreprises > branches >
   * départements > équipes > employés actifs (avec leur horaire spécifique actuel).
   */
  async schedulePeople() {
    const [companies, branches, departments, teams, employees] =
      await Promise.all([
        this.prisma.company.findMany({
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.branch.findMany({
          select: { id: true, name: true, companyId: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.department.findMany({
          select: { id: true, name: true, branchId: true, companyId: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.team.findMany({
          select: { id: true, name: true, departmentId: true },
          orderBy: { name: 'asc' },
        }),
        this.prisma.employee.findMany({
          where: { status: EmployeeStatus.ACTIVE },
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
            companyId: true,
            branchId: true,
            departmentId: true,
            teamId: true,
            workScheduleId: true,
            branch: { select: { companyId: true } },
            department: { select: { companyId: true, branchId: true } },
            team: {
              select: {
                name: true,
                department: { select: { companyId: true } },
              },
            },
          },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        }),
      ]);
    return {
      companies,
      branches,
      departments: departments.map((item) => ({
        ...item,
        branchId: item.branchId ?? null,
      })),
      teams,
      employees: employees.map((employee) => ({
        id: employee.id,
        employeeNumber: employee.employeeNumber,
        name: `${employee.firstName} ${employee.lastName}`.trim(),
        group: employee.team?.name ?? null,
        companyId: employeeCompany(employee),
        branchId: employee.branchId ?? employee.department?.branchId ?? null,
        departmentId: employee.departmentId ?? null,
        teamId: employee.teamId ?? null,
        workScheduleId: employee.workScheduleId ?? null,
      })),
    };
  }

  listCompanies() {
    return this.prisma.company.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  async createSchedule(dto: WorkScheduleDto) {
    const data = this.scheduleData(dto);
    await this.assertCompany(data.companyId);
    const employeeIds = await this.scheduleEmployees(dto, data.companyId);
    return this.prisma.$transaction(async (tx) => {
      if (data.isStandard && data.isActive) {
        await this.deactivateOtherStandards(tx, data.companyId);
      }
      const schedule = await tx.workSchedule.create({ data });
      await this.assignEmployees(tx, schedule.id, employeeIds);
      return schedule;
    });
  }

  async updateSchedule(id: string, dto: WorkScheduleDto) {
    await this.findSchedule(id);
    const data = this.scheduleData(dto);
    await this.assertCompany(data.companyId);
    const employeeIds = await this.scheduleEmployees(dto, data.companyId);
    return this.prisma.$transaction(async (tx) => {
      if (data.isStandard && data.isActive) {
        await this.deactivateOtherStandards(tx, data.companyId, id);
      }
      const schedule = await tx.workSchedule.update({ where: { id }, data });
      await this.assignEmployees(tx, id, employeeIds);
      return schedule;
    });
  }

  /**
   * Employés d'un horaire spécifique (aucun pour les autres horaires) : ils existent et
   * appartiennent à son entreprise s'il en a une.
   */
  private async scheduleEmployees(
    dto: WorkScheduleDto,
    companyId: string | null,
  ): Promise<string[]> {
    if (!dto.isSpecific) return [];
    const ids = [...new Set(dto.employeeIds ?? [])];
    if (!ids.length) return [];
    const employees = await this.prisma.employee.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        companyId: true,
        branch: { select: { companyId: true } },
        department: { select: { companyId: true } },
        team: { select: { department: { select: { companyId: true } } } },
      },
    });
    if (employees.length !== ids.length) {
      throw new BadRequestException('Certains employés sont introuvables.');
    }
    const outside = companyId
      ? employees.filter((employee) => employeeCompany(employee) !== companyId)
      : [];
    if (outside.length) {
      throw new BadRequestException(
        `Ces employés ne font pas partie de l’entreprise de l’horaire : ${outside
          .map((employee) => `${employee.firstName} ${employee.lastName}`)
          .join(', ')}.`,
      );
    }
    return ids;
  }

  /**
   * L'horaire a exactement ces employés : les autres le quittent, ceux-ci quittent leur
   * horaire spécifique précédent (un employé n'en a qu'un).
   */
  private async assignEmployees(
    tx: Prisma.TransactionClient,
    scheduleId: string,
    employeeIds: string[],
  ) {
    await tx.employee.updateMany({
      where: { workScheduleId: scheduleId, id: { notIn: employeeIds } },
      data: { workScheduleId: null },
    });
    if (employeeIds.length) {
      await tx.employee.updateMany({
        where: { id: { in: employeeIds } },
        data: { workScheduleId: scheduleId },
      });
    }
  }

  /** Un seul horaire standard actif par entreprise (et un général) : en activer un désactive les autres. */
  async setScheduleActive(id: string, isActive: boolean) {
    const schedule = await this.findSchedule(id);
    return this.prisma.$transaction(async (tx) => {
      if (schedule.isStandard && isActive) {
        await this.deactivateOtherStandards(tx, schedule.companyId ?? null, id);
      }
      return tx.workSchedule.update({ where: { id }, data: { isActive } });
    });
  }

  /** Ses employés reprennent l'horaire de leur entreprise. */
  async deleteSchedule(id: string) {
    await this.findSchedule(id);
    await this.prisma.$transaction([
      this.prisma.employee.updateMany({
        where: { workScheduleId: id },
        data: { workScheduleId: null },
      }),
      this.prisma.workSchedule.delete({ where: { id } }),
    ]);
    return { id };
  }

  private async findSchedule(id: string) {
    const schedule = await this.prisma.workSchedule.findUnique({
      where: { id },
    });
    if (!schedule) {
      throw new NotFoundException('Horaire introuvable.');
    }
    return schedule;
  }

  private async assertCompany(companyId: string | null) {
    if (!companyId) return;
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true },
    });
    if (!company) {
      throw new BadRequestException('Entreprise introuvable.');
    }
  }

  private deactivateOtherStandards(
    tx: Prisma.TransactionClient,
    companyId: string | null,
    exceptId?: string,
  ) {
    return tx.workSchedule.updateMany({
      where: {
        isStandard: true,
        isActive: true,
        ...(companyId ? { companyId } : GENERAL_SCOPE),
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      data: { isActive: false },
    });
  }

  /** Vérifie la cohérence de l'horaire et prépare les données à enregistrer. */
  private scheduleData(dto: WorkScheduleDto) {
    this.assertSession(dto, 'L’horaire');
    const isSpecific = dto.isSpecific ?? false;
    if (isSpecific && dto.isStandard) {
      throw new BadRequestException(
        'Un horaire spécifique ne peut pas être l’horaire standard.',
      );
    }
    let startDate: Date | null = null;
    let endDate: Date | null = null;
    if (!dto.isStandard && !isSpecific) {
      if (!dto.startDate || !dto.endDate) {
        throw new BadRequestException(
          'Un horaire spécial a une date de début et une date de fin.',
        );
      }
      startDate = this.parseDate(dto.startDate);
      endDate = this.parseDate(dto.endDate);
      if (endDate < startDate) {
        throw new BadRequestException(
          'La date de fin doit être postérieure ou égale à la date de début.',
        );
      }
    }
    const overrides = dto.dayOverrides ?? [];
    const seen = new Set<string>();
    for (const override of overrides) {
      const label = DAY_LABELS[override.day];
      if (!dto.workingDays.includes(override.day)) {
        throw new BadRequestException(
          `Le ${label} n’est pas un jour travaillé : retirez son horaire particulier.`,
        );
      }
      if (seen.has(override.day)) {
        throw new BadRequestException(
          `Le ${label} a deux horaires particuliers.`,
        );
      }
      seen.add(override.day);
      this.assertSession(override, `L’horaire du ${label}`);
    }
    const regime = (dto.regime ?? null) as WorkRegime | null;
    const maxHours = regime ? REGIME_MAX_WEEKLY_HOURS[regime] : null;
    if (maxHours !== null) {
      const total = weeklyMinutes(dto);
      const exceeds =
        regime === 'PART_TIME' ? total >= maxHours * 60 : total > maxHours * 60;
      if (exceeds) {
        throw new BadRequestException(
          regime === 'PART_TIME'
            ? `Temps partiel : la durée hebdomadaire (${formatHours(total)}) doit rester inférieure à ${maxHours} h.`
            : `${REGIME_LABELS[regime!]} : la durée hebdomadaire (${formatHours(total)}) dépasse ${maxHours} h.`,
        );
      }
    }
    const order = (day: string) =>
      (WEEK_DAYS.indexOf(day as (typeof WEEK_DAYS)[number]) + 6) % 7;
    return {
      name: dto.name,
      companyId: dto.companyId || null,
      isStandard: dto.isStandard,
      isSpecific,
      regime,
      startDate,
      endDate,
      workingDays: [...dto.workingDays].sort((a, b) => order(a) - order(b)),
      ...this.session(dto),
      dayOverrides: overrides
        .sort((a, b) => order(a.day) - order(b.day))
        .map((override) => ({ day: override.day, ...this.session(override) })),
      priority: dto.isStandard || isSpecific ? 0 : (dto.priority ?? 0),
      isActive: dto.isActive ?? true,
    };
  }

  private session(dto: SessionDto) {
    return {
      startTime: dto.startTime,
      endTime: dto.endTime,
      hasDoubleSession: dto.hasDoubleSession,
      afternoonStartTime: dto.hasDoubleSession
        ? (dto.afternoonStartTime ?? null)
        : null,
      afternoonEndTime: dto.hasDoubleSession
        ? (dto.afternoonEndTime ?? null)
        : null,
    };
  }

  /** Début avant fin ; en double séance, le matin finit avant l'après-midi. */
  private assertSession(dto: SessionDto, subject: string) {
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException(
        `${subject} : l’heure de début doit précéder l’heure de fin.`,
      );
    }
    if (!dto.hasDoubleSession) {
      return;
    }
    if (!dto.afternoonStartTime || !dto.afternoonEndTime) {
      throw new BadRequestException(
        `${subject} : renseignez les heures de l’après-midi.`,
      );
    }
    if (dto.endTime > dto.afternoonStartTime) {
      throw new BadRequestException(
        `${subject} : la séance du matin doit finir avant celle de l’après-midi.`,
      );
    }
    if (dto.afternoonStartTime >= dto.afternoonEndTime) {
      throw new BadRequestException(
        `${subject} : l’après-midi doit commencer avant de finir.`,
      );
    }
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException('Date invalide.');
    }
    return date;
  }
}
