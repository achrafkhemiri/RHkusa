import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AbsenceRequestStatus,
  EmployeeStatus,
  PayrollItemType,
  PayrollPeriodStatus,
  Prisma,
} from '@prisma/client';
import PDFDocument from 'pdfkit';
import {
  MAX_TND_MILLIMES,
  millimesToTnd,
  tndToMillimes,
} from '../common/money';
import { PrismaService } from '../prisma/prisma.service';
import {
  employeeDay,
  scheduleEmployeeSelect,
} from '../absences/absence-schedule';
import {
  absenceDeductionMillimes,
  formatDuration,
} from '../absences/absence-time';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  assertEmployeeInScope,
  employeeScopeWhere,
  scopeFor,
} from '../auth/data-scope';
import {
  CreatePayrollItemDto,
  CreatePayrollPeriodDto,
  CreateSalarySettingDto,
  PayrollLineType,
} from './dto/payroll.dto';

const employeeSelect = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
} satisfies Prisma.EmployeeSelect;

const salarySettingInclude = {
  employee: { select: employeeSelect },
} satisfies Prisma.SalarySettingInclude;

const payrollPeriodDetails = {
  createdBy: { select: { id: true, email: true } },
  validatedBy: { select: { id: true, email: true } },
  entries: {
    include: {
      employee: { select: employeeSelect },
      items: { orderBy: { createdAt: 'asc' } },
    },
  },
} satisfies Prisma.PayrollPeriodInclude;

const editableEntryInclude = {
  items: true,
} satisfies Prisma.PayrollEntryInclude;

type SalarySettingRecord = Prisma.SalarySettingGetPayload<{
  include: typeof salarySettingInclude;
}>;

