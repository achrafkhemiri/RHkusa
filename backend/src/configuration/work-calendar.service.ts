import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
  schedulesForCompany,
} from './working-calendar';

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
   * Jours travaillés de la période (bornes incluses), hors jours fériés actifs,
   * selon les horaires de l'entreprise de l'employé (sinon les horaires généraux).
   */
  async countWorkingDays(
    startDate: Date,
    endDate: Date,
    companyId?: string | null,
  ): Promise<number> {
    const [schedules, holidays] = await Promise.all([
      this.prisma.workSchedule.findMany({
        where: { isActive: true },
        select: {
          id: true,
          companyId: true,
          isStandard: true,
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
    ]);
    return countWorkingDays(
      startDate,
      endDate,
      schedulesForCompany(schedules, companyId),
      holidays,
    );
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

  listSchedules() {
    return this.prisma.workSchedule.findMany({
      orderBy: { createdAt: 'desc' },
    });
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
    return this.prisma.$transaction(async (tx) => {
      if (data.isStandard && data.isActive) {
        await this.deactivateOtherStandards(tx, data.companyId);
      }
      return tx.workSchedule.create({ data });
    });
  }

  async updateSchedule(id: string, dto: WorkScheduleDto) {
    await this.findSchedule(id);
    const data = this.scheduleData(dto);
    await this.assertCompany(data.companyId);
    return this.prisma.$transaction(async (tx) => {
      if (data.isStandard && data.isActive) {
        await this.deactivateOtherStandards(tx, data.companyId, id);
      }
      return tx.workSchedule.update({ where: { id }, data });
    });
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

  async deleteSchedule(id: string) {
    await this.findSchedule(id);
    await this.prisma.workSchedule.delete({ where: { id } });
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
    let startDate: Date | null = null;
    let endDate: Date | null = null;
    if (!dto.isStandard) {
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
      regime,
      startDate,
      endDate,
      workingDays: [...dto.workingDays].sort((a, b) => order(a) - order(b)),
      ...this.session(dto),
      dayOverrides: overrides
        .sort((a, b) => order(a.day) - order(b.day))
        .map((override) => ({ day: override.day, ...this.session(override) })),
      priority: dto.isStandard ? 0 : (dto.priority ?? 0),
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
