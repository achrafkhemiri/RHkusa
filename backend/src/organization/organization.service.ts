import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeHistoryType, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateBranchDto,
  CreateCompanyDto,
  CreateDepartmentDto,
  CreatePositionDto,
  CreateTeamDto,
  UpdateBranchDto,
  UpdateCompanyDto,
  UpdateDepartmentDto,
  UpdatePositionDto,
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

const positionInclude = {
  department: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  parentPosition: { select: { id: true, title: true } },
  employees: {
    where: { status: 'ACTIVE' },
    select: { id: true, firstName: true, lastName: true },
  },
  _count: { select: { permissions: true } },
} satisfies Prisma.PositionInclude;

const employeeSelect = {
  id: true,
  employeeNumber: true,
  firstName: true,
  lastName: true,
  status: true,
  branchId: true,
  positionId: true,
  position: {
    select: {
      id: true,
      title: true,
      departmentId: true,
      teamId: true,
      department: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
    },
  },
  departments: {
    select: {
      isPrimary: true,
      department: { select: { id: true, name: true } },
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
 * Organisation : Entreprise -> (Branche facultative) -> Département -> Équipe -> Poste,
 * puis affectation des postes aux employés.
 */
@Injectable()
export class OrganizationService {
  constructor(private readonly prisma: PrismaService) {}

  async orgChart() {
    const [companies, branches, departments, teams, positions, employees] =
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
        this.prisma.position.findMany({
          include: positionInclude,
          orderBy: { title: 'asc' },
        }),
        this.prisma.employee.findMany({
          select: employeeSelect,
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        }),
      ]);

    return { companies, branches, departments, teams, positions, employees };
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

  async createPosition(dto: CreatePositionDto) {
    await this.requireDepartment(dto.departmentId);
    const teamId = dto.teamId ?? null;
    const parentPositionId = dto.parentPositionId ?? null;
    await this.assertTeamInDepartment(teamId, dto.departmentId);
    await this.assertParentInDepartment(
      parentPositionId,
      dto.departmentId,
      null,
    );
    await this.assertPositionTitleFree(dto.departmentId, teamId, dto.title);
    return this.prisma.position.create({
      data: {
        departmentId: dto.departmentId,
        teamId,
        parentPositionId,
        title: dto.title,
      },
      include: positionInclude,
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

  async updatePosition(id: string, dto: UpdatePositionDto) {
    const position = await this.prisma.position.findUnique({
      where: { id },
      select: {
        departmentId: true,
        teamId: true,
        parentPositionId: true,
        title: true,
      },
    });
    if (!position) {
      throw new NotFoundException('Poste introuvable.');
    }
    const teamId =
      dto.teamId !== undefined ? dto.teamId : (position.teamId ?? null);
    const parentPositionId =
      dto.parentPositionId !== undefined
        ? dto.parentPositionId
        : (position.parentPositionId ?? null);
    const title = dto.title ?? position.title;

    await this.assertTeamInDepartment(teamId, position.departmentId);
    await this.assertParentInDepartment(
      parentPositionId,
      position.departmentId,
      id,
    );
    await this.assertPositionTitleFree(
      position.departmentId,
      teamId,
      title,
      id,
    );

    return this.prisma.position.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.teamId !== undefined ? { teamId } : {}),
        ...(dto.parentPositionId !== undefined ? { parentPositionId } : {}),
      },
      include: positionInclude,
    });
  }

  // ─── Suppression (refusée tant que l'élément contient d'autres éléments) ───

  async deleteCompany(id: string) {
    await this.requireCompany(id);
    const [branches, departments] = await Promise.all([
      this.prisma.branch.count({ where: { companyId: id } }),
      this.prisma.department.count({ where: { companyId: id } }),
    ]);
    if (branches + departments > 0) {
      throw new ConflictException(
        'Cette entreprise contient encore des branches ou des départements : supprimez-les d’abord.',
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
    const [teams, positions, employees] = await Promise.all([
      this.prisma.team.count({ where: { departmentId: id } }),
      this.prisma.position.count({ where: { departmentId: id } }),
      this.prisma.employeeDepartment.count({ where: { departmentId: id } }),
    ]);
    if (teams + positions > 0) {
      throw new ConflictException(
        'Ce département contient encore des équipes ou des postes : supprimez-les d’abord.',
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
    const positions = await this.prisma.position.count({
      where: { teamId: id },
    });
    if (positions > 0) {
      throw new ConflictException(
        'Cette équipe contient encore des postes : supprimez-les d’abord.',
      );
    }
    return this.prisma.team.delete({ where: { id } });
  }

  async deletePosition(id: string) {
    const position = await this.prisma.position.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!position) {
      throw new NotFoundException('Poste introuvable.');
    }
    const [children, employees] = await Promise.all([
      this.prisma.position.count({ where: { parentPositionId: id } }),
      this.prisma.employee.count({ where: { positionId: id } }),
    ]);
    if (employees > 0) {
      throw new ConflictException(
        'Ce poste est occupé : affectez d’abord ses employés à un autre poste.',
      );
    }
    if (children > 0) {
      throw new ConflictException(
        'D’autres postes sont rattachés à ce poste : modifiez-les d’abord.',
      );
    }
    // Les droits du poste disparaissent avec lui.
    return this.prisma.$transaction(async (transaction) => {
      await transaction.positionPermission.deleteMany({
        where: { positionId: id },
      });
      return transaction.position.delete({ where: { id } });
    });
  }

  // ─── Affectation d'un poste à un employé ────────────────────────────────────

  /**
   * Affecte le poste et garde le dossier employé cohérent : le département du poste
   * fait partie des départements de l'employé (ajouté s'il est dans la même branche,
   * sinon l'affectation est remplacée par la branche et le département du poste).
   */
  async assignEmployeePosition(
    employeeId: string,
    positionId: string,
    actorId: string,
  ) {
    const position = await this.prisma.position.findUnique({
      where: { id: positionId },
      select: {
        id: true,
        title: true,
        departmentId: true,
        department: { select: { name: true, branchId: true } },
      },
    });
    if (!position) {
      throw new NotFoundException('Poste introuvable.');
    }

    return this.prisma.$transaction(async (transaction) => {
      const employee = await transaction.employee.findUnique({
        where: { id: employeeId },
        select: {
          id: true,
          branchId: true,
          positionId: true,
          position: { select: { title: true } },
          departments: { select: { departmentId: true } },
        },
      });
      if (!employee) {
        throw new NotFoundException('Employé introuvable.');
      }

      const positionBranchId = position.department.branchId ?? null;
      const departmentIds = employee.departments.map(
        (item) => item.departmentId,
      );
      let branchId = employee.branchId ?? null;
      let assignmentNote = '';

      if (!departmentIds.includes(position.departmentId)) {
        const sameBranch = branchId === positionBranchId;
        if (departmentIds.length > 0 && sameBranch) {
          await transaction.employeeDepartment.create({
            data: {
              employeeId,
              departmentId: position.departmentId,
              isPrimary: false,
            },
          });
          assignmentNote = ` (département ${position.department.name} ajouté)`;
        } else {
          await transaction.employeeDepartment.deleteMany({
            where: { employeeId },
          });
          await transaction.employeeDepartment.create({
            data: {
              employeeId,
              departmentId: position.departmentId,
              isPrimary: true,
            },
          });
          branchId = positionBranchId;
          assignmentNote = ` (affecté au département ${position.department.name})`;
        }
      }

      const updated = await transaction.employee.update({
        where: { id: employeeId },
        data: { positionId, branchId },
        select: employeeSelect,
      });

      if (employee.positionId !== positionId || assignmentNote) {
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId,
            type: EmployeeHistoryType.POSITION_CHANGED,
            description: `Changement de poste : ${employee.position?.title ?? 'Aucun poste'} → ${position.title}${assignmentNote}`,
          },
        });
      }
      return updated;
    });
  }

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

  private async assertTeamInDepartment(
    teamId: string | null,
    departmentId: string,
  ): Promise<void> {
    if (!teamId) return;
    const team = await this.prisma.team.findUnique({
      where: { id: teamId },
      select: { departmentId: true },
    });
    if (!team) {
      throw new NotFoundException('Équipe introuvable.');
    }
    if (team.departmentId !== departmentId) {
      throw new BadRequestException(
        'L’équipe doit appartenir au département du poste.',
      );
    }
  }

  /** Le poste de rattachement est du même département et ne crée pas de boucle. */
  private async assertParentInDepartment(
    parentPositionId: string | null,
    departmentId: string,
    positionId: string | null,
  ): Promise<void> {
    if (!parentPositionId) return;
    if (parentPositionId === positionId) {
      throw new BadRequestException(
        'Un poste ne peut pas être rattaché à lui-même.',
      );
    }
    const parent = await this.prisma.position.findUnique({
      where: { id: parentPositionId },
      select: { departmentId: true },
    });
    if (!parent) {
      throw new NotFoundException('Poste de rattachement introuvable.');
    }
    if (parent.departmentId !== departmentId) {
      throw new BadRequestException(
        'Le poste de rattachement doit appartenir au même département.',
      );
    }
    if (positionId) {
      const positions = await this.prisma.position.findMany({
        where: { departmentId },
        select: { id: true, parentPositionId: true },
      });
      const parents = new Map(
        positions.map((item) => [item.id, item.parentPositionId ?? null]),
      );
      let current: string | null = parentPositionId;
      for (let depth = 0; current && depth <= positions.length; depth++) {
        if (current === positionId) {
          throw new BadRequestException(
            'Ce rattachement créerait une boucle entre les postes.',
          );
        }
        current = parents.get(current) ?? null;
      }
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

  private async assertPositionTitleFree(
    departmentId: string,
    teamId: string | null,
    title: string,
    exceptId?: string,
  ) {
    const positions = await this.prisma.position.findMany({
      where: { departmentId },
      select: { id: true, title: true, teamId: true },
    });
    this.assertNameFree(
      positions
        .filter((item) => (item.teamId ?? null) === teamId)
        .map((item) => ({ id: item.id, name: item.title })),
      title,
      exceptId,
      teamId
        ? 'Un poste porte déjà cet intitulé dans cette équipe.'
        : 'Un poste porte déjà cet intitulé dans ce département.',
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
