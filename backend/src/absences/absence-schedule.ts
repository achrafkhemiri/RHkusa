import type { Prisma, PrismaClient } from '@prisma/client';
import {
  employeeCompany,
  holidaysForCompany,
} from '../configuration/work-calendar.service';
import {
  isHoliday,
  scheduleForDate,
  schedulesForEmployee,
} from '../configuration/working-calendar';
import type { AbsenceSchedule } from './absence-time';

type Db = PrismaClient | Prisma.TransactionClient;

/** Ce qu'il faut de la fiche employé pour retrouver son horaire. */
export const scheduleEmployeeSelect = {
  companyId: true,
  workScheduleId: true,
  branch: { select: { companyId: true } },
  department: { select: { companyId: true } },
  team: { select: { department: { select: { companyId: true } } } },
} satisfies Prisma.EmployeeSelect;

export type ScheduleEmployee = Prisma.EmployeeGetPayload<{
  select: typeof scheduleEmployeeSelect;
}>;

const scheduleSelect = {
  id: true,
  companyId: true,
  isStandard: true,
  isSpecific: true,
  startDate: true,
  endDate: true,
  workingDays: true,
  priority: true,
  startTime: true,
  endTime: true,
  hasDoubleSession: true,
  afternoonStartTime: true,
  afternoonEndTime: true,
  dayOverrides: true,
} satisfies Prisma.WorkScheduleSelect;

/**
 * Horaire d'un employé le jour donné (horaire spécifique, sinon horaire spécial ou standard
 * de son entreprise, sinon horaire général) et si ce jour est férié.
 */
export async function employeeDay(
  db: Db,
  employee: ScheduleEmployee,
  date: Date,
): Promise<{ schedule: AbsenceSchedule | null; holiday: boolean }> {
  const companyId = employeeCompany(employee);
  const [schedules, holidays] = await Promise.all([
    db.workSchedule.findMany({
      where: { isActive: true },
      select: scheduleSelect,
    }),
    db.publicHoliday.findMany({
      where: { isActive: true, ...holidaysForCompany(companyId) },
      select: { date: true, isRecurring: true },
    }),
  ]);
  return {
    schedule: scheduleForDate(
      date,
      schedulesForEmployee(schedules, companyId, employee.workScheduleId),
    ),
    holiday: isHoliday(date, holidays),
  };
}
