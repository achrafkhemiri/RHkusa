import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ADMIN_ROLE_CODE,
  assertMayChangeConfigAccess,
} from '../configuration/configuration.permissions';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoleDto } from './dto/create-role.dto';
import {
  ensureLeadershipRoles,
  isLeadershipRole,
  LEADERSHIP_ROLE_CODES,
} from './leadership-roles';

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

  /** Les rôles de responsabilité existent dès le démarrage de l'application. */
  async onModuleInit(): Promise<void> {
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
  }

  async list() {
    const [roles, holders] = await Promise.all([
      this.prisma.role.findMany({
        include: { ...roleInclude, _count: { select: { users: true } } },
        orderBy: { code: 'asc' },
      }),
      this.leadershipHolders(),
    ]);

    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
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
    const [branches, departments, teams] = await Promise.all([
      this.prisma.branch.findMany({ select: { directorEmployeeId: true } }),
      this.prisma.department.findMany({ select: { managerEmployeeId: true } }),
      this.prisma.team.findMany({ select: { leadEmployeeId: true } }),
    ]);
    const distinct = (ids: (string | null)[]) =>
      new Set(ids.filter((id): id is string => Boolean(id))).size;
    return {
      BRANCH_DIRECTOR: distinct(
        branches.map((item) => item.directorEmployeeId),
      ),
      DEPARTMENT_HEAD: distinct(
        departments.map((item) => item.managerEmployeeId),
      ),
      TEAM_LEAD: distinct(teams.map((item) => item.leadEmployeeId)),
    };
  }

  permissions() {
    return this.prisma.permission.findMany({
      orderBy: { code: 'asc' },
      select: { id: true, code: true, description: true },
    });
  }

  async create(dto: CreateRoleDto, actorId: string) {
    const permissionIds = dto.permissionIds ?? [];
    await this.ensurePermissionsExist(permissionIds);
    await assertMayChangeConfigAccess(this.prisma, actorId, { permissionIds });

    try {
      const role = await this.prisma.role.create({
        data: {
          code: dto.code,
          name: dto.name,
          permissions: {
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
    await this.ensurePermissionsExist(permissionIds);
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

  private async ensurePermissionsExist(permissionIds: string[]): Promise<void> {
    if (permissionIds.length === 0) {
      return;
    }

    const permissions = await this.prisma.permission.findMany({
      where: { id: { in: permissionIds } },
      select: { id: true },
    });

    if (permissions.length !== permissionIds.length) {
      throw new BadRequestException('One or more permission IDs do not exist');
    }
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
      permissions: role.permissions.map(({ permission }) => ({
        id: permission.id,
        code: permission.code,
        description: permission.description,
      })),
    };
  }
}
