import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CalendarAudience,
  CalendarEvent,
  EmployeeStatus,
  LeaveRequestStatus,
  NotificationType,
  Prisma,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeInScope,
  employeeScopeWhere,
  keepVisible,
  scopeFor,
  scopeForAny,
  UnitScope,
  unitScopeWhere,
  visibleUnits,
} from '../auth/data-scope';
import { PrismaService } from '../prisma/prisma.service';
import {
  stepLabel,
  canActOnStep,
  currentStepIndex,
} from '../workflows/approval-flow';
import { WorkflowsService } from '../workflows/workflows.service';
import { CalendarEventDto } from './dto/calendar.dto';
import { MonthWorkCalendar } from './month-work-calendar';

const LEAVE_MANAGE = 'leave.manage';
/** Voir les congés et le planning de tous (inclus dans leave.manage). */
const LEAVE_READ_ALL = 'leave.all.read';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Au-delà, l'analyse jour par jour d'une demande est tronquée (demandes très longues). */
const MAX_ANALYSED_DAYS = 120;

const VISIBLE_STATUSES = [
  LeaveRequestStatus.APPROVED,
  LeaveRequestStatus.PENDING,
];

const leaveSelect = {
  id: true,
  status: true,
  startDate: true,
  endDate: true,
  requestedDays: true,
  employee: {
    select: {
      id: true,
      employeeNumber: true,
      firstName: true,
      lastName: true,
      companyId: true,
      workScheduleId: true,
      team: { select: { name: true } },
    },
  },
  leaveType: { select: { name: true } },
} satisfies Prisma.LeaveRequestSelect;

interface MonthRange {
  year: number;
  month: number;
  start: Date;
  end: Date;
}

/** « 2026-12-24 » (dates stockées à minuit UTC). */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDay(value: string): Date {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || isoDay(date) !== value) {
    throw new BadRequestException('Invalid date');
  }
  return date;
}

/** Ce qui situe un employé dans l'organisation (pour savoir quels événements le concernent). */
interface Viewer {
  id: string;
  companyId?: string | null;
  /** Horaire spécifique de l'employé : ses jours de repos sont hachurés. */
  workScheduleId?: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
}

/** Un événement sans public (créé avant le ciblage) concerne tout le personnel. */
function audienceOf(event: {
  audience: CalendarAudience | null;
}): CalendarAudience {
  return event.audience ?? CalendarAudience.ALL;
}

/**
 * L'événement concerne-t-il cet employé ? Le public ciblé mélange entreprises, branches,
 * départements, équipes et personnes (identifiants uniques) : l'employé est concerné si lui-même,
 * son équipe, son département, sa branche ou son entreprise fait partie de la sélection.
 */
export function eventConcerns(
  event: { audience: CalendarAudience | null; targetIds: string[] },
  viewer: Viewer,
): boolean {
  if (audienceOf(event) === CalendarAudience.ALL) return true;
  const keys = [
    viewer.id,
    viewer.teamId,
    viewer.departmentId,
    viewer.branchId,
    viewer.companyId,
  ];
  const targets = event.targetIds ?? [];
  return keys.some((key) => !!key && targets.includes(key));
}

type EventFilter = (event: {
  audience: CalendarAudience | null;
  targetIds: string[];
}) => boolean;

function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

/**
 * Calendrier des congés : congés validés et souhaités, événements d'entreprise, début et fin
 * des projets, jours fériés. Pour une demande à valider : absences de l'équipe sur la période.
 */
