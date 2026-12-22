import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ADMIN_ROLE_CODE,
  assertMayChangeConfigAccess,
} from '../configuration/configuration.permissions';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoleDto } from './dto/create-role.dto';

const roleInclude = {
  permissions: {
    include: { permission: true },
  },
} as const;

/** Rôles du système, utilisés par le code (notifications, workflows, comptes par défaut). */
const SYSTEM_ROLE_CODES = [ADMIN_ROLE_CODE, 'HR_MANAGER', 'EMPLOYEE'];

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const roles = await this.prisma.role.findMany({
      include: { ...roleInclude, _count: { select: { users: true } } },
      orderBy: { code: 'asc' },
    });

    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
      userCount: role._count.users,
      isSystem: SYSTEM_ROLE_CODES.includes(role.code),
      permissions: role.permissions.map(({ permission }) => ({
        id: permission.id,
        code: permission.code,
        description: permission.description,
      })),
    }));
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
