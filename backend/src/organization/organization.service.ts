import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBranchDto,
  CreateCompanyDto,
  CreateDepartmentDto,
  CreateTeamDto,
  UpdateBranchDto,
  UpdateCompanyDto,
  UpdateDepartmentDto,
  UpdateTeamDto,
} from './dto/organization.dto';

const branchInclude = {
  company: { select: { id: true, name: true } },
} satisfies Prisma.BranchInclude;

const departmentInclude = {
  company: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true } },
} satisfies Prisma.DepartmentInclude;

const teamInclude = {
  department: { select: { id: true, name: true } },
} satisfies Prisma.TeamInclude;

/** Employé tel qu'il apparaît dans l'organigramme : rattachement et poste (= rôle). */
const employeeSelect = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  status: true,
  companyId: true,
  branchId: true,
  departmentId: true,
  teamId: true,
  user: {
    select: {
      roles: {
        select: { role: { select: { id: true, code: true, name: true } } },
      },
    },
  },
} satisfies Prisma.EmployeeSelect;

/** Comparaison de noms sans tenir compte de la casse, des accents ni des espaces multiples. */
function sameName(a: string, b: string): boolean {
  const normalize = (value: string) =>
    value
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  return normalize(a) === normalize(b);
}

/**
 * Organisation : Entreprise -> (Branche facultative) -> Département -> Équipe.
 * Les employés remplissent l'organigramme automatiquement : leur fiche (entreprise,
 * branche, département, équipe) détermine où ils apparaissent.
 */
@Injectable()
export class OrganizationService {
  constructor(private readonly prisma: PrismaService) {}

  async orgChart() {
    const [companies, branches, departments, teams, employees] =
      await Promise.all([
        this.prisma.company.findMany({ orderBy: { name: 'asc' } }),
        this.prisma.branch.findMany({
          include: branchInclude,
          orderBy: { name: 'asc' },
        }),
        this.prisma.department.findMany({
          include: departmentInclude,
          orderBy: { name: 'asc' },
        }),
        this.prisma.team.findMany({
          include: teamInclude,
          orderBy: { name: 'asc' },
        }),
        this.prisma.employee.findMany({
          select: employeeSelect,
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        }),
      ]);

    return { companies, branches, departments, teams, employees };
  }

  // ─── Création ───────────────────────────────────────────────────────────────

  async createCompany(dto: CreateCompanyDto) {
    await this.assertCompanyNameFree(dto.name);
    return this.prisma.company.create({
      data: {
        name: dto.name,
        address: dto.address ?? null,
        phone: dto.phone ?? null,
      },
    });
  }

  async createBranch(dto: CreateBranchDto) {
    await this.requireCompany(dto.companyId);
    await this.assertBranchNameFree(dto.companyId, dto.name);
    return this.prisma.branch.create({
      data: {
        companyId: dto.companyId,
        name: dto.name,
        address: dto.address ?? null,
      },
      include: branchInclude,
    });
  }