@Injectable()
export class LeavePlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflows: WorkflowsService,
  ) {}

  /**
   * Mois du calendrier : pour les RH, les congés et projets de leur périmètre (organigramme) ;
   * pour un employé, ses congés et ses projets.
   */
  /**
   * Mois où commence un événement, pour ouvrir le calendrier dessus (clic sur une
   * notification). Introuvable s'il n'existe pas ou n'apparaît pas dans le calendrier de
   * l'utilisateur.
   */
  async locateEvent(id: string, user: AuthenticatedUser) {
    const event = await this.prisma.calendarEvent.findUnique({
      where: { id },
      select: { id: true, startDate: true },
    });
    if (!event) throw new NotFoundException('Event not found');
    const year = event.startDate.getUTCFullYear();
    const month = event.startDate.getUTCMonth() + 1;
    const view = await this.planning(user, year, month);
    if (!view.events.some((item) => item.id === id)) {
      throw new NotFoundException('Event not found');
    }
    return { id, year, month };
  }

  async planning(user: AuthenticatedUser, year: number, month: number) {
    const range = this.monthRange(year, month);
    if (user.permissions.includes(LEAVE_READ_ALL)) {
      const scope = scopeFor(user, LEAVE_READ_ALL);
      const employees = employeeScopeWhere(scope, user.id);
      const units = unitScopeWhere(scope);
      // Jours de repos : ceux des entreprises des employés du périmètre.
      const companies = await this.prisma.employee.findMany({
        where: {
          AND: [{ status: EmployeeStatus.ACTIVE }, employees ?? {}],
        },
        select: { companyId: true },
        distinct: ['companyId'],
      });
      return this.month(
        range,
        employees ? { employee: { is: employees } } : {},
        units ? (units.OR.length ? units : { id: { in: [] } }) : {},
        companies.map((item) => item.companyId ?? null),
        undefined,
        await this.eventFilter(scope, user.id),
        employees ?? {},
      );
    }
    const employee = await this.prisma.employee.findUnique({
      where: { userId: user.id },
      select: {
        id: true,
        companyId: true,
        workScheduleId: true,
        teamId: true,
        departmentId: true,
        branchId: true,
        team: { select: { departmentId: true } },
      },
    });
    if (!employee) {
      return this.month(
        range,
        { id: { in: [] } },
        { id: { in: [] } },
        [null],
        false,
      );
    }
    const departmentId =
      employee.departmentId ?? employee.team?.departmentId ?? null;
    const department = departmentId
      ? await this.prisma.department.findUnique({
          where: { id: departmentId },
          select: { branchId: true, companyId: true },
        })
      : null;
    const branchId = employee.branchId ?? department?.branchId ?? null;
    const branch =
      !employee.companyId && !department && branchId
        ? await this.prisma.branch.findUnique({
            where: { id: branchId },
            select: { companyId: true },
          })
        : null;
    return this.month(
      range,
      { employeeId: employee.id },
      this.projectsOf(employee.id, employee.teamId),
      [employee.companyId ?? null],
      {
        id: employee.id,
        teamId: employee.teamId,
        departmentId,
        branchId,
        workScheduleId: employee.workScheduleId ?? null,
        companyId:
          employee.companyId ??
          department?.companyId ??
          branch?.companyId ??
          null,
      },
    );
  }

  /**
   * Calendrier d'une demande à valider : le mois (celui du début par défaut), la demande mise
   * en avant, et les absences des collègues de la même équipe (ou du département) sur la période.
   */
  async reviewCalendar(
    requestId: string,
    user: AuthenticatedUser,
    year?: number,
    month?: number,
  ) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id: requestId },
      include: {
        employee: {
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
            userId: true,
            companyId: true,
            branchId: true,
            teamId: true,
            departmentId: true,
            team: {
              select: {
                name: true,
                departmentId: true,
                department: { select: { branchId: true } },
              },
            },
            department: { select: { name: true, branchId: true } },
          },
        },
        leaveType: { select: { name: true, isPaid: true } },
      },
    });
    if (!request) {
      throw new NotFoundException('Leave request not found');
    }
    const steps = this.workflows.stepsOf(request);
    const step =
      request.status === LeaveRequestStatus.PENDING
        ? steps[currentStepIndex(steps)]
        : undefined;
    const canDecide = canActOnStep(
      step,
      user,
      request.employee.userId ?? '',
      LEAVE_MANAGE,
      request.employee,
    );
    if (
      !employeeInScope(scopeFor(user, LEAVE_READ_ALL), request.employee) &&
      !canDecide
    ) {
      throw new ForbiddenException(
        'Vous ne pouvez pas consulter le calendrier de cette demande.',
      );
    }

    const { employee } = request;
    // Collègues : même équipe, sinon même département.
    const groupKind = employee.teamId
      ? 'TEAM'
      : employee.departmentId
        ? 'DEPARTMENT'
        : null;
    const peers = groupKind
      ? await this.prisma.employee.findMany({
          where: {
            status: EmployeeStatus.ACTIVE,
            id: { not: employee.id },
            ...(groupKind === 'TEAM'
              ? { teamId: employee.teamId }
              : { departmentId: employee.departmentId }),
          },
          select: { id: true, firstName: true, lastName: true },
        })
      : [];
    const peerIds = peers.map((peer) => peer.id);

    const startMonth = new Date(request.startDate);
    const range = this.monthRange(
      year ?? startMonth.getUTCFullYear(),
      month ?? startMonth.getUTCMonth() + 1,
    );
    const data = await this.month(
      range,
      { employeeId: { in: [employee.id, ...peerIds] } },
      this.projectsOf(employee.id, employee.teamId),
      [employee.companyId ?? null],
    );

    // Congés des collègues qui chevauchent la demande (validés ou souhaités).
    const overlapping = peerIds.length
      ? await this.prisma.leaveRequest.findMany({
          where: {
            employeeId: { in: peerIds },
            status: { in: VISIBLE_STATUSES },
            startDate: { lte: request.endDate },
            endDate: { gte: request.startDate },
          },
          select: leaveSelect,
          orderBy: { startDate: 'asc' },
        })
      : [];

    return {
      ...data,
      focus: {
        request: {
          id: request.id,
          status: request.status,
          startDate: request.startDate,
          endDate: request.endDate,
          requestedDays: request.requestedDays,
          overBalanceDays: request.overBalanceDays,
          reason: request.reason,
          leaveType: request.leaveType,
          employee: {
            id: employee.id,
            employeeNumber: employee.employeeNumber,
            firstName: employee.firstName,
            lastName: employee.lastName,
          },
          currentStepLabel: step ? stepLabel(step) : null,
          canDecide,
        },
        group: {
          kind: groupKind,
          name:
            groupKind === 'TEAM'
              ? (employee.team?.name ?? null)
              : (employee.department?.name ?? null),
          /** Effectif du groupe, demandeur compris. */
          size: peers.length + 1,
        },
        conflicts: overlapping.map((leave) => ({
          id: leave.id,
          status: leave.status,
          startDate: leave.startDate,
          endDate: leave.endDate,
          employeeName: fullName(leave.employee),
          leaveType: leave.leaveType.name,
        })),
        days: this.analyseDays(
          request.startDate,
          request.endDate,
          peers.length,
          overlapping,
        ),
      },
    };
  }

  // ── Événements ──

  async listEvents(year: number, month: number, user?: AuthenticatedUser) {
    const range = this.monthRange(year, month);
    const events = await this.prisma.calendarEvent.findMany({
      where: { startDate: { lte: range.end }, endDate: { gte: range.start } },
      orderBy: { startDate: 'asc' },
    });
    const filter = user
      ? await this.eventFilter(
          scopeForAny(user, ['leave.event.manage', LEAVE_READ_ALL]),
          user.id,
        )
      : undefined;
    return this.withAudienceLabels(filter ? events.filter(filter) : events);
  }

  /**
   * Événements visibles pour un périmètre limité : ceux de tout le personnel, et ceux qui ciblent
   * une unité ou un employé de son périmètre. undefined : aucun filtre.
   */
  private async eventFilter(
    scope: UnitScope,
    selfUserId: string,
  ): Promise<EventFilter | undefined> {
    if (scope.all) return undefined;
    const [visible, employees] = await Promise.all([
      visibleUnits(this.prisma, scope),
      this.prisma.employee.findMany({
        where: employeeScopeWhere(scope, selfUserId),
        select: { id: true },
      }),
    ]);
    const reachable = new Set([
      ...visible.covered.companies,
      ...visible.covered.branches,
      ...visible.covered.departments,
      ...visible.covered.teams,
      ...employees.map((item) => item.id),
    ]);
    return (event) =>
      audienceOf(event) === CalendarAudience.ALL ||
      (event.targetIds ?? []).some((id) => reachable.has(id));
  }

  /** Organisation pour choisir le public : entreprises > branches > départements > équipes > employés. */
  /** Public possible d'un événement : les unités et employés de son périmètre. */
  async audiences(user?: AuthenticatedUser) {
    const scope = user ? scopeFor(user, 'leave.event.manage') : null;
    const visible = scope ? await visibleUnits(this.prisma, scope) : null;
    const employeeScope = scope
      ? employeeScopeWhere(scope, user?.id)
      : undefined;
    const [allCompanies, allBranches, allDepartments, allTeams, employees] =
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
          where: {
            status: EmployeeStatus.ACTIVE,
            ...(employeeScope ? { AND: [employeeScope] } : {}),
          },
          select: {
            id: true,
            employeeNumber: true,
            firstName: true,
            lastName: true,
            companyId: true,
            branchId: true,
            departmentId: true,
            teamId: true,
            team: { select: { name: true } },
            department: { select: { name: true } },
          },
          orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        }),
      ]);
    // Seulement les unités couvertes : un événement ne cible pas une unité hors périmètre.
    // Une entreprise n'est proposée que si elle est couverte en entier.
    const companies = visible
      ? allCompanies.filter(
          (item) => visible.all || visible.covered.companies.has(item.id),
        )
      : allCompanies;
    const branches = visible
      ? allBranches.filter(
          (item) => visible.all || visible.covered.branches.has(item.id),
        )
      : allBranches;
    const departments = visible
      ? allDepartments.filter(
          (item) => visible.all || visible.covered.departments.has(item.id),
        )
      : allDepartments;
    const teams = visible
      ? keepVisible(
          allTeams,
          { ...visible, teams: visible.covered.teams },
          'teams',
        )
      : allTeams;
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
        name: fullName(employee),
        group: employee.team?.name ?? employee.department?.name ?? null,
        companyId: employee.companyId ?? null,
        branchId: employee.branchId ?? null,
        departmentId: employee.departmentId ?? null,
        teamId: employee.teamId ?? null,
      })),
    };
  }

  async createEvent(dto: CalendarEventDto, user: AuthenticatedUser) {
    const data = await this.eventData(dto);
    const [event] = await this.withAudienceLabels([
      await this.prisma.calendarEvent.create({
        data: { ...data, createdById: user.id },
      }),
    ]);
    const notified =
      dto.notify === false
        ? 0
        : await this.notifyAudience(
            event,
            user.id,
            employeeScopeWhere(scopeFor(user, 'leave.event.manage'), user.id),
          );
    return { ...event, notified };
  }

  async updateEvent(id: string, dto: CalendarEventDto) {
    await this.findEvent(id);
    const event = await this.prisma.calendarEvent.update({
      where: { id },
      data: await this.eventData(dto),
    });
    return (await this.withAudienceLabels([event]))[0];
  }

  async deleteEvent(id: string) {
    await this.findEvent(id);
    await this.prisma.calendarEvent.delete({ where: { id } });
    return { deleted: true };
  }

  // ── Interne ──

  /**
   * Pour chaque jour de la demande : collègues absents (congé validé), collègues ayant demandé
   * (en attente), et nombre de collègues encore présents. « critical » : plus personne.
   */
  analyseDays(
    start: Date,
    end: Date,
    peerCount: number,
    leaves: {
      status: LeaveRequestStatus;
      startDate: Date;
      endDate: Date;
      employee: { id: string; firstName: string; lastName: string };
    }[],
  ) {
    const days: {
      date: string;
      absent: string[];
      pending: string[];
      present: number;
      critical: boolean;
    }[] = [];
    const total = Math.min(
      Math.floor((end.getTime() - start.getTime()) / DAY_MS) + 1,
      MAX_ANALYSED_DAYS,
    );
    for (let index = 0; index < total; index += 1) {
      const day = new Date(start.getTime() + index * DAY_MS);
      const covering = leaves.filter(
        (leave) => leave.startDate <= day && leave.endDate >= day,
      );
      const absentIds = new Set(
        covering
          .filter((leave) => leave.status === LeaveRequestStatus.APPROVED)
          .map((leave) => leave.employee.id),
      );
      const absent = covering
        .filter((leave) => leave.status === LeaveRequestStatus.APPROVED)
        .map((leave) => fullName(leave.employee));
      const pending = covering
        .filter(
          (leave) =>
            leave.status === LeaveRequestStatus.PENDING &&
            !absentIds.has(leave.employee.id),
        )
        .map((leave) => fullName(leave.employee));
      const present = Math.max(peerCount - absentIds.size, 0);
      days.push({
        date: isoDay(day),
        absent: [...new Set(absent)],
        pending: [...new Set(pending)],
        present,
        critical: peerCount > 0 && present === 0,
      });
    }
    return days;
  }

  private async month(
    range: MonthRange,
    leavesWhere: Prisma.LeaveRequestWhereInput,
    projectsWhere: Prisma.ProjectWhereInput,
    /** Entreprises dont les jours de repos (horaire) sont hachurés ; null : horaires généraux. */
    companyIds: (string | null)[],
    /** Employé qui consulte : seulement les événements qui le concernent. Absent : tous. */
    viewer?: Viewer | false,
    /** RH à périmètre limité : événements de tout le personnel ou de ses unités seulement. */
    eventFilter?: EventFilter,
    /** Calendrier du responsable : employés (de son périmètre) dont l'horaire spécifique est indiqué. */
    specificEmployees?: Prisma.EmployeeWhereInput,
  ) {
    const [leaves, events, projects, holidays, schedules] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          ...leavesWhere,
          status: { in: VISIBLE_STATUSES },
          startDate: { lte: range.end },
          endDate: { gte: range.start },
        },
        select: leaveSelect,
        orderBy: [{ startDate: 'asc' }],
      }),
      this.prisma.calendarEvent.findMany({
        where: {
          startDate: { lte: range.end },
          endDate: { gte: range.start },
        },
        orderBy: { startDate: 'asc' },
      }),
      // Seuls le début et la fin d'un projet sont marqués au calendrier.
      this.prisma.project.findMany({
        where: {
          AND: [
            projectsWhere,
            { OR: [{ archivedAt: null }, { archivedAt: { isSet: false } }] },
            {
              OR: [
                { startDate: { gte: range.start, lte: range.end } },
                { endDate: { gte: range.start, lte: range.end } },
              ],
            },
          ],
        },
        select: {
          id: true,
          name: true,
          status: true,
          startDate: true,
          endDate: true,
        },
        orderBy: { startDate: 'asc' },
      }),
      this.prisma.publicHoliday.findMany({
        where: { isActive: true },
        select: { name: true, date: true, isRecurring: true, companyId: true },
      }),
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
    ]);
    const calendar = new MonthWorkCalendar(
      range.start,
      range.end,
      schedules,
      holidays,
    );
    return {
      year: range.year,
      month: range.month,
      leaves: leaves.map((leave) => ({
        id: leave.id,
        status: leave.status,
        startDate: leave.startDate,
        endDate: leave.endDate,
        requestedDays: leave.requestedDays,
        leaveType: leave.leaveType.name,
        employee: {
          id: leave.employee.id,
          employeeNumber: leave.employee.employeeNumber,
          name: fullName(leave.employee),
          team: leave.employee.team?.name ?? null,
        },
        // Repos et jours fériés de la période : non décomptés, donc pas affichés en congé.
        offDays: calendar.offDays(
          leave.startDate,
          leave.endDate,
          leave.employee.companyId ?? null,
          leave.employee.workScheduleId,
        ),
      })),
      events: await this.withAudienceLabels(
        viewer === undefined
          ? eventFilter
            ? events.filter(eventFilter)
            : events
          : viewer
            ? events.filter((event) => eventConcerns(event, viewer))
            : events.filter(
                (event) => audienceOf(event) === CalendarAudience.ALL,
              ),
      ),
      projects,
      holidays: this.holidaysIn(range, await this.withCompanyNames(holidays)),
      // Calendrier personnel : les jours de repos de son horaire spécifique, s'il en a un.
      daysOff: calendar.daysOff(
        (await this.companyNames(companyIds)).map((company) => ({
          ...company,
          workScheduleId: viewer ? viewer.workScheduleId : null,
        })),
      ),
      specificDays: specificEmployees
        ? calendar.specificDays(
            await this.specificPeople(
              specificEmployees,
              schedules.filter((schedule) => schedule.isSpecific),
            ),
          )
        : [],
    };
  }

  /** Employés actifs du périmètre affectés à un horaire spécifique actif. */
  private async specificPeople(
    where: Prisma.EmployeeWhereInput,
    specific: { id: string }[],
  ) {
    if (!specific.length) return [];
    const [employees, names] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          AND: [
            where,
            { status: EmployeeStatus.ACTIVE },
            { workScheduleId: { in: specific.map((item) => item.id) } },
          ],
        },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          companyId: true,
          workScheduleId: true,
          team: { select: { name: true } },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.workSchedule.findMany({
        where: { id: { in: specific.map((item) => item.id) } },
        select: { id: true, name: true },
      }),
    ]);
    const scheduleName = new Map(names.map((item) => [item.id, item.name]));
    return employees.map((employee) => ({
      id: employee.id,
      name: fullName(employee),
      team: employee.team?.name ?? null,
      companyId: employee.companyId ?? null,
      workScheduleId: employee.workScheduleId as string,
      schedule: scheduleName.get(employee.workScheduleId as string) ?? '',
    }));
  }

  /** Entreprises (avec leur nom) dont les jours de repos sont affichés. */
  private async companyNames(companyIds: (string | null)[]) {
    const unique = [...new Set(companyIds)];
    const ids = unique.filter((id): id is string => !!id);
    const companies = ids.length
      ? await this.prisma.company.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(
      companies.map((company) => [company.id, company.name]),
    );
    return unique.map((id) => ({
      id,
      name: id ? (names.get(id) ?? 'Entreprise') : 'Horaire général',
    }));
  }

  /** Un jour férié propre à une entreprise est affiché avec son nom : « Fête locale (Kusa) ». */
  private async withCompanyNames(
    holidays: {
      name: string;
      date: Date;
      isRecurring: boolean;
      companyId?: string | null;
    }[],
  ) {
    const ids = [
      ...new Set(holidays.map((item) => item.companyId).filter(Boolean)),
    ] as string[];
    if (!ids.length) return holidays;
    const companies = await this.prisma.company.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const names = new Map(
      companies.map((company) => [company.id, company.name]),
    );
    return holidays.map((holiday) =>
      holiday.companyId && names.has(holiday.companyId)
        ? {
            ...holiday,
            name: `${holiday.name} (${names.get(holiday.companyId)})`,
          }
        : holiday,
    );
  }

  /** Jours fériés du mois : annuels (même jour chaque année) ou à date unique. */
  private holidaysIn(
    range: MonthRange,
    holidays: { name: string; date: Date; isRecurring: boolean }[],
  ) {
    return holidays
      .map((holiday) => {
        const date = holiday.isRecurring
          ? new Date(
              Date.UTC(
                range.year,
                holiday.date.getUTCMonth(),
                holiday.date.getUTCDate(),
              ),
            )
          : holiday.date;
        return { name: holiday.name, date };
      })
      .filter(
        (holiday) => holiday.date >= range.start && holiday.date <= range.end,
      )
      .map((holiday) => ({ name: holiday.name, date: isoDay(holiday.date) }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Projets d'un employé : ceux de son équipe et ceux dont il est membre. */
  private projectsOf(
    employeeId: string,
    teamId: string | null,
  ): Prisma.ProjectWhereInput {
    return {
      OR: [
        { members: { some: { employeeId } } },
        ...(teamId ? [{ teamId }] : []),
      ],
    };
  }

  private monthRange(year: number, month: number): MonthRange {
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('Year must be between 2000 and 2100');
    }
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException('Month must be between 1 and 12');
    }
    return {
      year,
      month,
      start: new Date(Date.UTC(year, month - 1, 1)),
      end: new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)),
    };
  }

  private async eventData(dto: CalendarEventDto) {
    const startDate = parseDay(dto.startDate);
    const endDate = parseDay(dto.endDate);
    if (endDate < startDate) {
      throw new BadRequestException('The event must end on or after its start');
    }
    const description = dto.description?.trim();
    const audience = dto.audience ?? CalendarAudience.ALL;
    const targetIds =
      audience === CalendarAudience.ALL
        ? []
        : [...new Set(dto.targetIds ?? [])];
    if (audience !== CalendarAudience.ALL) {
      if (!targetIds.length) {
        throw new BadRequestException(
          'Choose at least one recipient for the event',
        );
      }
      if ((await this.countTargets(targetIds)) !== targetIds.length) {
        throw new BadRequestException(
          'Some recipients of the event were not found',
        );
      }
    }
    return {
      title: dto.title.trim(),
      type: dto.type,
      startDate,
      endDate,
      description: description || null,
      audience,
      targetIds,
    };
  }

  /** Tous les éléments choisis existent-ils (entreprises, branches, départements, équipes, employés) ? */
  private async countTargets(ids: string[]): Promise<number> {
    const where = { id: { in: ids } };
    const counts = await Promise.all([
      this.prisma.company.count({ where }),
      this.prisma.branch.count({ where }),
      this.prisma.department.count({ where }),
      this.prisma.team.count({ where }),
      this.prisma.employee.count({ where }),
    ]);
    return counts.reduce((sum, count) => sum + count, 0);
  }

  /** Public lisible : « Entreprise : … · Branche : Tunis · Département : Ventes · Équipe web · Personnes : … ». */
  private async withAudienceLabels(events: CalendarEvent[]) {
    const ids = [
      ...new Set(
        events
          .filter((event) => audienceOf(event) !== CalendarAudience.ALL)
          .flatMap((event) => event.targetIds ?? []),
      ),
    ];
    const where = { id: { in: ids } };
    const [companies, branches, departments, teams, employees] = ids.length
      ? await Promise.all([
          this.prisma.company.findMany({
            where,
            select: { id: true, name: true },
          }),
          this.prisma.branch.findMany({
            where,
            select: { id: true, name: true },
          }),
          this.prisma.department.findMany({
            where,
            select: { id: true, name: true },
          }),
          this.prisma.team.findMany({
            where,
            select: { id: true, name: true },
          }),
          this.prisma.employee.findMany({
            where,
            select: { id: true, firstName: true, lastName: true },
          }),
        ])
      : [[], [], [], [], []];
    const kinds: [string, Map<string, string>][] = [
      ['Entreprise', new Map(companies.map((item) => [item.id, item.name]))],
      ['Branche', new Map(branches.map((item) => [item.id, item.name]))],
      ['Département', new Map(departments.map((item) => [item.id, item.name]))],
      ['Équipe', new Map(teams.map((item) => [item.id, item.name]))],
      [
        'Personnes',
        new Map(employees.map((item) => [item.id, fullName(item)])),
      ],
    ];
    return events.map((event) => {
      const audience = audienceOf(event);
      const targetIds = event.targetIds ?? [];
      const segments = kinds
        .map(([prefix, names]) => {
          const list = targetIds
            .map((id) => names.get(id))
            .filter((name): name is string => !!name);
          if (!list.length) return '';
          // « Équipe web » plutôt que « Équipe : Équipe web ».
          return list.every((name) =>
            name.toLowerCase().startsWith(prefix.toLowerCase()),
          )
            ? list.join(', ')
            : `${prefix} : ${list.join(', ')}`;
        })
        .filter(Boolean);
      const audienceLabel =
        audience === CalendarAudience.ALL
          ? 'Tout le personnel'
          : segments.join(' · ') || 'Personne';
      return { ...event, audience, targetIds, audienceLabel };
    });
  }

  /**
   * Notifie les comptes actifs des employés concernés (sauf l'auteur) : ceux choisis, et ceux
   * des entreprises, branches, départements et équipes choisis (avec leurs sous-niveaux).
   */
  private async notifyAudience(
    event: CalendarEvent & { audience: CalendarAudience },
    authorUserId: string,
    /** Périmètre de l'auteur : « tout le personnel » = tout le personnel de son périmètre. */
    limit?: Prisma.EmployeeWhereInput,
  ): Promise<number> {
    const targets = event.targetIds ?? [];
    let scope: Prisma.EmployeeWhereInput = {};
    if (event.audience !== CalendarAudience.ALL) {
      const departments = await this.prisma.department.findMany({
        where: {
          OR: [
            { id: { in: targets } },
            { branchId: { in: targets } },
            { companyId: { in: targets } },
            { branch: { is: { companyId: { in: targets } } } },
          ],
        },
        select: { id: true },
      });
      const departmentIds = departments.map((item) => item.id);
      const teams = await this.prisma.team.findMany({
        where: {
          OR: [
            { id: { in: targets } },
            { departmentId: { in: departmentIds } },
          ],
        },
        select: { id: true },
      });
      scope = {
        OR: [
          { id: { in: targets } },
          { companyId: { in: targets } },
          { branchId: { in: targets } },
          { branch: { is: { companyId: { in: targets } } } },
          { departmentId: { in: departmentIds } },
          { teamId: { in: teams.map((item) => item.id) } },
        ],
      };
    }
    const employees = await this.prisma.employee.findMany({
      where: {
        ...scope,
        status: EmployeeStatus.ACTIVE,
        userId: { not: null },
        ...(limit ? { AND: [limit] } : {}),
      },
      select: { userId: true },
    });
    const userIds = [
      ...new Set(
        employees
          .map((employee) => employee.userId)
          .filter((id): id is string => !!id && id !== authorUserId),
      ),
    ];
    if (!userIds.length) return 0;
    const start = isoDay(event.startDate).split('-').reverse().join('/');
    const end = isoDay(event.endDate).split('-').reverse().join('/');
    const period = start === end ? `le ${start}` : `du ${start} au ${end}`;
    await this.prisma.notification.createMany({
      data: userIds.map((userId) => ({
        userId,
        type: NotificationType.CALENDAR_EVENT,
        title: 'Nouvel événement au calendrier',
        message: `${event.title} ${period}.${event.description ? ` ${event.description}` : ''}`,
        entityId: event.id,
      })),
    });
    return userIds.length;
  }

  private async findEvent(id: string) {
    const event = await this.prisma.calendarEvent.findUnique({
      where: { id },
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    return event;
  }
}
