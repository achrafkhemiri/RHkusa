import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectRulesDto } from './dto/project-rules.dto';
import {
  DEFAULT_TASK_ASSIGNERS,
  TaskAssignerRole,
  taskAssigners,
} from './task-assigners';

export * from './task-assigners';

export interface ProjectRuleValues {
  maxScrumMasters: number;
  maxProductOwners: number;
  allowMultipleRoles: boolean;
  taskAssignerRoles: TaskAssignerRole[];
}

/** Règle par défaut, comme avant le paramétrage : un SM, un PO, un rôle par personne. */
export const DEFAULT_PROJECT_RULES: ProjectRuleValues = {
  maxScrumMasters: 1,
  maxProductOwners: 1,
  allowMultipleRoles: false,
  taskAssignerRoles: DEFAULT_TASK_ASSIGNERS,
};

const GENERAL = { OR: [{ companyId: null }, { companyId: { isSet: false } }] };

/**
 * Règles de composition des projets : une règle générale, et une règle propre à une
 * entreprise si elle en a une (elle remplace alors la générale pour ses projets).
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
    const data = {
      maxScrumMasters: dto.maxScrumMasters,
      maxProductOwners: dto.maxProductOwners,
      allowMultipleRoles: dto.allowMultipleRoles,
      taskAssignerRoles: taskAssigners(dto.taskAssignerRoles),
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

  private values(
    rules: Omit<ProjectRuleValues, 'taskAssignerRoles'> & {
      taskAssignerRoles?: string[] | null;
    },
  ): ProjectRuleValues {
    return {
      maxScrumMasters: rules.maxScrumMasters,
      maxProductOwners: rules.maxProductOwners,
      allowMultipleRoles: rules.allowMultipleRoles,
      taskAssignerRoles: taskAssigners(rules.taskAssignerRoles),
    };
  }
}
