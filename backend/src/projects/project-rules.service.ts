import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectRulesDto } from './dto/project-rules.dto';
import {
  ProjectType,
  ProjectTypeInput,
  cleanProjectTypes,
  defaultProjectTypes,
  normalizeType,
} from './project-types';

export * from './task-assigners';
export * from './project-types';

export interface ProjectRuleValues {
  allowMultipleRoles: boolean;
  projectTypes: ProjectType[];
}

/** Règle par défaut : un rôle par personne, types de projets par défaut. */
export const DEFAULT_PROJECT_RULES: ProjectRuleValues = {
  allowMultipleRoles: false,
  projectTypes: defaultProjectTypes(),
};

const GENERAL = { OR: [{ companyId: null }, { companyId: { isSet: false } }] };

type StoredRules = {
  allowMultipleRoles: boolean;
  maxScrumMasters: number;
  maxProductOwners: number;
  taskAssignerRoles?: string[] | null;
  projectTypes?: ProjectTypeInput[] | null;
};

/**
 * Règles de composition des projets : une règle générale, et une règle propre à une
 * entreprise si elle en a une (elle remplace alors la générale pour ses projets).
 * Chaque règle définit ses types de projets (cadres attendus, objectif, qui assigne les tâches).
 */
@Injectable()
export class ProjectRulesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Règle qui s'applique aux projets d'une entreprise. */
  async forCompany(
    companyId: string | null | undefined,
  ): Promise<
    ProjectRuleValues & { source: 'company' | 'general' | 'default' }
  > {
    if (companyId) {
      const own = await this.prisma.projectRules.findFirst({
        where: { companyId },
      });
      if (own) return { ...this.values(own), source: 'company' };
    }
    const general = await this.prisma.projectRules.findFirst({
      where: GENERAL,
    });
    return general
      ? { ...this.values(general), source: 'general' }
      : { ...DEFAULT_PROJECT_RULES, source: 'default' };
  }

  /** Écran Configuration › Projets : règle générale, entreprises et leurs règles propres. */
  async overview() {
    const [general, overrides, companies] = await Promise.all([
      this.prisma.projectRules.findFirst({ where: GENERAL }),
      this.prisma.projectRules.findMany({
        where: { companyId: { not: null } },
      }),
      this.prisma.company.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      general: general ? this.values(general) : DEFAULT_PROJECT_RULES,
      companies: companies.map((company) => {
        const own = overrides.find((item) => item.companyId === company.id);
        return { ...company, rules: own ? this.values(own) : null };
      }),
    };
  }

  async save(dto: ProjectRulesDto) {
    const projectTypes = cleanProjectTypes(dto.projectTypes);
    const data = {
      allowMultipleRoles: dto.allowMultipleRoles,
      projectTypes,
    };
    if (dto.companyId) {
      const company = await this.prisma.company.findUnique({
        where: { id: dto.companyId },
        select: { id: true },
      });
      if (!company) throw new NotFoundException('Entreprise introuvable.');
    }
    const existing = await this.prisma.projectRules.findFirst({
      where: dto.companyId ? { companyId: dto.companyId } : GENERAL,
    });
    const saved = existing
      ? await this.prisma.projectRules.update({
          where: { id: existing.id },
          data,
        })
      : await this.prisma.projectRules.create({
          data: { ...data, companyId: dto.companyId ?? null },
        });
    return this.values(saved);
  }

  /** L'entreprise revient à la règle générale. */
  async resetCompany(companyId: string) {
    await this.prisma.projectRules.deleteMany({ where: { companyId } });
    return this.forCompany(companyId);
  }

  /** Règle enregistrée → valeurs ; sans types (règle d'avant), types par défaut repris de l'ancienne règle. */
  private values(rules: StoredRules): ProjectRuleValues {
    const stored = rules.projectTypes ?? [];
    let projectTypes: ProjectType[];
    if (stored.length) {
      projectTypes = stored.map(normalizeType);
    } else {
      projectTypes = defaultProjectTypes(
        rules.maxScrumMasters ?? 1,
        rules.maxProductOwners ?? 1,
      );
      // L'ancien « Qui assigne les tâches » de la règle s'applique au type Agile / Scrum.
      if (rules.taskAssignerRoles?.length) {
        projectTypes[0] = normalizeType({
          ...projectTypes[0],
          taskAssignerRoles: rules.taskAssignerRoles,
        });
      }
    }
    return { allowMultipleRoles: rules.allowMultipleRoles, projectTypes };
  }
}