type PayrollPeriodRecord = Prisma.PayrollPeriodGetPayload<{
  include: typeof payrollPeriodDetails;
}>;

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  /** Salariés actifs du périmètre de « payroll.read » (organigramme). */
  listEmployees(viewer?: AuthenticatedUser) {
    const scope = this.readScope(viewer);
    return this.prisma.employee.findMany({
      where: {
        status: EmployeeStatus.ACTIVE,
        ...(scope ? { AND: [scope] } : {}),
      },
      select: employeeSelect,
      orderBy: { createdAt: 'desc' },
    });
  }

  async listSalarySettings(viewer?: AuthenticatedUser) {
    const scope = this.readScope(viewer);
    const settings = await this.prisma.salarySetting.findMany({
      where: scope ? { employee: { is: scope } } : undefined,
      include: salarySettingInclude,
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    return settings.map((setting) => this.serializeSalarySetting(setting));
  }

  async createSalarySetting(
    dto: CreateSalarySettingDto,
    actorId: string,
    viewer?: AuthenticatedUser,
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: dto.employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    await this.assertManages(viewer, dto.employeeId);

    try {
      const setting = await this.prisma.salarySetting.create({
        data: {
          employeeId: dto.employeeId,
          monthlyGrossSalaryMillimes: tndToMillimes(dto.monthlyGrossSalary),
          effectiveFrom: this.parseDate(dto.effectiveFrom),
          createdById: actorId,
        },
        include: salarySettingInclude,
      });
      return this.serializeSalarySetting(setting);
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          'Un salaire est déjà enregistré pour cet employé à cette date d’effet.',
        );
      }
      throw error;
    }
  }

  async listPeriods() {
    const periods = await this.prisma.payrollPeriod.findMany({
      include: {
        _count: { select: { entries: true } },
        createdBy: { select: { id: true, email: true } },
        validatedBy: { select: { id: true, email: true } },
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
    return periods.map((period) => ({
      id: period.id,
      year: period.year,
      month: period.month,
      status: period.status,
      createdAt: period.createdAt,
      createdBy: period.createdBy,
      validatedAt: period.validatedAt,
      validatedBy: period.validatedBy,
      entryCount: period._count.entries,
    }));
  }

  async createPeriod(dto: CreatePayrollPeriodDto, actorId: string) {
    const startDate = new Date(Date.UTC(dto.year, dto.month - 1, 1));
    const endDate = new Date(Date.UTC(dto.year, dto.month, 0, 23, 59, 59, 999));
    try {
      return await this.prisma.payrollPeriod.create({
        data: {
          year: dto.year,
          month: dto.month,
          startDate,
          endDate,
          createdById: actorId,
        },
      });
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException(
          'A payroll period already exists for this month',
        );
      }
      throw error;
    }
  }

  /** Période de paie ; seules les fiches des salariés de son périmètre sont jointes. */
  async getPeriod(periodId: string, viewer?: AuthenticatedUser) {
    const scope = this.readScope(viewer);
    const period = await this.prisma.payrollPeriod.findUnique({
      where: { id: periodId },
      include: scope
        ? {
            ...payrollPeriodDetails,
            entries: {
              ...payrollPeriodDetails.entries,
              where: { employee: { is: scope } },
            },
          }
        : payrollPeriodDetails,
    });
    if (!period) {
      throw new NotFoundException('Payroll period not found');
    }
    return this.serializePeriod(period);
  }

  async calculatePeriod(periodId: string, viewer?: AuthenticatedUser) {
    this.assertWholePayroll(viewer);
    await this.prisma.$transaction(async (transaction) => {
      const period = await transaction.payrollPeriod.findUnique({
        where: { id: periodId },
      });
      if (!period) {
        throw new NotFoundException('Payroll period not found');
      }
      if (period.status !== PayrollPeriodStatus.OPEN) {
        throw new ConflictException(
          'Only open payroll periods can be calculated',
        );
      }
      if ((await transaction.payrollEntry.count({ where: { periodId } })) > 0) {
        throw new ConflictException(
          'This payroll period already has calculated entries',
        );
      }

      const activeEmployees = await transaction.employee.findMany({
        where: { status: EmployeeStatus.ACTIVE },
        select: {
          ...employeeSelect,
          hiredAt: true,
        },
      });
      const employees = activeEmployees.filter(
        (employee) => !employee.hiredAt || employee.hiredAt <= period.endDate,
      );
      if (employees.length === 0) {
        throw new BadRequestException(
          'There are no active employees to include in this period',
        );
      }

      const salarySettings = await transaction.salarySetting.findMany({
        where: {
          employeeId: { in: employees.map(({ id }) => id) },
          effectiveFrom: { lte: period.startDate },
        },
        orderBy: { effectiveFrom: 'desc' },
      });
      const latestSettingByEmployee = new Map<string, number>();
      for (const setting of salarySettings) {
        if (!latestSettingByEmployee.has(setting.employeeId)) {
          latestSettingByEmployee.set(
            setting.employeeId,
            setting.monthlyGrossSalaryMillimes,
          );
        }
      }

      const missingSettings = employees.filter(
        (employee) => !latestSettingByEmployee.has(employee.id),
      );
      if (missingSettings.length > 0) {
        throw new BadRequestException(
          `Add a salary setting effective before this period for: ${missingSettings
            .map(({ employeeNumber }) => employeeNumber)
            .join(', ')}`,
        );
      }

      // Absences approuvées avec retenue sur salaire (Gestion des demandes › Absences).
      const absences = await transaction.absenceRequest.findMany({
        where: {
          employeeId: { in: employees.map(({ id }) => id) },
          status: AbsenceRequestStatus.APPROVED,
          salaryDeduction: true,
          date: { gte: period.startDate, lte: period.endDate },
        },
        select: {
          employeeId: true,
          date: true,
          durationMinutes: true,
          reviewerId: true,
          employee: { select: scheduleEmployeeSelect },
        },
        orderBy: { date: 'asc' },
      });
      const absenceItems = new Map<
        string,
        { label: string; amountMillimes: number; createdById: string }[]
      >();
      for (const absence of absences) {
        const salary = latestSettingByEmployee.get(absence.employeeId);
        if (salary === undefined || !absence.reviewerId) continue;
        const { schedule } = await employeeDay(
          transaction,
          absence.employee,
          absence.date,
        );
        const items = absenceItems.get(absence.employeeId) ?? [];
        const taken = items.reduce((sum, item) => sum + item.amountMillimes, 0);
        // La retenue ne dépasse jamais le salaire brut.
        const amountMillimes = Math.min(
          salary - taken,
          absenceDeductionMillimes(salary, absence.durationMinutes, schedule),
        );
        if (amountMillimes <= 0) continue;
        items.push({
          label: `Absence du ${absence.date.toLocaleDateString('fr-FR', { timeZone: 'UTC' })} (${formatDuration(absence.durationMinutes)})`,
          amountMillimes,
          createdById: absence.reviewerId,
        });
        absenceItems.set(absence.employeeId, items);
      }

      await transaction.payrollEntry.createMany({
        data: employees.map((employee) => {
          const baseSalaryMillimes = latestSettingByEmployee.get(employee.id);
          if (baseSalaryMillimes === undefined) {
            throw new BadRequestException(
              `No salary setting for employee ${employee.employeeNumber}`,
            );
          }
          const deductionsMillimes = (
            absenceItems.get(employee.id) ?? []
          ).reduce((sum, item) => sum + item.amountMillimes, 0);
          return {
            periodId,
            employeeId: employee.id,
            baseSalaryMillimes,
            grossSalaryMillimes: baseSalaryMillimes,
            netSalaryMillimes: baseSalaryMillimes - deductionsMillimes,
            ...(deductionsMillimes > 0 ? { deductionsMillimes } : {}),
          };
        }),
      });
      if (absenceItems.size > 0) {
        const entries = await transaction.payrollEntry.findMany({
          where: { periodId, employeeId: { in: [...absenceItems.keys()] } },
          select: { id: true, employeeId: true },
        });
        await transaction.payrollItem.createMany({
          data: entries.flatMap((entry) =>
            (absenceItems.get(entry.employeeId) ?? []).map((item) => ({
              entryId: entry.id,
              type: PayrollItemType.DEDUCTION,
              ...item,
            })),
          ),
        });
      }

      const updated = await transaction.payrollPeriod.updateMany({
        where: { id: periodId, status: PayrollPeriodStatus.OPEN },
        data: { status: PayrollPeriodStatus.CALCULATED },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'This payroll period changed while it was being calculated',
        );
      }
    });
    return this.getPeriod(periodId, viewer);
  }

  async addItem(
    entryId: string,
    actorId: string,
    dto: CreatePayrollItemDto,
    viewer?: AuthenticatedUser,
  ) {
    await this.assertManagesEntry(viewer, entryId);
    const amountMillimes = tndToMillimes(dto.amount);
    const periodId = await this.prisma.$transaction(async (transaction) => {
      const entry = await transaction.payrollEntry.findUnique({
        where: { id: entryId },
        include: editableEntryInclude,
      });
      if (!entry) {
        throw new NotFoundException('Payroll entry not found');
      }
      await this.lockPeriodForEdit(transaction, entry.periodId);

      const type =
        dto.type === PayrollLineType.EARNING
          ? PayrollItemType.EARNING
          : PayrollItemType.DEDUCTION;
      const otherEarningsMillimes = entry.items
        .filter((item) => item.type === PayrollItemType.EARNING)
        .reduce((total, item) => total + item.amountMillimes, 0);
      const deductionsMillimes = entry.items
        .filter((item) => item.type === PayrollItemType.DEDUCTION)
        .reduce((total, item) => total + item.amountMillimes, 0);
      const nextEarnings =
        otherEarningsMillimes +
        (type === PayrollItemType.EARNING ? amountMillimes : 0);
      const nextDeductions =
        deductionsMillimes +
        (type === PayrollItemType.DEDUCTION ? amountMillimes : 0);
      const grossSalaryMillimes = entry.baseSalaryMillimes + nextEarnings;
      const netSalaryMillimes = grossSalaryMillimes - nextDeductions;
      if (grossSalaryMillimes > MAX_TND_MILLIMES) {
        throw new BadRequestException(
          'Gross salary exceeds the supported TND range',
        );
      }
      if (netSalaryMillimes < 0) {
        throw new BadRequestException(
          'Deductions cannot exceed the gross salary',
        );
      }

      await transaction.payrollItem.create({
        data: {
          entryId,
          type,
          label: this.requiredText(dto.label),
          amountMillimes,
          createdById: actorId,
        },
      });
      await transaction.payrollEntry.update({
        where: { id: entryId },
        data: {
          otherEarningsMillimes: nextEarnings,
          grossSalaryMillimes,
          deductionsMillimes: nextDeductions,
          netSalaryMillimes,
        },
      });
      return entry.periodId;
    });
    return this.getPeriod(periodId, viewer);
  }

  async deleteItem(
    entryId: string,
    itemId: string,
    viewer?: AuthenticatedUser,
  ) {
    await this.assertManagesEntry(viewer, entryId);
    const periodId = await this.prisma.$transaction(async (transaction) => {
      const item = await transaction.payrollItem.findFirst({
        where: { id: itemId, entryId },
        include: {
          entry: {
            include: {
              items: true,
            },
          },
        },
      });
      if (!item) {
        throw new NotFoundException('Payroll item not found');
      }
      await this.lockPeriodForEdit(transaction, item.entry.periodId);

      const remainingItems = item.entry.items.filter(
        (entryItem) => entryItem.id !== itemId,
      );
      const otherEarningsMillimes = remainingItems
        .filter((entryItem) => entryItem.type === PayrollItemType.EARNING)
        .reduce((total, entryItem) => total + entryItem.amountMillimes, 0);
      const deductionsMillimes = remainingItems
        .filter((entryItem) => entryItem.type === PayrollItemType.DEDUCTION)
        .reduce((total, entryItem) => total + entryItem.amountMillimes, 0);
      const grossSalaryMillimes =
        item.entry.baseSalaryMillimes + otherEarningsMillimes;

      await transaction.payrollItem.delete({ where: { id: itemId } });
      await transaction.payrollEntry.update({
        where: { id: entryId },
        data: {
          otherEarningsMillimes,
          grossSalaryMillimes,
          deductionsMillimes,
          netSalaryMillimes: grossSalaryMillimes - deductionsMillimes,
        },
      });
      return item.entry.periodId;
    });
    return this.getPeriod(periodId, viewer);
  }

  async validatePeriod(
    periodId: string,
    validatorId: string,
    viewer?: AuthenticatedUser,
  ) {
    this.assertWholePayroll(viewer);
    await this.prisma.$transaction(async (transaction) => {
      const period = await transaction.payrollPeriod.findUnique({
        where: { id: periodId },
      });
      if (!period) {
        throw new NotFoundException('Payroll period not found');
      }
      if (period.status !== PayrollPeriodStatus.CALCULATED) {
        throw new ConflictException(
          'Only calculated payroll periods can be validated',
        );
      }
      const entries = await transaction.payrollEntry.findMany({
        where: { periodId },
        select: { netSalaryMillimes: true },
      });
      if (entries.length === 0) {
        throw new ConflictException('Calculate the payroll before validation');
      }
      if (entries.some(({ netSalaryMillimes }) => netSalaryMillimes < 0)) {
        throw new BadRequestException(
          'A payroll entry has a negative net salary',
        );
      }

      const result = await transaction.payrollPeriod.updateMany({
        where: { id: periodId, status: PayrollPeriodStatus.CALCULATED },
        data: {
          status: PayrollPeriodStatus.VALIDATED,
          validatedById: validatorId,
          validatedAt: new Date(),
        },
      });
      if (result.count !== 1) {
        throw new ConflictException(
          'This payroll period was already validated',
        );
      }
    });
    return this.getPeriod(periodId, viewer);
  }

  async generatePayslip(entryId: string, viewer?: AuthenticatedUser) {
    const entry = await this.prisma.payrollEntry.findUnique({
      where: { id: entryId },
      include: {
        employee: { select: employeeSelect },
        period: true,
        items: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!entry) {
      throw new NotFoundException('Payroll entry not found');
    }
    if (viewer) {
      await assertEmployeeInScope(
        this.prisma,
        viewer,
        'payroll.read',
        entry.employeeId,
      );
    }
    if (entry.period.status !== PayrollPeriodStatus.VALIDATED) {
      throw new ConflictException(
        'Payslips are available after the period is validated',
      );
    }

    const buffer = await this.renderPayslip(entry);
    return {
      buffer,
      filename: `bulletin-${entry.employee.employeeNumber}-${entry.period.year}-${String(
        entry.period.month,
      ).padStart(2, '0')}.pdf`,
    };
  }

  private serializeSalarySetting(setting: SalarySettingRecord) {
    return {
      id: setting.id,
      employeeId: setting.employeeId,
      monthlyGrossSalary: millimesToTnd(setting.monthlyGrossSalaryMillimes),
      effectiveFrom: setting.effectiveFrom,
      createdAt: setting.createdAt,
      employee: setting.employee,
    };
  }

  // ─── Périmètre (organigramme) ────────────────────────────────────────────────

  /** Salariés visibles avec « payroll.read » ; undefined : tous. */
  private readScope(viewer?: AuthenticatedUser) {
    return viewer
      ? employeeScopeWhere(scopeFor(viewer, 'payroll.read'), viewer.id)
      : undefined;
  }

  private async assertManages(
    viewer: AuthenticatedUser | undefined,
    employeeId: string,
  ) {
    if (!viewer) return;
    await assertEmployeeInScope(
      this.prisma,
      viewer,
      'payroll.manage',
      employeeId,
      {
        allowSelf: false,
      },
    );
  }

  private async assertManagesEntry(
    viewer: AuthenticatedUser | undefined,
    entryId: string,
  ) {
    if (!viewer) return;
    const entry = await this.prisma.payrollEntry.findUnique({
      where: { id: entryId },
      select: { employeeId: true },
    });
    if (!entry) throw new NotFoundException('Payroll entry not found');
    await this.assertManages(viewer, entry.employeeId);
  }

  /** Calculer ou valider une période touche tous les salariés : périmètre complet exigé. */
  private assertWholePayroll(viewer?: AuthenticatedUser) {
    if (viewer && !scopeFor(viewer, 'payroll.manage').all) {
      throw new ForbiddenException(
        'Le calcul et la validation d’une période portent sur tous les salariés : ils demandent un périmètre « Toute l’organisation ».',
      );
    }
  }

  private serializePeriod(period: PayrollPeriodRecord) {
    return {
      id: period.id,
      year: period.year,
      month: period.month,
      startDate: period.startDate,
      endDate: period.endDate,
      status: period.status,
      createdAt: period.createdAt,
      createdBy: period.createdBy,
      validatedAt: period.validatedAt,
      validatedBy: period.validatedBy,
      entries: period.entries.map((entry) => ({
        id: entry.id,
        employee: entry.employee,
        baseSalary: millimesToTnd(entry.baseSalaryMillimes),
        otherEarnings: millimesToTnd(entry.otherEarningsMillimes),
        grossSalary: millimesToTnd(entry.grossSalaryMillimes),
        deductions: millimesToTnd(entry.deductionsMillimes),
        netSalary: millimesToTnd(entry.netSalaryMillimes),
        items: entry.items.map((item) => ({
          id: item.id,
          type: item.type,
          label: item.label,
          amount: millimesToTnd(item.amountMillimes),
          createdAt: item.createdAt,
        })),
      })),
    };
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid effective date');
    }
    return date;
  }

  private requiredText(value: string): string {
    const text = value.trim();
    if (!text) {
      throw new BadRequestException('Payroll item label cannot be empty');
    }
    return text;
  }

  private async lockPeriodForEdit(
    transaction: Prisma.TransactionClient,
    periodId: string,
  ): Promise<void> {
    // The conditional write prevents edits from racing period validation.
    const result = await transaction.payrollPeriod.updateMany({
      where: { id: periodId, status: PayrollPeriodStatus.CALCULATED },
      data: { updatedAt: new Date() },
    });
    if (result.count !== 1) {
      throw new ConflictException(
        'Payroll items can only be changed before validation',
      );
    }
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private formatMoney(millimes: number): string {
    return `${millimesToTnd(millimes).toFixed(3).replace('.', ',')} TND`;
  }

  private renderPayslip(
    entry: Prisma.PayrollEntryGetPayload<{
      include: {
        employee: { select: typeof employeeSelect };
        period: true;
        items: { orderBy: { createdAt: 'asc' } };
      };
    }>,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const document = new PDFDocument({
        size: 'A4',
        margin: 56,
        info: {
          Title: `Bulletin de paie ${entry.employee.employeeNumber}`,
          Subject: 'Bulletin de paie simplifié',
        },
      });
      const chunks: Buffer[] = [];
      document.on('data', (chunk: Buffer) => chunks.push(chunk));
      document.on('error', reject);
      document.on('end', () => resolve(Buffer.concat(chunks)));

      const month = new Intl.DateTimeFormat('fr-TN', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(
        new Date(Date.UTC(entry.period.year, entry.period.month - 1, 1)),
      );

      document
        .font('Helvetica-Bold')
        .fontSize(18)
        .text('BULLETIN DE PAIE', { align: 'center' });
      document.moveDown();
      document.font('Helvetica').fontSize(12);
      document.text(`Période : ${month}`);
      document.text(
        `Employé : ${entry.employee.firstName} ${entry.employee.lastName}`,
      );
      document.text(`Matricule : ${entry.employee.employeeNumber}`);
      document.moveDown();
      document.font('Helvetica-Bold').text('Rémunération');
      document
        .font('Helvetica')
        .text(
          `Salaire brut mensuel : ${this.formatMoney(entry.baseSalaryMillimes)}`,
        );

      for (const item of entry.items.filter(
        ({ type }) => type === PayrollItemType.EARNING,
      )) {
        document.text(
          `${item.label} : +${this.formatMoney(item.amountMillimes)}`,
        );
      }
      document
        .font('Helvetica-Bold')
        .text(
          `Salaire brut total : ${this.formatMoney(entry.grossSalaryMillimes)}`,
        );
      document.moveDown(0.5);
      document.font('Helvetica-Bold').text('Retenues saisies');
      document.font('Helvetica');
      const deductions = entry.items.filter(
        ({ type }) => type === PayrollItemType.DEDUCTION,
      );
      if (deductions.length === 0) {
        document.text('Aucune retenue saisie.');
      } else {
        for (const item of deductions) {
          document.text(
            `${item.label} : -${this.formatMoney(item.amountMillimes)}`,
          );
        }
      }
      document
        .font('Helvetica-Bold')
        .text(
          `Total des retenues : ${this.formatMoney(entry.deductionsMillimes)}`,
        );
      document.moveDown();
      document
        .fontSize(14)
        .text(`NET À PAYER : ${this.formatMoney(entry.netSalaryMillimes)}`);
      document.moveDown(2);
      document
        .font('Helvetica')
        .fontSize(9)
        .text(
          'Calcul simplifié : salaire brut mensuel + primes saisies - retenues saisies. Les impôts, cotisations légales et proratas ne sont pas calculés automatiquement.',
          { lineGap: 3 },
        );
      if (entry.period.validatedAt) {
        document.moveDown();
        document.text(
          `Validé le ${new Intl.DateTimeFormat('fr-TN', {
            dateStyle: 'medium',
            timeZone: 'UTC',
          }).format(entry.period.validatedAt)}.`,
        );
      }
      document.end();
    });
  }
}
