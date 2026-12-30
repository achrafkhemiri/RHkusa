import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertHoldersHaveOriginRole,
  syncLeadershipPermissions,
} from '../employees/leadership-permissions';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  employeeScopeWhere,
  keepVisible,
  placementInScope,
  projectScopeWhere,
  scopeFor,
  visibleUnits,
} from '../auth/data-scope';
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
import { normalizeTaxId, taxIdRoot } from './tax-id';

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
  // Responsable : permissions fusionnées (défaut) ou remplacées.
  leadershipPermissionMode: true,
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
const MAX_LOGO_SIZE = 2 * 1024 * 1024;
const LOGO_FORMATS = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
]);

export type LogoUpload = {
  buffer: Buffer;
  mimetype: string;
  size: number;
};

/** Vérifie que le contenu correspond bien au type annoncé (PNG, JPEG ou WebP). */
function validLogoSignature(file: LogoUpload): boolean {
  const bytes = file.buffer;
  if (!bytes?.length || bytes.length !== file.size) return false;
  if (file.mimetype === 'image/png') {
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (file.mimetype === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return (
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

/** L'emplacement du fichier reste côté serveur ; le client sait seulement s'il y a un logo. */
function presentCompany<
  T extends { logoStorageKey: string | null; logoMimeType: string | null },
>(company: T) {
  const { logoStorageKey, logoMimeType, ...rest } = company;
  // Le fichier peut manquer (base partagée, autre poste) : pas de logo annoncé dans ce cas.
  const hasLogo = Boolean(
    logoStorageKey &&
    logoMimeType &&
    existsSync(
      join(process.cwd(), 'storage', 'company-logos', basename(logoStorageKey)),
    ),
  );
  return { ...rest, hasLogo };
}

@Injectable()
export class OrganizationService {
  private readonly logosDirectory = join(
    process.cwd(),
    'storage',
    'company-logos',
  );

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Organigramme limité au périmètre de « organization.read » : les unités couvertes et leurs
   * parents (contexte), les employés et projets de ces unités seulement.
   */
  async orgChart(user?: AuthenticatedUser) {
    const scope = user ? scopeFor(user, 'organization.read') : null;
    const visible = scope ? await visibleUnits(this.prisma, scope) : null;
    const employeeScope = scope
      ? employeeScopeWhere(scope, user?.id)
      : undefined;
    const projectScope = scope ? projectScopeWhere(scope) : undefined;
    const [
      allCompanies,
      allBranches,
      allDepartments,
      allTeams,
      employees,
      projects,
    ] = await Promise.all([
      this.prisma.company.findMany({ orderBy: { createdAt: 'desc' } }),
      this.prisma.branch.findMany({
        include: branchInclude,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.department.findMany({
        include: departmentInclude,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.team.findMany({
        include: teamInclude,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.employee.findMany({
        where: employeeScope,
        select: employeeSelect,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      // Projets actifs rattachés à une entreprise, pour les cartes « Entreprises ».
      this.prisma.project.findMany({
        where: {
          isArchived: false,
          companyId: { not: null },
          ...(projectScope ? { AND: [projectScope] } : {}),
        },
        select: {
          id: true,
          name: true,
          status: true,
          startDate: true,
          endDate: true,
          companyId: true,
          _count: { select: { members: true, tasks: true } },
        },
        orderBy: { endDate: 'asc' },
      }),
    ]);

    const companies = visible
      ? keepVisible(allCompanies, visible, 'companies')
      : allCompanies;
    const branches = visible
      ? keepVisible(allBranches, visible, 'branches')
      : allBranches;
    const departments = visible
      ? keepVisible(allDepartments, visible, 'departments')
      : allDepartments;
    const teams = visible ? keepVisible(allTeams, visible, 'teams') : allTeams;
    return {
      companies: companies.map(presentCompany),
      branches,
      departments,
      teams,
      employees,
      projects: projects.map(({ _count, ...project }) => ({
        ...project,
        memberCount: _count.members,
        taskCount: _count.tasks,
      })),
    };
  }

  // ─── Périmètre de gestion ───────────────────────────────────────────────────

  /**
   * Refuse de créer, modifier ou supprimer une unité hors du périmètre de « organization.manage ».
   * Une entreprise demande l'entreprise entière ; créer une entreprise demande toute l'organisation.
   */
  async assertManagesUnit(
    user: AuthenticatedUser,
    kind: 'new-company' | 'company' | 'branch' | 'department' | 'team',
    id?: string | null,
  ): Promise<void> {
    const scope = scopeFor(user, 'organization.manage');
    if (scope.all) return;
    let allowed = false;
    if (kind === 'company') {
      allowed = !!id && scope.companyIds.includes(id);
    } else if (kind === 'branch' && id) {
      const branch = await this.prisma.branch.findUnique({
        where: { id },
        select: { companyId: true },
      });
      allowed =
        !!branch &&
        placementInScope(scope, {
          companyId: branch.companyId,
          branchId: id,
          departmentId: null,
          teamId: null,
        });
    } else if (kind === 'department' && id) {
      const department = await this.prisma.department.findUnique({
        where: { id },
        select: { companyId: true, branchId: true },
      });
      allowed =
        !!department &&
        placementInScope(scope, {
          companyId: department.companyId,
          branchId: department.branchId,
          departmentId: id,
          teamId: null,
        });
    } else if (kind === 'team' && id) {
      const team = await this.prisma.team.findUnique({
        where: { id },
        select: {
          departmentId: true,
          department: { select: { companyId: true, branchId: true } },
        },
      });
      allowed =
        !!team &&
        placementInScope(scope, {
          companyId: team.department.companyId,
          branchId: team.department.branchId,
          departmentId: team.departmentId,
          teamId: id,
        });
    }
    if (!allowed) {
      throw new ForbiddenException(
        kind === 'new-company'
          ? 'Créer une entreprise demande un périmètre « Toute l’organisation ».'
          : 'Cette unité est hors de votre périmètre : vous ne pouvez pas la modifier.',
      );
    }
  }

  // ─── Création ───────────────────────────────────────────────────────────────

  async createCompany(dto: CreateCompanyDto) {
    await this.assertCompanyNameFree(dto.name);
    const taxId = normalizeTaxId(dto.taxId);
    await this.assertTaxIdFree(taxId);
    return presentCompany(
      await this.prisma.company.create({
        data: {
          name: dto.name,
          taxId,
          address: dto.address ?? null,
          phone: dto.phone ?? null,
        },
      }),
    );
  }

  async createBranch(dto: CreateBranchDto, actorId?: string) {
    await this.requireCompany(dto.companyId);
    await this.assertBranchNameFree(dto.companyId, dto.name);
    const director = dto.directorEmployeeId
      ? await this.requireDirectorCandidate(
          dto.directorEmployeeId,
          dto.companyId,
        )
      : null;
    if (!director) {
      return this.prisma.branch.create({
        data: {
          companyId: dto.companyId,
          name: dto.name,
          address: dto.address ?? null,
        },
        include: branchInclude,
      });
    }
    return this.prisma.$transaction(async (transaction) => {
      const branch = await transaction.branch.create({
        data: {
          companyId: dto.companyId,
          name: dto.name,
          address: dto.address ?? null,
        },
        select: { id: true, name: true },
      });
      await this.appointDirector(transaction, branch, director, actorId);
      await syncLeadershipPermissions(transaction, [director.id], {
        actorId,
        modes: { [director.id]: dto.leadershipPermissionMode },
      });
      return transaction.branch.findUniqueOrThrow({
        where: { id: branch.id },
        include: branchInclude,
      });
    });
  }

  /** Directeur (d'entreprise ou de branche) : un employé actif de l'entreprise. */
  private async requireDirectorCandidate(
    employeeId: string,
    companyId: string,
  ) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId, status: 'ACTIVE' },
      select: { id: true, branchId: true, departmentId: true },
    });
    if (!employee) {
      throw new BadRequestException(
        'Le directeur doit être un employé actif de cette entreprise.',
      );
    }
    return employee;
  }

  /**
   * Nomme le directeur et le rattache à la branche. S'il venait d'ailleurs, il quitte son
   * département et son équipe, et les responsabilités devenues incohérentes lui sont retirées
   * (chef d'un département ou d'une équipe d'une autre branche). Il ne dirige qu'une branche.
   */
  private async appointDirector(
    transaction: Prisma.TransactionClient,
    branch: { id: string; name: string },
    employee: {
      id: string;
      branchId: string | null;
      departmentId: string | null;
    },
    actorId?: string,
  ) {
    const moved = (employee.branchId ?? null) !== branch.id;
    if (moved) {
      await transaction.employee.update({
        where: { id: employee.id },
        data: { branchId: branch.id, departmentId: null, teamId: null },
      });
      await transaction.team.updateMany({
        where: { leadEmployeeId: employee.id },
        data: { leadEmployeeId: null },
      });
      await transaction.department.updateMany({
        where: { managerEmployeeId: employee.id },
        data: { managerEmployeeId: null },
      });
    }
    await transaction.branch.updateMany({
      where: { directorEmployeeId: employee.id, id: { not: branch.id } },
      data: { directorEmployeeId: null },
    });
    await transaction.branch.update({
      where: { id: branch.id },
      data: { directorEmployeeId: employee.id },
    });
    await transaction.employeeHistory.create({
      data: {
        employeeId: employee.id,
        actorId: actorId ?? null,
        type: 'PROFILE_UPDATED',
        description: moved
          ? `Nommé directeur de la branche « ${branch.name} » et rattaché à cette branche`
          : `Nommé directeur de la branche « ${branch.name} »`,
      },
    });
  }

  async createDepartment(dto: CreateDepartmentDto, actorId?: string) {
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
    const manager = dto.managerEmployeeId
      ? await this.requireManagerCandidate(dto.managerEmployeeId, dto.companyId)
      : null;
    if (!manager) {
      return this.prisma.department.create({
        data: { companyId: dto.companyId, branchId, name: dto.name },
        include: departmentInclude,
      });
    }
    return this.prisma.$transaction(async (transaction) => {
      const department = await transaction.department.create({
        data: { companyId: dto.companyId, branchId, name: dto.name },
        select: { id: true, name: true, branchId: true },
      });
      await this.appointManager(transaction, department, manager, actorId);
      await syncLeadershipPermissions(transaction, [manager.id], {
        actorId,
        modes: { [manager.id]: dto.leadershipPermissionMode },
      });
      return transaction.department.findUniqueOrThrow({
        where: { id: department.id },
        include: departmentInclude,
      });
    });
  }

  async createTeam(dto: CreateTeamDto, actorId?: string) {
    await this.requireDepartment(dto.departmentId);
    await this.assertTeamNameFree(dto.departmentId, dto.name);
    if (!dto.leadEmployeeId) {
      return this.prisma.team.create({
        data: { departmentId: dto.departmentId, name: dto.name },
        include: teamInclude,
      });
    }
    const department = await this.prisma.department.findUniqueOrThrow({
      where: { id: dto.departmentId },
      select: { id: true, companyId: true, branchId: true },
    });
    const lead = await this.prisma.employee.findFirst({
      where: {
        id: dto.leadEmployeeId,
        companyId: department.companyId,
        status: 'ACTIVE',
      },
      select: { id: true, branchId: true, departmentId: true },
    });
    if (!lead) {
      throw new BadRequestException(
        'Le chef d’équipe doit être un employé actif de cette entreprise.',
      );
    }
    return this.prisma.$transaction(async (transaction) => {
      const team = await transaction.team.create({
        data: { departmentId: department.id, name: dto.name },
        select: { id: true, name: true },
      });
      await this.appointTeamLead(transaction, team, department, lead, actorId);
      await syncLeadershipPermissions(transaction, [lead.id], {
        actorId,
        modes: { [lead.id]: dto.leadershipPermissionMode },
      });
      return transaction.team.findUniqueOrThrow({
        where: { id: team.id },
        include: teamInclude,
      });
    });
  }

  /**
   * Nomme le chef de la nouvelle équipe et l'y rattache (avec le département et la branche).
   * Il ne dirige plus d'autre équipe ; s'il change de département ou de branche, les
   * responsabilités devenues incohérentes lui sont retirées (chef d'un autre département,
   * directeur d'une autre branche).
   */
  private async appointTeamLead(
    transaction: Prisma.TransactionClient,
    team: { id: string; name: string },
    department: { id: string; branchId: string | null },
    employee: {
      id: string;
      branchId: string | null;
      departmentId: string | null;
    },
    actorId?: string,
  ) {
    const branchId = department.branchId ?? null;
    await transaction.employee.update({
      where: { id: employee.id },
      data: { teamId: team.id, departmentId: department.id, branchId },
    });
    await transaction.team.updateMany({
      where: { leadEmployeeId: employee.id, id: { not: team.id } },
      data: { leadEmployeeId: null },
    });
    if (employee.departmentId !== department.id) {
      await transaction.department.updateMany({
        where: { managerEmployeeId: employee.id },
        data: { managerEmployeeId: null },
      });
    }
    if ((employee.branchId ?? null) !== branchId) {
      await transaction.branch.updateMany({
        where: { directorEmployeeId: employee.id },
        data: { directorEmployeeId: null },
      });
    }
    await transaction.team.update({
      where: { id: team.id },
      data: { leadEmployeeId: employee.id },
    });
    await transaction.employeeHistory.create({
      data: {
        employeeId: employee.id,
        actorId: actorId ?? null,
        type: 'PROFILE_UPDATED',
        description: `Nommé chef de l’équipe « ${team.name} » et rattaché à cette équipe`,
      },
    });
  }

  /**
   * Rattache un employé actif de la même entreprise à un département (sans équipe)
   * ou à une équipe (et donc à son département et à sa branche). Les responsabilités
   * devenues incohérentes lui sont retirées : chef d'une autre équipe, chef de son
   * ancien département, directeur de son ancienne branche.
   */
  async assignEmployee(
    target: { departmentId: string } | { teamId: string },
    employeeId: string,
    actorId?: string,
  ) {
    let team: { id: string; name: string } | null = null;
    let departmentId: string;
    if ('teamId' in target) {
      const found = await this.prisma.team.findUnique({
        where: { id: target.teamId },
        select: { id: true, name: true, departmentId: true },
      });
      if (!found) throw new NotFoundException('Équipe introuvable.');
      team = { id: found.id, name: found.name };
      departmentId = found.departmentId;
    } else {
      departmentId = target.departmentId;
    }
    const department = await this.prisma.department.findUnique({
      where: { id: departmentId },
      select: { id: true, name: true, companyId: true, branchId: true },
    });
    if (!department) throw new NotFoundException('Département introuvable.');
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: employeeId,
        companyId: department.companyId,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        branchId: true,
        departmentId: true,
        teamId: true,
      },
    });
    if (!employee) {
      throw new BadRequestException(
        'L’employé doit être un employé actif de cette entreprise.',
      );
    }
    const branchId = department.branchId ?? null;
    const teamId = team?.id ?? null;
    if (
      employee.departmentId === department.id &&
      (employee.teamId ?? null) === teamId
    ) {
      throw new ConflictException(
        team
          ? 'Cet employé fait déjà partie de cette équipe.'
          : 'Cet employé est déjà rattaché directement à ce département.',
      );
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.employee.update({
        where: { id: employee.id },
        data: { departmentId: department.id, branchId, teamId },
      });
      // Il ne dirige plus que son équipe ; rattaché au département sans équipe,
      // il garde la direction des équipes de ce département.
      await transaction.team.updateMany({
        where: {
          leadEmployeeId: employee.id,
          ...(teamId
            ? { id: { not: teamId } }
            : { departmentId: { not: department.id } }),
        },
        data: { leadEmployeeId: null },
      });
      if (employee.departmentId !== department.id) {
        await transaction.department.updateMany({
          where: { managerEmployeeId: employee.id },
          data: { managerEmployeeId: null },
        });
      }
      if ((employee.branchId ?? null) !== branchId) {
        await transaction.branch.updateMany({
          where: { directorEmployeeId: employee.id },
          data: { directorEmployeeId: null },
        });
      }
      await transaction.employeeHistory.create({
        data: {
          employeeId: employee.id,
          actorId: actorId ?? null,
          type: 'PROFILE_UPDATED',
          description: team
            ? `Rattaché à l’équipe « ${team.name} » (département « ${department.name} »)`
            : `Rattaché au département « ${department.name} »`,
        },
      });
      // Responsabilités retirées : son rôle d'origine et ses permissions sont rétablis.
      await syncLeadershipPermissions(transaction, [employee.id], { actorId });
    });
    return { employeeId: employee.id, departmentId: department.id, teamId };
  }

  // ─── Modification ───────────────────────────────────────────────────────────

  async updateCompany(id: string, dto: UpdateCompanyDto, actorId?: string) {
    await this.requireCompany(id);
    const current = await this.prisma.company.findUnique({
      where: { id },
      select: { directorEmployeeId: true },
    });
    const previousDirector = current?.directorEmployeeId ?? null;
    if (dto.directorEmployeeId) {
      await this.requireDirectorCandidate(dto.directorEmployeeId, id);
    }
    const directorChanged =
      dto.directorEmployeeId !== undefined &&
      dto.directorEmployeeId !== previousDirector;
    if (directorChanged) {
      await assertHoldersHaveOriginRole(this.prisma, [previousDirector]);
    }
    if (dto.name !== undefined) {
      await this.assertCompanyNameFree(dto.name, id);
    }
    const taxId =
      dto.taxId !== undefined ? normalizeTaxId(dto.taxId) : undefined;
    if (taxId) {
      await this.assertTaxIdFree(taxId, id);
    }
    const company = await this.prisma.$transaction(async (transaction) => {
      if (directorChanged && dto.directorEmployeeId) {
        // Un employé ne dirige qu'une entreprise.
        await transaction.company.updateMany({
          where: {
            directorEmployeeId: dto.directorEmployeeId,
            id: { not: id },
          },
          data: { directorEmployeeId: null },
        });
      }
      const updated = await transaction.company.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(taxId ? { taxId } : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.directorEmployeeId !== undefined
            ? { directorEmployeeId: dto.directorEmployeeId }
            : {}),
        },
      });
      if (directorChanged && dto.directorEmployeeId) {
        await transaction.employeeHistory.create({
          data: {
            employeeId: dto.directorEmployeeId,
            actorId: actorId ?? null,
            type: 'PROFILE_UPDATED',
            description: `Nommé directeur de l’entreprise « ${updated.name} »`,
          },
        });
      }
      // Nouveau directeur : sauvegarde de son rôle d'origine ; l'ancien retrouve le sien.
      await syncLeadershipPermissions(
        transaction,
        [dto.directorEmployeeId, previousDirector],
        {
          actorId,
          modes: dto.directorEmployeeId
            ? { [dto.directorEmployeeId]: dto.leadershipPermissionMode }
            : {},
        },
      );
      return updated;
    });
    return presentCompany(company);
  }

  async updateBranch(id: string, dto: UpdateBranchDto, actorId?: string) {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { companyId: true, directorEmployeeId: true },
    });
    if (!branch) {
      throw new NotFoundException('Branche introuvable.');
    }
    if (dto.name !== undefined) {
      await this.assertBranchNameFree(branch.companyId, dto.name, id);
    }
    // Directeur inchangé : rien à refaire (ni rattachement, ni historique).
    const director =
      dto.directorEmployeeId &&
      dto.directorEmployeeId !== branch.directorEmployeeId
        ? await this.requireDirectorCandidate(
            dto.directorEmployeeId,
            branch.companyId,
          )
        : null;
    if (
      dto.directorEmployeeId !== undefined &&
      dto.directorEmployeeId !== branch.directorEmployeeId
    ) {
      await assertHoldersHaveOriginRole(this.prisma, [
        branch.directorEmployeeId,
      ]);
    }
    return this.prisma.$transaction(async (transaction) => {
      let updated = await transaction.branch.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
          ...(dto.directorEmployeeId === null
            ? { directorEmployeeId: null }
            : {}),
        },
        include: branchInclude,
      });
      if (director) {
        await this.appointDirector(transaction, updated, director, actorId);
        updated = await transaction.branch.findUniqueOrThrow({
          where: { id },
          include: branchInclude,
        });
      }
      // Nouveau directeur : sauvegarde de son rôle d'origine ; l'ancien retrouve le sien.
      await syncLeadershipPermissions(
        transaction,
        [dto.directorEmployeeId, branch.directorEmployeeId],
        {
          actorId,
          modes: dto.directorEmployeeId
            ? { [dto.directorEmployeeId]: dto.leadershipPermissionMode }
            : {},
        },
      );
      return updated;
    });
  }

  async updateDepartment(
    id: string,
    dto: UpdateDepartmentDto,
    actorId?: string,
  ) {
    const department = await this.prisma.department.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        companyId: true,
        branchId: true,
        managerEmployeeId: true,
      },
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
    // Chef inchangé : rien à refaire (ni rattachement, ni historique).
    const manager =
      dto.managerEmployeeId &&
      dto.managerEmployeeId !== department.managerEmployeeId
        ? await this.requireManagerCandidate(
            dto.managerEmployeeId,
            department.companyId,
          )
        : null;
    if (
      dto.managerEmployeeId !== undefined &&
      dto.managerEmployeeId !== department.managerEmployeeId
    ) {
      await assertHoldersHaveOriginRole(this.prisma, [
        department.managerEmployeeId,
      ]);
    }
    return this.prisma.$transaction(async (transaction) => {
      await transaction.department.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.managerEmployeeId === null
            ? { managerEmployeeId: null }
            : {}),
        },
      });
      if (manager) {
        await this.appointManager(
          transaction,
          { ...department, name: dto.name ?? department.name },
          manager,
          actorId,
        );
      }
      // Nouveau chef : sauvegarde de son rôle d'origine ; l'ancien retrouve le sien.
      await syncLeadershipPermissions(
        transaction,
        [dto.managerEmployeeId, department.managerEmployeeId],
        {
          actorId,
          modes: dto.managerEmployeeId
            ? { [dto.managerEmployeeId]: dto.leadershipPermissionMode }
            : {},
        },
      );
      return transaction.department.findUniqueOrThrow({
        where: { id },
        include: departmentInclude,
      });
    });
  }

  /** Chef de département : un employé actif de l'entreprise (rattaché ou non à un département). */
  private async requireManagerCandidate(employeeId: string, companyId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId, status: 'ACTIVE' },
      select: { id: true, branchId: true, departmentId: true },
    });
    if (!employee) {
      throw new BadRequestException(
        'Le chef de département doit être un employé actif de cette entreprise.',
      );
    }
    return employee;
  }

  /**
   * Nomme le chef et le rattache au département (et à sa branche). S'il venait d'ailleurs,
   * il quitte son équipe, et les responsabilités devenues incohérentes lui sont retirées
   * (chef d'une équipe d'un autre département, directeur d'une autre branche).
   * Un employé ne dirige qu'un seul département.
   */
  private async appointManager(
    transaction: Prisma.TransactionClient,
    department: { id: string; name: string; branchId: string | null },
    employee: {
      id: string;
      branchId: string | null;
      departmentId: string | null;
    },
    actorId?: string,
  ) {
    const branchId = department.branchId ?? null;
    if (employee.departmentId !== department.id) {
      await transaction.employee.update({
        where: { id: employee.id },
        data: { departmentId: department.id, branchId, teamId: null },
      });
      await transaction.team.updateMany({
        where: { leadEmployeeId: employee.id },
        data: { leadEmployeeId: null },
      });
      if ((employee.branchId ?? null) !== branchId) {
        await transaction.branch.updateMany({
          where: { directorEmployeeId: employee.id },
          data: { directorEmployeeId: null },
        });
      }
    }
    await transaction.department.updateMany({
      where: { managerEmployeeId: employee.id, id: { not: department.id } },
      data: { managerEmployeeId: null },
    });
    await transaction.department.update({
      where: { id: department.id },
      data: { managerEmployeeId: employee.id },
    });
    await transaction.employeeHistory.create({
      data: {
        employeeId: employee.id,
        actorId: actorId ?? null,
        type: 'PROFILE_UPDATED',
        description:
          employee.departmentId === department.id
            ? `Nommé chef du département « ${department.name} »`
            : `Nommé chef du département « ${department.name} » et rattaché à ce département`,
      },
    });
  }

  async updateTeam(id: string, dto: UpdateTeamDto, actorId?: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { departmentId: true, leadEmployeeId: true },
    });
    if (!team) {
      throw new NotFoundException('Équipe introuvable.');
    }
    if (dto.name !== undefined) {
      await this.assertTeamNameFree(team.departmentId, dto.name, id);
    }
    if (dto.leadEmployeeId) {
      // Membre de l'équipe, ou rattaché au département sans être membre d'une équipe (chef uniquement).
      await this.assertActiveMember(
        dto.leadEmployeeId,
        {
          departmentId: team.departmentId,
          OR: [{ teamId: id }, { teamId: null }, { teamId: { isSet: false } }],
        },
        'Le chef d’équipe doit être un employé actif de cette équipe ou de son département (sans autre équipe).',
      );
    }
    if (
      dto.leadEmployeeId !== undefined &&
      dto.leadEmployeeId !== team.leadEmployeeId
    ) {
      await assertHoldersHaveOriginRole(this.prisma, [team.leadEmployeeId]);
    }
    return this.prisma.$transaction(async (transaction) => {
      const updated = await transaction.team.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.leadEmployeeId !== undefined
            ? { leadEmployeeId: dto.leadEmployeeId }
            : {}),
        },
        include: teamInclude,
      });
      // Nouveau chef : sauvegarde de son rôle d'origine ; l'ancien retrouve le sien.
      await syncLeadershipPermissions(
        transaction,
        [dto.leadEmployeeId, team.leadEmployeeId],
        {
          actorId,
          modes: dto.leadEmployeeId
            ? { [dto.leadEmployeeId]: dto.leadershipPermissionMode }
            : {},
        },
      );
      return updated;
    });
  }

  /** Le directeur / manager / chef d'équipe est choisi parmi les employés actifs rattachés. */
  private async assertActiveMember(
    employeeId: string,
    where: Prisma.EmployeeWhereInput,
    message: string,
  ) {
    const found = await this.prisma.employee.count({
      where: { id: employeeId, status: 'ACTIVE', ...where },
    });
    if (!found) {
      throw new BadRequestException(message);
    }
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
    const company = await this.prisma.company.delete({ where: { id } });
    // Les accès supplémentaires à cette unité n'ont plus d'objet.
    await this.prisma.accessGrant.deleteMany({ where: { unitId: id } });
    await this.removeLogoFile(company.logoStorageKey);
    return presentCompany(company);
  }

  // ─── Logo de l'entreprise ───────────────────────────────────────────────────

  async setCompanyLogo(id: string, file: LogoUpload) {
    const company = await this.prisma.company.findUnique({
      where: { id },
      select: { logoStorageKey: true },
    });
    if (!company) {
      throw new NotFoundException('Entreprise introuvable.');
    }
    const extension = LOGO_FORMATS.get(file.mimetype);
    if (!extension || file.size > MAX_LOGO_SIZE || !validLogoSignature(file)) {
      throw new BadRequestException(
        'Le logo doit être une image PNG, JPEG ou WebP de 2 Mo maximum.',
      );
    }
    const storageKey = `${randomUUID()}${extension}`;
    await mkdir(this.logosDirectory, { recursive: true });
    await writeFile(join(this.logosDirectory, storageKey), file.buffer, {
      flag: 'wx',
      mode: 0o600,
    });
    const updated = await this.prisma.company.update({
      where: { id },
      data: {
        logoStorageKey: storageKey,
        logoMimeType: file.mimetype,
        logoUpdatedAt: new Date(),
      },
    });
    await this.removeLogoFile(company.logoStorageKey);
    return presentCompany(updated);
  }

  async removeCompanyLogo(id: string) {
    const company = await this.prisma.company.findUnique({
      where: { id },
      select: { logoStorageKey: true },
    });
    if (!company) {
      throw new NotFoundException('Entreprise introuvable.');
    }
    const updated = await this.prisma.company.update({
      where: { id },
      data: { logoStorageKey: null, logoMimeType: null, logoUpdatedAt: null },
    });
    await this.removeLogoFile(company.logoStorageKey);
    return presentCompany(updated);
  }

  async companyLogoFile(
    id: string,
  ): Promise<{ path: string; mimeType: string }> {
    const company = await this.prisma.company.findUnique({
      where: { id },
      select: { logoStorageKey: true, logoMimeType: true },
    });
    const path = company?.logoStorageKey
      ? join(this.logosDirectory, basename(company.logoStorageKey))
      : null;
    if (!path || !company?.logoMimeType || !existsSync(path)) {
      throw new NotFoundException('Cette entreprise n’a pas de logo.');
    }
    return {
      path,
      mimeType: company.logoMimeType,
    };
  }

  private async removeLogoFile(storageKey: string | null): Promise<void> {
    if (!storageKey) return;
    try {
      await unlink(join(this.logosDirectory, basename(storageKey)));
    } catch {
      // Fichier déjà absent : rien à faire.
    }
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
    const deleted = await this.prisma.branch.delete({ where: { id } });
    await this.prisma.accessGrant.deleteMany({ where: { unitId: id } });
    return deleted;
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
    const department = await this.prisma.department.delete({ where: { id } });
    await this.prisma.accessGrant.deleteMany({ where: { unitId: id } });
    return department;
  }

  async deleteTeam(id: string, actorId?: string) {
    const team = await this.prisma.team.findUnique({
      where: { id },
      select: { id: true, leadEmployeeId: true },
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
    const deleted = await this.prisma.team.delete({ where: { id } });
    await this.prisma.accessGrant.deleteMany({ where: { unitId: id } });
    // Son chef (rattaché au département seulement) retrouve son rôle d'origine.
    if (team.leadEmployeeId) {
      await this.prisma.$transaction((transaction) =>
        syncLeadershipPermissions(transaction, [team.leadEmployeeId], {
          actorId,
        }),
      );
    }
    return deleted;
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

  /** Un matricule fiscal (identifiant unique : 7 chiffres + clé) ne désigne qu'une entreprise. */
  private async assertTaxIdFree(taxId: string, exceptId?: string) {
    const companies = await this.prisma.company.findMany({
      where: { taxId: { not: null } },
      select: { id: true, taxId: true },
    });
    const clash = companies.find(
      (company) =>
        company.id !== exceptId &&
        company.taxId &&
        taxIdRoot(company.taxId) === taxIdRoot(taxId),
    );
    if (clash) {
      throw new ConflictException(
        'Une entreprise utilise déjà ce matricule fiscal.',
      );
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
