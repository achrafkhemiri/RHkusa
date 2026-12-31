import { EmployeeStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeScopeWhere,
  keepVisible,
  scopeFor,
  visibleUnits,
} from '../auth/data-scope';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Organisation proposée dans un choix hiérarchique (entreprises > branches > départements >
 * équipes > employés actifs), limitée au périmètre de `permission` : seules les unités couvertes
 * en entier sont proposées, et les employés que l'utilisateur peut viser.
 * Sans utilisateur (tâches internes, tests) : toute l'organisation.
 */
export async function organizationAudiences(
  prisma: PrismaService,
  user: AuthenticatedUser | undefined,
  permission: string,
) {
  const scope = user ? scopeFor(user, permission) : null;
  const visible = scope ? await visibleUnits(prisma, scope) : null;
  const employeeScope = scope ? employeeScopeWhere(scope, user?.id) : undefined;
  const [allCompanies, allBranches, allDepartments, allTeams, employees] =
    await Promise.all([
      prisma.company.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      prisma.branch.findMany({
        select: { id: true, name: true, companyId: true },
        orderBy: { name: 'asc' },
      }),
      prisma.department.findMany({
        select: { id: true, name: true, branchId: true, companyId: true },
        orderBy: { name: 'asc' },
      }),
      prisma.team.findMany({
        select: { id: true, name: true, departmentId: true },
        orderBy: { name: 'asc' },
      }),
      prisma.employee.findMany({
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
  // Seulement les unités couvertes : on ne vise pas une unité hors périmètre.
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
      name: `${employee.firstName} ${employee.lastName}`.trim(),
      group: employee.team?.name ?? employee.department?.name ?? null,
      companyId: employee.companyId ?? null,
      branchId: employee.branchId ?? null,
      departmentId: employee.departmentId ?? null,
      teamId: employee.teamId ?? null,
    })),
  };
}
