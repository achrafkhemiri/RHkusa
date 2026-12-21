import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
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
  _count: { employees: number; skillCategories?: number };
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

  list(kind: ReferenceKind) {
    return this.delegate(kind).findMany({
      select: this.select(kind),
      orderBy: { label: 'asc' },
    });
  }

  async create(kind: ReferenceKind, dto: CreateReferenceItemDto) {
    await this.assertLabelFree(kind, dto.label);
    const skillDomainId = await this.domainFor(kind, dto.skillDomainId, true);
    return this.delegate(kind).create({
      data: { label: dto.label, ...(skillDomainId ? { skillDomainId } : {}) },
      select: this.select(kind),
    });
  }

  async update(kind: ReferenceKind, id: string, dto: UpdateReferenceItemDto) {
    await this.find(kind, id);
    if (dto.label !== undefined) {
      await this.assertLabelFree(kind, dto.label, id);
    }
    const skillDomainId = await this.domainFor(kind, dto.skillDomainId, false);
    return this.delegate(kind).update({
      where: { id },
      data: {
        ...(dto.label !== undefined ? { label: dto.label } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(skillDomainId ? { skillDomainId } : {}),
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
    return item;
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

  private select(kind: ReferenceKind) {
    return {
      id: true,
      label: true,
      isActive: true,
      ...(kind === 'skillCategories' ? { skillDomainId: true } : {}),
      _count: {
        select: {
          employees: true,
          ...(kind === 'skillDomains' ? { skillCategories: true } : {}),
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
