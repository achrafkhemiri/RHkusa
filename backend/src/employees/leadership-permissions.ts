import { ConflictException } from '@nestjs/common';
import {
  EmployeeHistoryType,
  LeadershipPermissionMode,
  Prisma,
} from '@prisma/client';
import { ADMIN_ROLE_CODE } from '../configuration/configuration.permissions';
import { isLeadershipRole } from '../roles/leadership-roles';
import { PERSONAL_EXTRA_CODES } from '../roles/permission-catalog';
import { currentLeadership, Leadership } from './leadership';

/**
 * Permissions d'un responsable (directeur de branche, chef de département, chef d'équipe).
 *
 * - Fusionner (MERGE) : il garde les permissions de son rôle d'origine et reçoit celles du poste.
 * - Remplacer (REPLACE) : seules les permissions du poste comptent tant qu'il dirige.
 *
 * Le rôle d'origine n'est jamais retiré du compte : en mode Remplacer, il est seulement
 * mis de côté par le calcul des droits (auth/user-access). Une sauvegarde est prise à la
 * nomination ; quand l'employé ne dirige plus rien, son rôle d'origine reprend effet et les
 * permissions retirées de ce rôle entre-temps lui sont rendues à titre personnel.
 */

type Client = Prisma.TransactionClient;

export const LEADERSHIP_MODE_LABELS: Record<LeadershipPermissionMode, string> =
  {
    MERGE: 'fusionnées avec celles de son rôle d’origine',
    REPLACE: 'remplacées par celles du poste (rôle d’origine mis de côté)',
  };

/** Titulaires actuels des unités visées : ils seront remplacés. */
export async function holdersOf(
  client: Client,
  target: Partial<Leadership>,
): Promise<string[]> {
  const [company, branch, department, team] = await Promise.all([
    target.companyId
      ? client.company.findUnique({
          where: { id: target.companyId },
          select: { directorEmployeeId: true },
        })
      : null,
    target.branchId
      ? client.branch.findUnique({
          where: { id: target.branchId },
          select: { directorEmployeeId: true },
        })
      : null,
    target.departmentId
      ? client.department.findUnique({
          where: { id: target.departmentId },
          select: { managerEmployeeId: true },
        })
      : null,
    target.teamId
      ? client.team.findUnique({
          where: { id: target.teamId },
          select: { leadEmployeeId: true },
        })
      : null,
  ]);
  return [
    company?.directorEmployeeId,
    branch?.directorEmployeeId,
    department?.managerEmployeeId,
    team?.leadEmployeeId,
  ].filter((id): id is string => Boolean(id));
}

function titlesOf(leadership: Leadership): string[] {
  return [
    leadership.companyId ? 'directeur d’entreprise' : null,
    leadership.branchId ? 'directeur de branche' : null,
    leadership.departmentId ? 'chef de département' : null,
    leadership.teamId ? 'chef d’équipe' : null,
  ].filter((title): title is string => Boolean(title));
}

const roleLinkSelect = {
  roleId: true,
  extraPermissions: true,
  role: {
    select: {
      id: true,
      code: true,
      name: true,
      permissions: { select: { permission: { select: { code: true } } } },
    },
  },
} satisfies Prisma.UserRoleSelect;

type RoleLink = Prisma.UserRoleGetPayload<{ select: typeof roleLinkSelect }>;

/** Rôles d'origine : ceux du compte, hors rôles de responsabilité. */
function originRoles(links: RoleLink[]): RoleLink[] {
  return links.filter((link) => !isLeadershipRole(link.role.code));
}

function snapshotOf(links: RoleLink[]) {
  return originRoles(links).map((link) => ({
    roleId: link.role.id,
    roleCode: link.role.code,
    roleName: link.role.name,
    permissions: link.role.permissions.map(({ permission }) => permission.code),
    extraPermissions: link.extraPermissions ?? [],
  }));
}

/**
 * Un responsable remplacé ou retiré retrouve son rôle d'origine : sans rôle d'origine, il
 * n'aurait plus aucune permission. Le remplacement est alors refusé tant qu'on ne lui en a
 * pas attribué un (sur sa fiche), ou qu'il n'est pas désactivé (il n'a alors plus de droits).
 */
export async function assertHoldersHaveOriginRole(
  client: Client,
  employeeIds: readonly (string | null | undefined)[],
): Promise<void> {
  const ids = [...new Set(employeeIds.filter((id): id is string => !!id))];
  if (ids.length === 0) return;
  const holders = await client.employee.findMany({
    // Un employé désactivé n'a plus de droits : il peut être remplacé.
    where: { id: { in: ids }, status: 'ACTIVE' },
    select: {
      firstName: true,
      lastName: true,
      userId: true,
      user: {
        select: { roles: { select: { role: { select: { code: true } } } } },
      },
    },
  });
  const missing = holders.find(
    (holder) =>
      holder.userId &&
      !(holder.user?.roles ?? []).some(
        ({ role }) => !isLeadershipRole(role.code),
      ),
  );
  if (missing) {
    throw new ConflictException(
      `${missing.firstName} ${missing.lastName} n’a pas de rôle d’origine : attribuez-lui un rôle d’origine sur sa fiche avant de le remplacer, ou désactivez sa fiche.`,
    );
  }
}