  async createDepartment(dto: CreateDepartmentDto) {
    await this.requireCompany(dto.companyId);
    const branchId = dto.branchId ?? null;
    if (branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: branchId },
        select: { companyId: true },
      });
      if (!branch) {
        throw new NotFoundException('Branche introuvable.');
      }
      if (branch.companyId !== dto.companyId) {
        throw new BadRequestException(
          'La branche doit appartenir à l’entreprise sélectionnée.',
        );
      }
    }
    await this.assertDepartmentNameFree(dto.companyId, branchId, dto.name);
    return this.prisma.department.create({
      data: { companyId: dto.companyId, branchId, name: dto.name },
      include: departmentInclude,
    });
  }

  async createTeam(dto: CreateTeamDto) {
    await this.requireDepartment(dto.departmentId);
    await this.assertTeamNameFree(dto.departmentId, dto.name);
    return this.prisma.team.create({
      data: { departmentId: dto.departmentId, name: dto.name },
      include: teamInclude,
    });
  }

  // ─── Modification ───────────────────────────────────────────────────────────

  async updateCompany(id: string, dto: UpdateCompanyDto) {
    await this.requireCompany(id);
    if (dto.name !== undefined) {
      await this.assertCompanyNameFree(dto.name, id);
    }
    return this.prisma.company.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
      },
    });
  }

  async updateBranch(id: string, dto: UpdateBranchDto) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { companyId: true },
    });
    if (!branch) {
      throw new NotFoundException('Branche introuvable.');
    }
    if (dto.name !== undefined) {
      await this.assertBranchNameFree(branch.companyId, dto.name, id);
    }
    return this.prisma.branch.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
      },
      include: branchInclude,
    });
  }

  async updateDepartment(id: string, dto: UpdateDepartmentDto) {
    const department = await this.prisma.department.findUnique({
      where: { id },
      select: { companyId: true, branchId: true },
    });
    if (!department) {
      throw new NotFoundException('Département introuvable.');
    }
    if (dto.name !== undefined) {
      await this.assertDepartmentNameFree(
        department.companyId,
        department.branchId ?? null,
        dto.name,
        id,
      );
    }
    return this.prisma.department.update({
      where: { id },
      data: dto.name !== undefined ? { name: dto.name } : {},
      include: departmentInclude,
    });
  }

  async updateTeam(id: string, dto: UpdateTeamDto) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { departmentId: true },
    });
    if (!team) {
      throw new NotFoundException('Équipe introuvable.');
    }
    if (dto.name !== undefined) {
      await this.assertTeamNameFree(team.departmentId, dto.name, id);
    }
    return this.prisma.team.update({
      where: { id },
      data: dto.name !== undefined ? { name: dto.name } : {},
      include: teamInclude,
    });
  }

  // ─── Suppression (refusée tant que l'élément contient d'autres éléments) ───

  async deleteCompany(id: string) {
    await this.requireCompany(id);
    const [branches, departments, employees] = await Promise.all([
      this.prisma.branch.count({ where: { companyId: id } }),
      this.prisma.department.count({ where: { companyId: id } }),
      this.prisma.employee.count({ where: { companyId: id } }),
    ]);
    if (branches + departments > 0) {
      throw new ConflictException(
        'Cette entreprise contient encore des branches ou des départements : supprimez-les d’abord.',
      );
    }
    if (employees > 0) {
      throw new ConflictException(
        'Des employés sont encore rattachés à cette entreprise.',
      );
    }
    return this.prisma.company.delete({ where: { id } });
  }

  async deleteBranch(id: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!branch) {
      throw new NotFoundException('Branche introuvable.');
    }
    const [departments, employees] = await Promise.all([
      this.prisma.department.count({ where: { branchId: id } }),
      this.prisma.employee.count({ where: { branchId: id } }),
    ]);
    if (departments > 0) {
      throw new ConflictException(
        'Cette branche contient encore des départements : supprimez-les d’abord.',
      );
    }
    if (employees > 0) {
      throw new ConflictException(
        'Des employés sont encore rattachés à cette branche.',
      );
    }
    return this.prisma.branch.delete({ where: { id } });
  }

  async deleteDepartment(id: string) {
    await this.requireDepartment(id);
    const [teams, employees] = await Promise.all([
      this.prisma.team.count({ where: { departmentId: id } }),
      this.prisma.employee.count({ where: { departmentId: id } }),
    ]);
    if (teams > 0) {
      throw new ConflictException(
        'Ce département contient encore des équipes : supprimez-les d’abord.',
      );
    }
    if (employees > 0) {
      throw new ConflictException(
        'Des employés sont encore affectés à ce département.',
      );
    }
    return this.prisma.department.delete({ where: { id } });
  }

  async deleteTeam(id: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!team) {
      throw new NotFoundException('Équipe introuvable.');
    }
    const employees = await this.prisma.employee.count({
      where: { teamId: id },
    });
    if (employees > 0) {
      throw new ConflictException(
        'Des employés font encore partie de cette équipe.',
      );
    }
    return this.prisma.team.delete({ where: { id } });
  }

  // ─── Affectation d'un poste à un employé ────────────────────────────────────

  // ─── Contrôles ──────────────────────────────────────────────────────────────

  private async requireCompany(id: string): Promise<void> {
    const company = await this.prisma.company.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundException('Entreprise introuvable.');
    }
  }

  private async requireDepartment(id: string): Promise<void> {
    const department = await this.prisma.department.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!department) {
      throw new NotFoundException('Département introuvable.');
    }
  }

  private async assertCompanyNameFree(name: string, exceptId?: string) {
    const companies = await this.prisma.company.findMany({
      select: { id: true, name: true },
    });
    this.assertNameFree(
      companies,
      name,
      exceptId,
      'Une entreprise porte déjà ce nom.',
    );
  }

  private async assertBranchNameFree(
    companyId: string,
    name: string,
    exceptId?: string,
  ) {
    const branches = await this.prisma.branch.findMany({
      where: { companyId },
      select: { id: true, name: true },
    });
    this.assertNameFree(
      branches,
      name,
      exceptId,
      'Une branche porte déjà ce nom dans cette entreprise.',
    );
  }

  private async assertDepartmentNameFree(
    companyId: string,
    branchId: string | null,
    name: string,
    exceptId?: string,
  ) {
    const departments = await this.prisma.department.findMany({
      where: { companyId },
      select: { id: true, name: true, branchId: true },
    });
    this.assertNameFree(
      departments.filter((item) => (item.branchId ?? null) === branchId),
      name,
      exceptId,
      branchId
        ? 'Un département porte déjà ce nom dans cette branche.'
        : 'Un département porte déjà ce nom dans cette entreprise.',
    );
  }

  private async assertTeamNameFree(
    departmentId: string,
    name: string,
    exceptId?: string,
  ) {
    const teams = await this.prisma.team.findMany({
      where: { departmentId },
      select: { id: true, name: true },
    });
    this.assertNameFree(
      teams,
      name,
      exceptId,
      'Une équipe porte déjà ce nom dans ce département.',
    );
  }

  private assertNameFree(
    siblings: { id: string; name: string }[],
    name: string,
    exceptId: string | undefined,
    message: string,
  ): void {
    if (
      siblings.some((item) => item.id !== exceptId && sameName(item.name, name))
    ) {
      throw new ConflictException(message);
    }
  }
}
