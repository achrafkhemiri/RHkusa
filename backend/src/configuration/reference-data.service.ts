import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ADMIN_ROLE_CODE } from './configuration.permissions';
import { REFERENCE_KINDS, ReferenceKind } from '../employees/dto/employee.dto';
import {
  CreateReferenceItemDto,
  UpdateReferenceItemDto,
} from './dto/configuration.dto';

export { REFERENCE_KINDS };

export interface ReferenceRow {
  id: string;
  label: string;
  isActive: boolean;
  skillDomainId?: string | null;
  roleId?: string | null;
  _count: {
    employees: number;
    skillCategories?: number;
    employeeLinks?: number;
  };
}

/** Forme commune des huit listes (même champs label / isActive / employees). */
interface ReferenceDelegate {
  findMany(args: object): Promise<ReferenceRow[]>;
  findUnique(args: object): Promise<ReferenceRow | null>;
  findFirst(args: object): Promise<{ id: string } | null>;
  create(args: object): Promise<ReferenceRow>;
  update(args: object): Promise<ReferenceRow>;
  delete(args: object): Promise<unknown>;
}

/**
 * Listes de référence du dossier employé (niveaux d'études, établissements,
 * types de contrat…) : ajout, renommage, désactivation, suppression si inutilisée.
 */
@Injectable()
export class ReferenceDataService {
  constructor(private readonly prisma: PrismaService) {}

  async list(kind: ReferenceKind) {
    const items = await this.delegate(kind).findMany({
      select: this.select(kind),
      orderBy: { createdAt: 'desc' },
    });
    return items.map((item) => this.withUsage(item));
  }

  /** Une spécialité du poste compte tous les employés qui l'ont choisie, pas seulement en premier. */
  private withUsage(item: ReferenceRow): ReferenceRow {
    const links = item._count.employeeLinks;
    if (links === undefined) return item;
    return {
      ...item,
      _count: {
        ...item._count,
        employees: Math.max(item._count.employees, links),
      },
    };
  }

  async create(kind: ReferenceKind, dto: CreateReferenceItemDto) {
    await this.assertLabelFree(kind, dto.label);
    const skillDomainId = await this.domainFor(kind, dto.skillDomainId, true);
    const roleId = await this.roleFor(kind, dto.roleId);
    return this.delegate(kind).create({
      data: {
        label: dto.label,
        ...(skillDomainId ? { skillDomainId } : {}),
        ...(roleId ? { roleId } : {}),
      },
      select: this.select(kind),
    });
  }

  async update(kind: ReferenceKind, id: string, dto: UpdateReferenceItemDto) {
    await this.find(kind, id);
    if (dto.label !== undefined) {
      await this.assertLabelFree(kind, dto.label, id);
    }
    const skillDomainId = await this.domainFor(kind, dto.skillDomainId, false);
    const roleId = await this.roleFor(kind, dto.roleId);
    return this.delegate(kind).update({
      where: { id },
      data: {
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(skillDomainId ? { skillDomainId } : {}),
        ...(kind === 'qualifications' && dto.roleId !== undefined
          ? { roleId }
          : {}),
      },
      select: this.select(kind),
    });
  }

  /** Une valeur déjà utilisée se désactive : elle reste sur les fiches existantes. */
  async remove(kind: ReferenceKind, id: string) {
    const item = await this.find(kind, id);
    if (item._count.employees > 0) {
      throw new ConflictException(
        `« ${item.label} » est utilisé par ${item._count.employees} employé(s) : désactivez-le plutôt.`,
      );
    }
    if ((item._count.skillCategories ?? 0) > 0) {
      throw new ConflictException(
        `Le domaine « ${item.label} » contient encore des spécialités.`,
      );
    }
    await this.delegate(kind).delete({ where: { id } });
    return { id };
  }

  private async find(kind: ReferenceKind, id: string): Promise<ReferenceRow> {
    const item = await this.delegate(kind).findUnique({
      where: { id },
      select: this.select(kind),
    });
    if (!item) {
      throw new NotFoundException('Valeur introuvable.');
    }
    return this.withUsage(item);
  }

  private async assertLabelFree(
    kind: ReferenceKind,
    label: string,
    exceptId?: string,
  ) {
    const existing = await this.delegate(kind).findFirst({
      where: {
        label: { equals: label, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`« ${label} » existe déjà dans cette liste.`);
    }
  }

  /** Une spécialité de compétences appartient toujours à un domaine existant. */
  private async domainFor(
    kind: ReferenceKind,
    skillDomainId: string | undefined,
    required: boolean,
  ): Promise<string | null> {
    if (kind !== 'skillCategories') {
      return null;
    }
    if (!skillDomainId) {
      if (required) {
        throw new BadRequestException(
          'Choisissez le domaine de cette spécialité.',
        );
      }
      return null;
    }
    const domain = await this.prisma.skillDomain.findUnique({
      where: { id: skillDomainId },
      select: { id: true },
    });
    if (!domain) {
      throw new BadRequestException('Domaine introuvable.');
    }
    return domain.id;
  }

  /** Une qualification peut appartenir à un poste (rôle), sauf au Super administrateur. */
  private async roleFor(
    kind: ReferenceKind,
    roleId: string | null | undefined,
  ): Promise<string | null> {
    if (kind !== 'qualifications' || !roleId) {
      return null;
    }
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: { id: true, code: true },
    });
    if (!role || role.code === ADMIN_ROLE_CODE) {
      throw new BadRequestException('Poste introuvable.');
    }
    return role.id;
  }

  private select(kind: ReferenceKind) {
    return {
      id: true,
      label: true,
      isActive: true,
      ...(kind === 'skillCategories' ? { skillDomainId: true } : {}),
      ...(kind === 'qualifications' ? { roleId: true } : {}),
      _count: {
        select: {
          employees: true,
          ...(kind === 'skillDomains' ? { skillCategories: true } : {}),
          ...(kind === 'qualifications' ? { employeeLinks: true } : {}),
        },
      },
    };
  }

  private delegate(kind: ReferenceKind): ReferenceDelegate {
    const delegates: Record<ReferenceKind, unknown> = {
      degreeLevels: this.prisma.degreeLevel,
      degreeNames: this.prisma.degreeName,
      institutions: this.prisma.institution,
      skillDomains: this.prisma.skillDomain,
      skillCategories: this.prisma.skillCategory,
      experiences: this.prisma.experience,
      contractTypes: this.prisma.contractType,
      qualifications: this.prisma.qualification,
    };
    return delegates[kind] as ReferenceDelegate;
  }
}