export interface LeadershipSyncOptions {
  actorId?: string | null;
  /** Mode choisi lors de la nomination ou de la modification, par employé. */
  modes?: Record<string, LeadershipPermissionMode | undefined>;
  /** Le rôle d'origine a été changé volontairement : la sauvegarde est reprise. */
  refreshBackup?: readonly string[];
}

/**
 * À appeler après tout changement de responsable (nomination, remplacement, départ) pour
 * chaque employé concerné : sauvegarde à la nomination, rétablissement au départ, historique.
 */
export async function syncLeadershipPermissions(
  client: Client,
  employeeIds: readonly (string | null | undefined)[],
  options: LeadershipSyncOptions = {},
): Promise<void> {
  const ids = [...new Set(employeeIds.filter((id): id is string => !!id))];
  for (const employeeId of ids) {
    await syncOne(client, employeeId, options);
  }
}

async function syncOne(
  client: Client,
  employeeId: string,
  options: LeadershipSyncOptions,
): Promise<void> {
  const employee = await client.employee.findUnique({
    where: { id: employeeId },
    select: {
      id: true,
      userId: true,
      leadershipPermissionMode: true,
      leadershipBackup: true,
      user: { select: { roles: { select: roleLinkSelect } } },
    },
  });
  if (!employee) return;
  const leadership = await currentLeadership(client, employeeId);
  const titles = titlesOf(leadership);
  const leads = titles.length > 0;
  const previousMode =
    employee.leadershipPermissionMode ?? LeadershipPermissionMode.MERGE;
  const requested = options.modes?.[employeeId];
  const mode = requested ?? previousMode;
  const links = employee.user?.roles ?? [];
  const history = (description: string) =>
    client.employeeHistory.create({
      data: {
        employeeId,
        actorId: options.actorId ?? null,
        type: EmployeeHistoryType.POSITION_CHANGED,
        description,
      },
    });

  if (requested && requested !== employee.leadershipPermissionMode) {
    await client.employee.update({
      where: { id: employeeId },
      data: { leadershipPermissionMode: requested },
    });
  }

  if (leads) {
    const backup = employee.leadershipBackup;
    if (!backup || options.refreshBackup?.includes(employeeId)) {
      const roles = snapshotOf(links);
      await client.employee.update({
        where: { id: employeeId },
        data: { leadershipBackup: { roles, mode, savedAt: new Date() } },
      });
      const origin = roles.length
        ? roles
            .map(
              (role) =>
                `« ${role.roleName} » (${role.permissions.length + role.extraPermissions.length} permission(s))`,
            )
            .join(', ')
        : 'aucun';
      await history(
        backup
          ? `Rôle d’origine sauvegardé à nouveau : ${origin}`
          : `Nommé ${titles.join(', ')} : permissions ${LEADERSHIP_MODE_LABELS[mode]}. Rôle d’origine sauvegardé : ${origin}`,
      );
    } else if (requested && requested !== previousMode) {
      await client.employee.update({
        where: { id: employeeId },
        data: { leadershipBackup: { ...backup, mode } },
      });
      await history(
        `Permissions de responsable : ${LEADERSHIP_MODE_LABELS[mode]}`,
      );
    }
    return;
  }

  // Il ne dirige plus rien : le rôle d'origine reprend effet, tel qu'il était à la nomination.
  const backup = employee.leadershipBackup;
  if (!backup) return;
  const restored: string[] = [];
  const returned: string[] = [];
  if (employee.userId) {
    const current = originRoles(links);
    for (const saved of backup.roles) {
      if (saved.roleCode === ADMIN_ROLE_CODE) continue;
      let link = current.find((item) => item.roleId === saved.roleId);
      if (!link) {
        // Rôle d'origine absent (et aucun autre rôle choisi depuis) : il est rendu.
        if (current.length > 0) continue;
        const exists = await client.role.findUnique({
          where: { id: saved.roleId },
          select: { id: true },
        });
        if (!exists) continue;
        await client.userRole.create({
          data: {
            userId: employee.userId,
            roleId: saved.roleId,
            extraPermissions: saved.extraPermissions,
          },
        });
        restored.push(saved.roleName);
        continue;
      }
      // Permissions retirées du rôle pendant la nomination : rendues à titre personnel.
      const now = new Set([
        ...link.role.permissions.map(({ permission }) => permission.code),
        ...(link.extraPermissions ?? []),
      ]);
      const missing = [...saved.permissions, ...saved.extraPermissions].filter(
        (code) => !now.has(code) && PERSONAL_EXTRA_CODES.has(code),
      );
      if (missing.length) {
        link = {
          ...link,
          extraPermissions: [
            ...new Set([...(link.extraPermissions ?? []), ...missing]),
          ],
        };
        await client.userRole.update({
          where: {
            userId_roleId: { userId: employee.userId, roleId: saved.roleId },
          },
          data: { extraPermissions: link.extraPermissions },
        });
        returned.push(...missing);
      }
    }
  }
  await client.employee.update({
    where: { id: employeeId },
    data: { leadershipBackup: null },
  });
  const names = backup.roles.map((role) => `« ${role.roleName} »`).join(', ');
  await history(
    [
      `N’est plus responsable : rôle d’origine ${names || '(aucun)'} rétabli avec ses permissions`,
      restored.length ? `rôle rendu : ${restored.join(', ')}` : '',
      returned.length
        ? `permissions rendues à titre personnel : ${[...new Set(returned)].join(', ')}`
        : '',
    ]
      .filter(Boolean)
      .join(' ; '),
  );
}
