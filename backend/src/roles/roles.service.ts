import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdatePositionResponsibilitiesDto } from './dto/update-position-responsibilities.dto';

const roleInclude = {
  permissions: {
    include: { permission: true },
  },
} as const;

const permissionSummary = {
  select: { id: true, code: true, description: true },
} as const;

/** Poste avec son emplacement dans l'organisation, ses responsabilités et ses droits. */
const positionAccessInclude = {
  department: {
    select: {
      id: true,
      name: true,
      company: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
    },
  },
  team: { select: { id: true, name: true } },
  permissions: { select: { permission: permissionSummary } },
  employees: {
    where: { status: 'ACTIVE' },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      user: {
        select: {
          roles: { select: { role: { select: { code: true, name: true } } } },
        },
      },
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
  },
} satisfies Prisma.PositionInclude;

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

  /** Postes de l'organisation avec leurs responsabilités (Directeur technique, Développeur...). */
  async positions() {
    const positions = await this.prisma.position.findMany({
      include: positionAccessInclude,
      orderBy: { title: 'asc' },
    });
    return positions.map((position) => this.toPositionResponse(position));
  }

  /**
   * Responsabilités et droits d'un poste : chaque employé actif qui l'occupe reçoit
   * ces droits en plus de ceux de son rôle (ex. Employé).
   */
  async updatePositionResponsibilities(
    id: string,
    dto: UpdatePositionResponsibilitiesDto,
  ) {
    const exists = await this.prisma.position.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException('Poste introuvable.');
    }
    await this.ensurePermissionsExist(dto.permissionIds);

    const position = await this.prisma.$transaction(async (transaction) => {
      await transaction.positionPermission.deleteMany({
        where: { positionId: id },
      });
      if (dto.permissionIds.length > 0) {
        await transaction.positionPermission.createMany({
          data: dto.permissionIds.map((permissionId) => ({
            positionId: id,
            permissionId,
          })),
        });
      }
      return transaction.position.update({
        where: { id },
        data: { responsibilities: dto.responsibilities },
        include: positionAccessInclude,
      });
    });
    return this.toPositionResponse(position);
  }

  private toPositionResponse(
    position: Prisma.PositionGetPayload<{
      include: typeof positionAccessInclude;
    }>,
  ) {
    return {
      id: position.id,
      title: position.title,
      department: {
        id: position.department.id,
        name: position.department.name,
      },
      company: position.department.company,
      branch: position.department.branch,
      team: position.team,
      responsibilities: position.responsibilities ?? [],
      permissions: position.permissions
        .map(({ permission }) => permission)
        .sort((first, second) => first.code.localeCompare(second.code)),
      employees: position.employees.map((employee) => ({
        id: employee.id,
        firstName: employee.firstName,
        lastName: employee.lastName,
        roles: employee.user?.roles.map(({ role }) => role) ?? [],
      })),
    };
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
