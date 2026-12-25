import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccessGrantLevel,
  AccessUnitType,
  Prisma,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateAccessGrantDto,
  UpdateAccessGrantDto,
} from './dto/access-grant.dto';

/** Une unité de l'organigramme, avec son chemin lisible (Entreprise › Branche › …). */
export interface AccessUnit {
  type: AccessUnitType;
  id: string;
  name: string;
  path: string;
}

/**
 * Accès supplémentaires : un administrateur ouvre à un utilisateur une entreprise, une branche,
 * un département ou une équipe précise, en lecture seule ou en gestion, éventuellement jusqu'à
 * une date. L'accès élargit le périmètre des permissions de ses rôles sans en ajouter.
 */
@Injectable()
export class AccessGrantsService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const [grants, units] = await Promise.all([
      this.prisma.accessGrant.findMany({
        include: {
          user: {
            select: {
              id: true,
              email: true,
              username: true,
              employee: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.units(),
    ]);
    const byKey = new Map(units.map((unit) => [this.key(unit), unit]));
    const now = Date.now();
    return grants.map((grant) => {
      const unit = byKey.get(
        this.key({ type: grant.unitType, id: grant.unitId }),
      );
      return {
        id: grant.id,
        userId: grant.userId,
        userName: this.userName(grant.user),
        userEmail: grant.user.email,
        unitType: grant.unitType,
        unitId: grant.unitId,
        unitName: unit?.name ?? 'Unité supprimée',
        unitPath: unit?.path ?? '',
        level: grant.level,
        expiresAt: grant.expiresAt,
        expired: Boolean(grant.expiresAt && grant.expiresAt.getTime() <= now),
        note: grant.note,
        createdAt: grant.createdAt,
      };
    });
  }

  /** Comptes actifs et unités de l'organigramme proposés dans le formulaire. */
  async options() {
    const [users, units] = await Promise.all([
      this.prisma.user.findMany({
        where: { status: UserStatus.ACTIVE },
        select: {
          id: true,
          email: true,
          username: true,
          employee: { select: { firstName: true, lastName: true } },
          roles: { select: { role: { select: { name: true } } } },
        },
      }),
      this.units(),
    ]);
    return {
      users: users
        .map((user) => ({
          id: user.id,
          name: this.userName(user),
          email: user.email,
          roleNames: user.roles.map(({ role }) => role.name),
        }))
        .sort((first, second) => first.name.localeCompare(second.name, 'fr')),
      units,
    };
  }

  async create(dto: CreateAccessGrantDto, actorId: string) {
    if (dto.userId === actorId) {
      throw new BadRequestException(
        'Vous ne pouvez pas vous accorder un accès à vous-même : demandez-le à un autre administrateur.',
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { status: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new NotFoundException('Utilisateur introuvable ou inactif.');
    }
    await this.requireUnit(dto.unitType, dto.unitId);
    try {
      const grant = await this.prisma.accessGrant.create({
        data: {
          userId: dto.userId,
          unitType: dto.unitType,
          unitId: dto.unitId,
          level: dto.level ?? AccessGrantLevel.READ,
          expiresAt: this.expiry(dto.expiresAt),
          note: dto.note || null,
          createdById: actorId,
        },
      });
      return { id: grant.id };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Cet utilisateur a déjà un accès à cette unité : modifiez-le plutôt.',
        );
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateAccessGrantDto, actorId: string) {
    const grant = await this.prisma.accessGrant.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!grant) throw new NotFoundException('Accès introuvable.');
    if (grant.userId === actorId) {
      throw new BadRequestException(
        'Vous ne pouvez pas modifier vos propres accès.',
      );
    }
    await this.prisma.accessGrant.update({
      where: { id },
      data: {
        ...(dto.level ? { level: dto.level } : {}),
        ...(dto.expiresAt !== undefined
          ? { expiresAt: this.expiry(dto.expiresAt) }
          : {}),
        ...(dto.note !== undefined ? { note: dto.note || null } : {}),
      },
    });
    return { id };
  }

  async remove(id: string) {
    const grant = await this.prisma.accessGrant.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!grant) throw new NotFoundException('Accès introuvable.');
    await this.prisma.accessGrant.delete({ where: { id } });
    return { id };
  }

  /** Fin de journée (UTC) de la date choisie ; une date passée est refusée. */
  private expiry(value: string | null | undefined): Date | null {
    if (!value) return null;
    const day = value.slice(0, 10);
    const date = new Date(`${day}T23:59:59.999Z`);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Date de fin invalide.');
    }
    if (date.getTime() < Date.now()) {
      throw new BadRequestException(
        'La date de fin de l’accès est déjà passée.',
      );
    }
    return date;
  }

  private async requireUnit(type: AccessUnitType, id: string) {
    const where = { where: { id }, select: { id: true } };
    const found = await {
      [AccessUnitType.COMPANY]: () => this.prisma.company.findUnique(where),
      [AccessUnitType.BRANCH]: () => this.prisma.branch.findUnique(where),
      [AccessUnitType.DEPARTMENT]: () =>
        this.prisma.department.findUnique(where),
      [AccessUnitType.TEAM]: () => this.prisma.team.findUnique(where),
    }[type]();
    if (!found) {
      throw new NotFoundException(
        'Cette unité n’existe plus : actualisez la page.',
      );
    }
  }

  /** Toutes les unités, triées par chemin. */
  private async units(): Promise<AccessUnit[]> {
    const [companies, branches, departments, teams] = await Promise.all([
      this.prisma.company.findMany({ select: { id: true, name: true } }),
      this.prisma.branch.findMany({
        select: { id: true, name: true, companyId: true },
      }),
      this.prisma.department.findMany({
        select: { id: true, name: true, companyId: true, branchId: true },
      }),
      this.prisma.team.findMany({
        select: { id: true, name: true, departmentId: true },
      }),
    ]);
    const companyName = new Map(companies.map((item) => [item.id, item.name]));
    const branchName = new Map(branches.map((item) => [item.id, item.name]));
    const departmentPath = new Map<string, string>();
    const join = (...parts: (string | undefined | null)[]) =>
      parts.filter(Boolean).join(' › ');

    const units: AccessUnit[] = [
      ...companies.map((company) => ({
        type: AccessUnitType.COMPANY,
        id: company.id,
        name: company.name,
        path: company.name,
      })),
      ...branches.map((branch) => ({
        type: AccessUnitType.BRANCH,
        id: branch.id,
        name: branch.name,
        path: join(companyName.get(branch.companyId), branch.name),
      })),
      ...departments.map((department) => {
        const path = join(
          companyName.get(department.companyId),
          department.branchId ? branchName.get(department.branchId) : null,
          department.name,
        );
        departmentPath.set(department.id, path);
        return {
          type: AccessUnitType.DEPARTMENT,
          id: department.id,
          name: department.name,
          path,
        };
      }),
    ];
    units.push(
      ...teams.map((team) => ({
        type: AccessUnitType.TEAM,
        id: team.id,
        name: team.name,
        path: join(departmentPath.get(team.departmentId), team.name),
      })),
    );
    return units.sort((first, second) =>
      first.path.localeCompare(second.path, 'fr'),
    );
  }

  private key(unit: { type: AccessUnitType; id: string }) {
    return `${unit.type}:${unit.id}`;
  }

  private userName(user: {
    email: string;
    username: string;
    employee: { firstName: string; lastName: string } | null;
  }) {
    return user.employee
      ? `${user.employee.firstName} ${user.employee.lastName}`
      : user.username;
  }
}
