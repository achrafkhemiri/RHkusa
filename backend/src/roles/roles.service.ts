import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoleDto } from './dto/create-role.dto';

const roleInclude = {
  permissions: {
    include: { permission: true },
  },
} as const;

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const roles = await this.prisma.role.findMany({
      include: roleInclude,
      orderBy: { code: 'asc' },
    });

    return roles.map((role) => ({
      id: role.id,
      code: role.code,
      name: role.name,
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

  async create(dto: CreateRoleDto) {
    const permissionIds = dto.permissionIds ?? [];
    await this.ensurePermissionsExist(permissionIds);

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

  async updatePermissions(id: string, permissionIds: string[]) {
    await this.ensurePermissionsExist(permissionIds);

    try {
      const currentRole = await this.prisma.role.findUnique({
        where: { id },
        select: { id: true, code: true },
      });

      if (!currentRole) {
        throw new NotFoundException('Role not found');
      }

      if (currentRole.code === 'HR_MANAGER') {
        const managePermission = await this.prisma.permission.findUnique({
          where: { code: 'role.manage' },
          select: { id: true },
        });

        if (!managePermission || !permissionIds.includes(managePermission.id)) {
          throw new BadRequestException(
            'The HR_MANAGER role must retain role.manage',
          );
        }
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
