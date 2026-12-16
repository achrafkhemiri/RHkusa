import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import {
  firstAvailableUsername,
  normalizeUsername,
  usernameBaseFromEmail,
} from '../common/username';

const userListSelect = {
  id: true,
  email: true,
  username: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  roles: {
    select: {
      role: { select: { id: true, code: true, name: true } },
    },
  },
} satisfies Prisma.UserSelect;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const users = await this.prisma.user.findMany({
      select: userListSelect,
      orderBy: { createdAt: 'desc' },
    });

    return users.map((user) => ({
      id: user.id,
      email: user.email,
      username: user.username,
      status: user.status,
      roles: user.roles.map(({ role }) => role),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    }));
  }

  async create(dto: CreateUserDto) {
    const email = dto.email.trim().toLowerCase();
    const roleIds = dto.roleIds ?? [];
    await this.ensureRolesExist(roleIds);
    const username = dto.username
      ? normalizeUsername(dto.username)
      : await firstAvailableUsername(
          usernameBaseFromEmail(email),
          (candidate) => this.usernameTaken(candidate),
        );

    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          username,
          passwordHash: await argon2.hash(dto.password),
          roles: {
            create: roleIds.map((roleId) => ({
              role: { connect: { id: roleId } },
            })),
          },
        },
        select: userListSelect,
      });

      return this.toUserResponse(user);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A user with this email or username already exists',
        );
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateUserDto, actorId: string) {
    if (id === actorId && dto.status === UserStatus.INACTIVE) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    const roleIds = dto.roleIds;
    const userForAdminCheck =
      dto.status === UserStatus.INACTIVE || roleIds
        ? await this.prisma.user.findUnique({
            where: { id },
            include: { roles: { include: { role: true } } },
          })
        : null;

    if ((dto.status === UserStatus.INACTIVE || roleIds) && !userForAdminCheck) {
      throw new NotFoundException('User not found');
    }

    if (roleIds) {
      await this.ensureRolesExist(roleIds);
    }

    const managerRoleId = userForAdminCheck?.roles.find(
      ({ role }) => role.code === 'HR_MANAGER',
    )?.role.id;
    const removingManagerRole =
      dto.status === UserStatus.INACTIVE ||
      (roleIds && managerRoleId && !roleIds.includes(managerRoleId));

    if (
      userForAdminCheck?.status === UserStatus.ACTIVE &&
      managerRoleId &&
      removingManagerRole
    ) {
      if (id === actorId && roleIds) {
        throw new BadRequestException(
          'You cannot remove your own HR_MANAGER role',
        );
      }

      const managerAssignments = await this.prisma.userRole.findMany({
        where: { roleId: managerRoleId },
        include: { user: { select: { id: true, status: true } } },
      });
      const anotherActiveManager = managerAssignments.some(
        ({ user }) => user.id !== id && user.status === UserStatus.ACTIVE,
      );

      if (!anotherActiveManager) {
        throw new BadRequestException(
          'The last active HR_MANAGER account cannot be deactivated or demoted',
        );
      }
    }

    try {
      const passwordHash = dto.password
        ? await argon2.hash(dto.password)
        : undefined;
      const user = await this.prisma.$transaction(async (transaction) => {
        const updatedUser = await transaction.user.update({
          where: { id },
          data: {
            ...(dto.email ? { email: dto.email.trim().toLowerCase() } : {}),
            ...(dto.username
              ? { username: normalizeUsername(dto.username) }
              : {}),
            ...(passwordHash ? { passwordHash } : {}),
            ...(dto.status ? { status: dto.status } : {}),
            ...(roleIds
              ? {
                  roles: {
                    deleteMany: {},
                    create: roleIds.map((roleId) => ({
                      role: { connect: { id: roleId } },
                    })),
                  },
                }
              : {}),
          },
          select: userListSelect,
        });

        if (passwordHash || dto.status === UserStatus.INACTIVE) {
          await transaction.refreshToken.updateMany({
            where: {
              userId: id,
              OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
            },
            data: { revokedAt: new Date() },
          });
        }

        return updatedUser;
      });

      return this.toUserResponse(user);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('User not found');
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A user with this email or username already exists',
        );
      }
      throw error;
    }
  }

  async deactivate(id: string, actorId: string) {
    if (id === actorId) {
      throw new BadRequestException('You cannot deactivate your own account');
    }

    return this.update(id, { status: UserStatus.INACTIVE }, actorId);
  }

  private async usernameTaken(username: string): Promise<boolean> {
    return (await this.prisma.user.count({ where: { username } })) > 0;
  }

  private async ensureRolesExist(roleIds: string[]): Promise<void> {
    if (roleIds.length === 0) {
      return;
    }

    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds } },
      select: { id: true },
    });

    if (roles.length !== roleIds.length) {
      throw new BadRequestException('One or more role IDs do not exist');
    }
  }

  private toUserResponse(
    user: Prisma.UserGetPayload<{ select: typeof userListSelect }>,
  ) {
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      status: user.status,
      roles: user.roles.map(({ role }) => role),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
