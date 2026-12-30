import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { DataScope, Prisma, UserStatus } from '@prisma/client';
import { LEADERSHIP_DATA_SCOPES } from '../auth/data-scope';
import {
  ADMIN_ROLE_CODE,
  assertMayChangeConfigAccess,
} from '../configuration/configuration.permissions';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoleDto } from './dto/create-role.dto';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextSequentialCode,
} from '../common/sequential-code';
import {
  ensureLeadershipRoles,
  isLeadershipRole,
  LEADERSHIP_ROLE_CODES,
} from './leadership-roles';
import {
  IMPLIED_PERMISSIONS,
  PERMISSION_CATALOG,
  PERSONAL_EXTRA_CODES,
  syncPermissionCatalog,
  withImpliedPermissions,
} from './permission-catalog';

const roleInclude = {
  permissions: {
    include: { permission: true },
  },
} as const;

/**
 * Rôles du système, utilisés par le code (notifications, workflows, comptes par défaut,
 * responsabilités de l'organigramme) : ils ne se suppriment pas.
 */
const SYSTEM_ROLE_CODES = [
  ADMIN_ROLE_CODE,
  'HR_MANAGER',
  'EMPLOYEE',
  ...LEADERSHIP_ROLE_CODES,
];

@Injectable()
export class RolesService implements OnModuleInit {
  private readonly logger = new Logger(RolesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Au démarrage : le catalogue des permissions est mis à jour (nouvelles permissions,
   * descriptions), puis les rôles de responsabilité sont créés s'ils manquent.
   */
  async onModuleInit(): Promise<void> {
    try {
      const sync = await syncPermissionCatalog(this.prisma);
      if (sync.created.length > 0) {
        this.logger.log(
          `Permissions ajoutées au catalogue : ${sync.created.join(', ')}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Catalogue des permissions non synchronisé : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    try {
      const created = await ensureLeadershipRoles(this.prisma);
      if (created > 0) {
        this.logger.log(`${created} rôle(s) de responsabilité créé(s).`);
      }
    } catch (error) {
      this.logger.warn(
        `Rôles de responsabilité non vérifiés : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    try {
      await this.ensureDataScopes();
    } catch (error) {
      this.logger.warn(
        `Périmètres des rôles non vérifiés : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Rôle sans périmètre enregistré (créé avant les périmètres) : un rôle de responsabilité voit
   * l'unité qu'il dirige ; les autres gardent l'accès à toute l'organisation qu'ils avaient.
   */
  private async ensureDataScopes(): Promise<void> {
    const unset = {
      OR: [{ dataScope: null }, { dataScope: { isSet: false } }],
    } satisfies Prisma.RoleWhereInput;
    for (const [code, dataScope] of Object.entries(LEADERSHIP_DATA_SCOPES)) {
      await this.prisma.role.updateMany({
        where: { code, ...unset },
        data: { dataScope },
      });
    }
    await this.prisma.role.updateMany({
      where: unset,
      data: { dataScope: DataScope.ALL },
    });
  }

  async list() {
    const [roles, holders] = await Promise.all([
      this.prisma.role.findMany({
        include: { ...roleInclude, _count: { select: { users: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.leadershipHolders(),
    ]);

    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
      dataScope: this.scopeOf(role),
      // Rôle de responsabilité : nombre d'employés qui dirigent une unité de ce niveau.
      userCount: isLeadershipRole(role.code)
        ? (holders[role.code] ?? 0)
        : role._count.users,
      isSystem: SYSTEM_ROLE_CODES.includes(role.code),
      isLeadership: isLeadershipRole(role.code),
      permissions: role.permissions.map(({ permission }) => ({
        id: permission.id,
        code: permission.code,
        description: permission.description,
      })),
    }));
  }

  /** Nombre d'employés distincts par rôle de responsabilité, d'après l'organigramme. */
  private async leadershipHolders(): Promise<Record<string, number>> {
    const [companies, branches, departments, teams] = await Promise.all([
      this.prisma.company.findMany({ select: { directorEmployeeId: true } }),
      this.prisma.branch.findMany({ select: { directorEmployeeId: true } }),
      this.prisma.department.findMany({ select: { managerEmployeeId: true } }),
      this.prisma.team.findMany({ select: { leadEmployeeId: true } }),
    ]);
    const distinct = (ids: (string | null)[]) =>
      new Set(ids.filter((id): id is string => Boolean(id))).size;
    return {
      COMPANY_DIRECTOR: distinct(
        companies.map((item) => item.directorEmployeeId),
      ),
      BRANCH_DIRECTOR: distinct(
        branches.map((item) => item.directorEmployeeId),
      ),
      DEPARTMENT_HEAD: distinct(
        departments.map((item) => item.managerEmployeeId),
      ),
      TEAM_LEAD: distinct(teams.map((item) => item.leadEmployeeId)),
    };
  }

  /**
   * Permissions dans l'ordre du catalogue, avec leur module, leur ressource et leur niveau
   * (lecture seule, gestion, libre-service) ; une permission inconnue du catalogue est classée « Autres ».
   */
  async permissions() {
    const stored = await this.prisma.permission.findMany({
      select: { id: true, code: true, description: true },
    });
    const order = new Map(
      PERMISSION_CATALOG.map((entry, index) => [entry.code, index]),
    );
    return stored
      .map((permission) => {
        const entry = PERMISSION_CATALOG.find(
          (item) => item.code === permission.code,
        );
        return {
          ...permission,
          module: entry?.module ?? 'other',
          moduleLabel: entry?.moduleLabel ?? 'Autres',
          resource: entry?.resource ?? permission.code,
          resourceLabel:
            entry?.resourceLabel ?? permission.description ?? permission.code,
          resourceHint: entry?.resourceHint ?? null,
          level: entry?.level ?? 'manage',
          // Réservée au super administrateur : jamais en permission en plus d'une personne.
          superAdminOnly: entry?.superAdminOnly ?? false,
        };
      })
      .sort(
        (first, second) =>
          (order.get(first.code) ?? Number.MAX_SAFE_INTEGER) -
            (order.get(second.code) ?? Number.MAX_SAFE_INTEGER) ||
          first.code.localeCompare(second.code),
      );
  }

  async create(dto: CreateRoleDto, actorId: string) {
    const permissionIds = await this.withImpliedPermissions(
      dto.permissionIds ?? [],
    );
    await assertMayChangeConfigAccess(this.prisma, actorId, { permissionIds });

    const { prefix, width } = CODE_PREFIXES.role;
    try {
      const role = await createWithSequentialCode({
        nextCode: async () =>
          nextSequentialCode(
            prefix,
            (
              await this.prisma.role.findMany({
                where: { code: { startsWith: `${prefix}-` } },
                select: { code: true },
              })
            ).map((item) => item.code),
            width,
          ),
        create: (code) =>
          this.prisma.role.create({
            data: {
              code,
              name: dto.name.trim(),
              dataScope: dto.dataScope ?? DataScope.DEPARTMENT,
              permissions: {
                create: permissionIds.map((permissionId) => ({
                  permission: { connect: { id: permissionId } },
                })),
              },
            },
            include: roleInclude,
          }),
      });

      return this.toRoleResponse(role);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('A role with this code already exists');
      }
      throw error;
    }
  }

  async updatePermissions(
    id: string,
    permissionIds: string[],
    actorId: string,
  ) {
    permissionIds = await this.withImpliedPermissions(permissionIds);
    await assertMayChangeConfigAccess(this.prisma, actorId, {
      permissionIds,
      roleId: id,
    });

    try {
      const currentRole = await this.prisma.role.findUnique({
        where: { id },
        select: { id: true, code: true },
      });

      if (!currentRole) {
        throw new NotFoundException('Role not found');
      }

      // Le super administrateur a toujours toutes les permissions : son rôle est verrouillé.
      if (currentRole.code === ADMIN_ROLE_CODE) {
        throw new BadRequestException(
          'Le rôle Super administrateur a toujours toutes les permissions : il ne se modifie pas.',
        );
      }

      const role = await this.prisma.role.update({
        where: { id },
        data: {
          permissions: {
            deleteMany: {},
            create: permissionIds.map((permissionId) => ({
              permission: { connect: { id: permissionId } },
            })),
          },
        },
        include: roleInclude,
      });

      return this.toRoleResponse(role);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('Role not found');
      }
      throw error;
    }
  }

  /**
   * Vérifie que les permissions existent et ajoute la lecture des ressources gérées
   * (« Lecture et gestion » enregistre toujours les deux niveaux).
   */
  private async withImpliedPermissions(
    permissionIds: string[],
  ): Promise<string[]> {
    const requested = [...new Set(permissionIds)];
    if (requested.length === 0) {
      return [];
    }

    const permissions = await this.prisma.permission.findMany({
      where: { id: { in: requested } },
      select: { id: true, code: true },
    });

    if (permissions.length !== requested.length) {
      throw new BadRequestException('One or more permission IDs do not exist');
    }

    const impliedCodes = permissions
      .flatMap((permission) => IMPLIED_PERMISSIONS[permission.code] ?? [])
      .filter((code) => !permissions.some((item) => item.code === code));
    if (impliedCodes.length === 0) {
      return requested;
    }
    const implied = await this.prisma.permission.findMany({
      where: { code: { in: impliedCodes } },
      select: { id: true },
    });
    return [...new Set([...requested, ...implied.map((item) => item.id)])];
  }

  /**
   * Niveau de visibilité du rôle : ses propres données, son équipe, son département, sa branche,
   * son entreprise ou toute l'organisation. Le super administrateur voit toujours tout.
   */
  async updateScope(id: string, dataScope: DataScope) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, code: true },
    });
    if (!role) {
      throw new NotFoundException('Rôle introuvable.');
    }
    if (role.code === ADMIN_ROLE_CODE && dataScope !== DataScope.ALL) {
      throw new BadRequestException(
        'Le rôle Super administrateur voit toujours toute l’organisation.',
      );
    }
    const updated = await this.prisma.role.update({
      where: { id },
      data: { dataScope },
      include: roleInclude,
    });
    return this.toRoleResponse(updated);
  }

  /**
   * Personnes qui ont ce rôle (attribué à leur compte) : nom, matricule et périmètre propre
   * éventuel, qui remplace pour elles celui du rôle.
   */
  async members(id: string) {
    await this.requireRole(id);
    const links = await this.prisma.userRole.findMany({
      where: { roleId: id },
      select: {
        dataScope: true,
        extraPermissions: true,
        user: {
          select: {
            id: true,
            email: true,
            status: true,
            employee: {
              select: { firstName: true, lastName: true, employeeNumber: true },
            },
          },
        },
      },
    });
    return links
      .map(({ dataScope, extraPermissions, user }) => ({
        userId: user.id,
        email: user.email,
        active: user.status === UserStatus.ACTIVE,
        name: user.employee
          ? `${user.employee.firstName} ${user.employee.lastName}`.trim()
          : user.email,
        employeeNumber: user.employee?.employeeNumber ?? null,
        dataScope: dataScope ?? null,
        extraPermissions: (extraPermissions ?? []).filter((code) =>
          PERSONAL_EXTRA_CODES.has(code),
        ),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  /**
   * Périmètre propre à une personne pour ce rôle (ex. un RH qui ne voit que son équipe,
   * un autre tout son département) ; null : elle reprend celui du rôle.
   */
  async updateMemberScope(
    id: string,
    userId: string,
    dataScope: DataScope | null,
  ) {
    const role = await this.requireRole(id);
    if (
      role.code === ADMIN_ROLE_CODE &&
      dataScope !== null &&
      dataScope !== DataScope.ALL
    ) {
      throw new BadRequestException(
        'Le rôle Super administrateur voit toujours toute l’organisation.',
      );
    }
    const link = await this.prisma.userRole.findUnique({
      where: { userId_roleId: { userId, roleId: id } },
      select: { id: true },
    });
    if (!link) {
      throw new NotFoundException('Cette personne n’a pas ce rôle.');
    }
    await this.prisma.userRole.update({
      where: { id: link.id },
      data: { dataScope },
    });
    return { userId, dataScope };
  }

  /**
   * Permissions en plus pour une personne de ce rôle (ex. un employé qui gère aussi les
   * présences) : elles s'ajoutent à celles du rôle, avec le même périmètre. La gestion
   * entraîne la lecture ; celles que le rôle donne déjà ne sont pas enregistrées.
   */
  async updateMemberPermissions(
    id: string,
    userId: string,
    permissionCodes: string[],
  ) {
    const role = await this.requireRole(id);
    if (role.code === ADMIN_ROLE_CODE) {
      throw new BadRequestException(
        'Le rôle Super administrateur a déjà toutes les permissions.',
      );
    }
    const refused = permissionCodes.filter(
      (code) => !PERSONAL_EXTRA_CODES.has(code),
    );
    if (refused.length > 0) {
      throw new BadRequestException(
        `Ces permissions ne s’ajoutent pas à une personne (libre-service, rôles ou configuration : à régler dans un rôle) : ${refused.join(', ')}.`,
      );
    }
    const link = await this.prisma.userRole.findUnique({
      where: { userId_roleId: { userId, roleId: id } },
      select: { id: true },
    });
    if (!link) {
      throw new NotFoundException('Cette personne n’a pas ce rôle.');
    }
    const held = await this.prisma.rolePermission.findMany({
      where: { roleId: id },
      select: { permission: { select: { code: true } } },
    });
    const fromRole = new Set(held.map(({ permission }) => permission.code));
    const extraPermissions = [...withImpliedPermissions(permissionCodes)]
      .filter((code) => !fromRole.has(code))
      .sort();
    await this.prisma.userRole.update({
      where: { id: link.id },
      data: { extraPermissions },
    });
    return { userId, extraPermissions };
  }

  private async requireRole(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true, code: true },
    });
    if (!role) {
      throw new NotFoundException('Rôle introuvable.');
    }
    return role;
  }

  /** Périmètre enregistré ; à défaut, celui appliqué par le contrôle d'accès. */
  private scopeOf(role: { code: string; dataScope: DataScope | null }) {
    if (role.code === ADMIN_ROLE_CODE) return DataScope.ALL;
    return role.dataScope ?? DataScope.ALL;
  }

  async rename(id: string, name: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!role) {
      throw new NotFoundException('Rôle introuvable.');
    }
    const updated = await this.prisma.role.update({
      where: { id },
      data: { name },
      include: roleInclude,
    });
    return this.toRoleResponse(updated);
  }

  /** Supprime un rôle personnalisé qui n'est attribué à aucun compte. */
  async remove(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      select: {
        id: true,
        code: true,
        name: true,
        _count: { select: { users: true } },
      },
    });
    if (!role) {
      throw new NotFoundException('Rôle introuvable.');
    }
    if (SYSTEM_ROLE_CODES.includes(role.code)) {
      throw new BadRequestException(
        `Le rôle « ${role.name} » est un rôle du système : il ne peut pas être supprimé.`,
      );
    }
    if (role._count.users > 0) {
      throw new BadRequestException(
        `Le rôle « ${role.name} » est attribué à ${role._count.users} compte(s) : changez d’abord leur rôle (Employés › Modifier).`,
      );
    }
    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      // Ses spécialités restent, communes à tous les postes.
      this.prisma.qualification.updateMany({
        where: { roleId: id },
        data: { roleId: null },
      }),
      this.prisma.role.delete({ where: { id } }),
    ]);
    return { id };
  }

  private toRoleResponse(
    role: Prisma.RoleGetPayload<{ include: typeof roleInclude }>,
  ) {
    return {
      id: role.id,
      code: role.code,
      name: role.name,
      dataScope: this.scopeOf(role),
      permissions: role.permissions.map(({ permission }) => ({
        id: permission.id,
        code: permission.code,
        description: permission.description,
      })),
    };
  }
}
