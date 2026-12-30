import { ADMIN_ROLE_CODE } from '../configuration/configuration.permissions';
import {
  isLeadershipRole,
  LEADERSHIP_ROLE_CODES,
} from '../roles/leadership-roles';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  interimLinksInclude,
  interimLinksOf,
  interimPair,
  interimPartnerSelect,
  partnerIdsOf,
  withInterims,
} from './interim-links';
import {
  applyLeadership,
  currentLeadership,
  NO_LEADERSHIP,
  resolveLeadership,
  sameLeadership,
} from './leadership';
import {
  assertHoldersHaveOriginRole,
  holdersOf,
  syncLeadershipPermissions,
} from './leadership-permissions';
import { EmployeeHistoryType, EmployeeStatus, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  firstAvailableUsername,
  normalizeUsername,
  USERNAME_PATTERN,
  usernameBase,
} from '../common/username';
import { DEFAULT_EMPLOYEE_PASSWORD } from '../common/default-password';
import {
  CODE_PREFIXES,
  createWithSequentialCode,
  nextSequentialCode,
} from '../common/sequential-code';
import { assertMayChangeConfigAccess } from '../configuration/configuration.permissions';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  assertEmployeeInScope,
  employeeInScope,
  employeeScopeWhere,
  Placement,
  placementInScope,
  keepVisible,
  placementSelect,
  resolvePlacement,
  scopeFor,
  scopeForAny,
  visibleUnits,
} from '../auth/data-scope';
import { UsersService } from '../users/users.service';
import { roundDays } from '../leaves/leave-accrual';
import { effectiveType, settingKey } from '../leaves/leave-type-overrides';
import {
  CreateEmployeeDto,
  CreateEmploymentContractDto,
  CreateReferenceValueDto,
  ReferenceKind,
  UpdateEmployeeDto,
  UpdateEmploymentContractDto,
  EmployeeExtraFieldsDto,
} from './dto/employee.dto';

const referenceSelect = { select: { id: true, label: true } } as const;

/** « 23/06/2027 » (date UTC). */
function formatDayFr(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
}

/** Règle d'un type de congé utile à la saisie des soldes initiaux. */
const LEAVE_RULE_SELECT = {
  name: true,
  isActive: true,
  accrualMethod: true,
  accrualDays: true,
  accrueAtPeriodStart: true,
  prorateOpeningPeriod: true,
} as const;

const employeeListInclude = {
  user: {
    select: {
      id: true,
      email: true,
      username: true,
      status: true,
      roles: {
        select: { role: { select: { id: true, code: true, name: true } } },
      },
    },
  },
  // Affectation : entreprise > branche (facultative) > département > équipe.
  company: { select: { id: true, name: true } },
  branch: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
  // Binômes d'intérim (réciproques), lus des deux côtés de la relation
  ...interimLinksInclude,
  degreeLevel: referenceSelect,
  degreeName: referenceSelect,
  institution: referenceSelect,
  skillDomain: referenceSelect,
  skillCategories: {
    select: {
      skillCategory: {
        select: { id: true, label: true, skillDomainId: true },
      },
    },
  },
  experience: referenceSelect,
  contractType: referenceSelect,
  qualification: referenceSelect,
  qualificationLinks: {
    select: {
      qualification: { select: { id: true, label: true, roleId: true } },
    },
  },
  // Salaire mensuel brut en vigueur (réglage de paie le plus récent)
  salarySettings: {
    orderBy: { effectiveFrom: 'desc' },
    take: 1,
    select: { monthlyGrossSalaryMillimes: true, effectiveFrom: true },
  },
} satisfies Prisma.EmployeeInclude;

const employeeDetailsInclude = {
  ...employeeListInclude,
  contracts: { orderBy: { startDate: 'desc' } },
  documents: {
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      createdAt: true,
      uploadedBy: { select: { id: true, email: true } },
    },
    orderBy: { createdAt: 'desc' },
  },
  history: {
    include: { actor: { select: { id: true, email: true } } },
    orderBy: { createdAt: 'desc' },
  },
} satisfies Prisma.EmployeeInclude;

/** Champs qui pointent vers une liste de référence. */
type ReferenceField =
  | 'degreeLevelId'
  | 'degreeNameId'
  | 'institutionId'
  | 'skillDomainId'
  | 'experienceId'
  | 'contractTypeId'
  | 'qualificationId';

const REFERENCE_FIELDS: ReferenceField[] = [
  'degreeLevelId',
  'degreeNameId',
  'institutionId',
  'skillDomainId',
  'experienceId',
  'contractTypeId',
  'qualificationId',
];

const REFERENCE_LABELS: Record<ReferenceField, string> = {
  degreeLevelId: 'Le niveau d’études',
  degreeNameId: 'La spécialité',
  institutionId: 'L’établissement',
  skillDomainId: 'Le domaine',
  experienceId: 'L’expérience',
  contractTypeId: 'Le type de contrat',
  qualificationId: 'La qualification',
};

/** Identifiants qui doivent rester uniques, dans l'ordre où l'assistant les présente. */
const IDENTITY_FIELDS = ['username', 'cin', 'email', 'phone'] as const;
type IdentityField = (typeof IDENTITY_FIELDS)[number];
type IdentityValues = Partial<Record<IdentityField, string>>;

/** Champs obligatoires à la création, qui ne peuvent donc pas être vidés en modification. */
const REQUIRED_ON_UPDATE: Partial<Record<keyof UpdateEmployeeDto, string>> = {
  birthDate: 'La date de naissance',
  cin: 'Le CIN',
  address: 'L’adresse',
  email: 'L’e-mail',
  phone: 'Le téléphone',
  hiredAt: 'La date d’embauche',
  experienceId: 'L’expérience',
  contractTypeId: 'Le type de contrat',
  companyId: 'L’entreprise',
};

const MIN_AGE = 18;
const MAX_AGE = 70;

/** État complet (après fusion avec l'existant) d'une fiche, pour les contrôles de cohérence. */
interface EmployeeState {
  birthDate: Date | null;
  hiredAt: Date | null;
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
  skillDomainId: string | null;
  skillCategoryIds: string[];
}

const supportedDocuments = new Map([
  [
    'application/pdf',
    { storageExtension: '.pdf', allowedExtensions: ['.pdf'] },
  ],
  [
    'image/jpeg',
    { storageExtension: '.jpg', allowedExtensions: ['.jpg', '.jpeg'] },
  ],
  ['image/png', { storageExtension: '.png', allowedExtensions: ['.png'] }],
  [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    { storageExtension: '.docx', allowedExtensions: ['.docx'] },
  ],
]);
const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;

/** Ce que le lecteur peut voir d'une fiche qui n'est pas la sienne. */
export interface ProfileAccess {
  all: boolean;
  contracts: boolean;
  documents: boolean;
}

export interface EmployeeUpload {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

const EXTRA_FIELD_KEYS = [
  'gender',
  'birthPlace',
  'nationality',
  'maritalStatus',
  'childrenCount',
  'cinIssuedAt',
  'cinIssuedPlace',
  'passportNumber',
  'passportExpiresAt',
  'cnssNumber',
  'rib',
] as const;
type ExtraFieldKey = (typeof EXTRA_FIELD_KEYS)[number];

@Injectable()
export class EmployeesService implements OnModuleInit {
  private readonly logger = new Logger(EmployeesService.name);
  private readonly documentsDirectory = join(
    process.cwd(),
    'storage',
    'employee-documents',
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
  ) {}

  /** Employés du périmètre de « employee.all.read » (plus soi-même). */
  async listEmployees(
    user?: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
  ) {
    const employees = await this.prisma.employee.findMany({
      where: user
        ? employeeScopeWhere(scopeFor(user, 'employee.all.read'), user.id)
        : undefined,
      include: employeeListInclude,
      orderBy: { createdAt: 'desc' },
    });
    return employees.map((employee) => withInterims(employee));
  }

  async ownProfile(userId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException(
        'No employee profile is linked to your account',
      );
    }
    return this.getProfile(employee.id, userId, false);
  }

  /**
   * Fiche d'un employé : la sienne, ou toutes avec « employee.all.read ».
   * Les contrats et documents d'un autre employé ne sont joints qu'avec leur permission de lecture.
   */
  async getProfile(
    employeeId: string,
    userId: string,
    access: ProfileAccess | boolean,
  ) {
    const rights: ProfileAccess =
      typeof access === 'boolean'
        ? { all: access, contracts: access, documents: access }
        : access;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: employeeDetailsInclude,
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    const own = employee.userId === userId;
    if (!rights.all && !own) {
      throw new ForbiddenException(
        'You can only view your own employee profile',
      );
    }
    const { contracts, documents, ...profile } = withInterims(employee);
    return {
      ...profile,
      ...(own || rights.contracts ? { contracts } : {}),
      ...(own || rights.documents ? { documents } : {}),
    };
  }

  // ─── Périmètre d'accès (organigramme) ───────────────────────────────────────

  /** Droits sur la fiche d'un employé : chaque permission est limitée à son périmètre. */
  async profileAccess(
    user: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
    employeeId: string,
  ): Promise<ProfileAccess> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: placementSelect,
    });
    const reach = (permission: string) =>
      employeeInScope(scopeFor(user, permission), employee);
    return {
      all: reach('employee.all.read'),
      contracts: reach('employee.contract.read'),
      documents: reach('employee.document.read'),
    };
  }

  /** La permission couvre-t-elle cet employé ? (soi-même exclu : le libre-service s'en charge) */
  async canReach(
    user: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
    permission: string,
    employeeId: string,
  ): Promise<boolean> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: placementSelect,
    });
    return employeeInScope(scopeFor(user, permission), employee);
  }

  /** Refuse une action sur un employé hors du périmètre de la permission. */
  async assertReach(
    user: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
    permission: string,
    employeeId: string,
  ): Promise<void> {
    await assertEmployeeInScope(this.prisma, user, permission, employeeId, {
      allowSelf: false,
    });
  }

  /**
   * Création ou mutation : la nouvelle affectation doit rester dans le périmètre de gestion
   * (un chef de département ne crée ni ne déplace un employé vers un autre département).
   */
  async assertPlacementReach(
    user: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
    raw: Partial<Placement>,
    employeeId?: string,
  ): Promise<void> {
    const scope = scopeFor(user, 'employee.manage');
    if (scope.all) return;
    let target = raw;
    if (employeeId) {
      const current = await this.prisma.employee.findUnique({
        where: { id: employeeId },
        select: placementSelect,
      });
      if (!current) throw new NotFoundException('Employee not found');
      const changes = (
        ['companyId', 'branchId', 'departmentId', 'teamId'] as const
      ).some((field) => raw[field] !== undefined);
      if (!changes) return;
      target = {
        companyId:
          raw.companyId !== undefined ? raw.companyId : current.companyId,
        branchId: raw.branchId !== undefined ? raw.branchId : current.branchId,
        departmentId:
          raw.departmentId !== undefined
            ? raw.departmentId
            : current.departmentId,
        teamId: raw.teamId !== undefined ? raw.teamId : current.teamId,
      };
    }
    const placement = await resolvePlacement(this.prisma, target);
    if (!placementInScope(scope, placement)) {
      throw new ForbiddenException(
        'Cette affectation est hors de votre périmètre : choisissez une unité que vous gérez.',
      );
    }
  }

  // ─── Listes du formulaire ──────────────────────────────────────────────────

  /** Toutes les listes déroulantes du formulaire employé, en un seul appel. */
  async referenceData(
    user?: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
  ) {
    const active = {
      where: { isActive: true },
      select: { id: true, label: true },
      orderBy: { createdAt: 'asc' },
    } as const;
    const [
      degreeLevels,
      degreeNames,
      institutions,
      skillDomains,
      skillCategories,
      experiences,
      contractTypes,
      qualifications,
      roles,
      companies,
      branches,
      departments,
      teams,
      leaveTypes,
      leaveTypeSettings,
    ] = await Promise.all([
      this.prisma.degreeLevel.findMany(active),
      this.prisma.degreeName.findMany(active),
      this.prisma.institution.findMany(active),
      this.prisma.skillDomain.findMany(active),
      this.prisma.skillCategory.findMany({
        where: { isActive: true },
        select: { id: true, label: true, skillDomainId: true },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.experience.findMany(active),
      this.prisma.contractType.findMany(active),
      this.prisma.qualification.findMany({
        where: { isActive: true },
        select: { id: true, label: true, roleId: true },
        orderBy: { label: 'asc' },
      }),
      this.prisma.role.findMany({
        // Le super administrateur n'est pas un poste ; les rôles de responsabilité sont des postes
        // à part (attribués en dirigeant une unité) : renvoyés séparément.
        where: { code: { not: ADMIN_ROLE_CODE } },
        select: { id: true, code: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.company.findMany({
        select: { id: true, name: true, directorEmployeeId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.branch.findMany({
        select: {
          id: true,
          name: true,
          companyId: true,
          directorEmployeeId: true,
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.department.findMany({
        select: {
          id: true,
          name: true,
          companyId: true,
          branchId: true,
          managerEmployeeId: true,
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.team.findMany({
        select: {
          id: true,
          name: true,
          departmentId: true,
          leadEmployeeId: true,
        },
        orderBy: { name: 'asc' },
      }),
      // Étape « Soldes initiaux » : types à solde et leur règle (par entreprise).
      this.prisma.leaveType.findMany({
        where: { tracksBalance: true },
        select: { ...LEAVE_RULE_SELECT, id: true, code: true, companyId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.leaveTypeCompanySetting.findMany({
        select: { ...LEAVE_RULE_SELECT, leaveTypeId: true, companyId: true },
      }),
    ]);
    return {
      degreeLevels,
      degreeNames,
      institutions,
      skillDomains,
      skillCategories,
      experiences,
      contractTypes,
      qualifications,
      roles: roles.filter((role) => !isLeadershipRole(role.code)),
      leaveTypes: leaveTypes.map((type) => ({
        ...type,
        companySettings: leaveTypeSettings.filter(
          (setting) => setting.leaveTypeId === type.id,
        ),
      })),
      // Postes de responsabilité, dans l'ordre de la hiérarchie : branche, département, équipe.
      leadershipPosts: LEADERSHIP_ROLE_CODES.flatMap((code) =>
        roles.filter((role) => role.code === code),
      ),
      // Unités de son périmètre (lecture ou gestion des employés) et leurs parents.
      ...(await this.visibleUnitsOf(user, {
        companies,
        branches,
        departments,
        teams,
      })),
    };
  }

  /** Garde les unités visibles avec « employee.all.read » ou « employee.manage ». */
  private async visibleUnitsOf<
    C extends { id: string },
    B extends { id: string },
    D extends { id: string },
    T extends { id: string },
  >(
    user: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'> | undefined,
    units: { companies: C[]; branches: B[]; departments: D[]; teams: T[] },
  ) {
    if (!user) return units;
    const visible = await visibleUnits(
      this.prisma,
      scopeForAny(user, ['employee.all.read', 'employee.manage']),
    );
    return {
      companies: keepVisible(units.companies, visible, 'companies'),
      branches: keepVisible(units.branches, visible, 'branches'),
      departments: keepVisible(units.departments, visible, 'departments'),
      teams: keepVisible(units.teams, visible, 'teams'),
    };
  }

  /** Ajoute une valeur à une liste (ex. un nouvel établissement), comme dans kusa-erp. */
  async createReferenceValue(
    kind: ReferenceKind,
    dto: CreateReferenceValueDto,
  ) {
    const label = this.requiredText(dto.label, 'label');
    const sameLabel = {
      label: { equals: label, mode: 'insensitive' as const },
    };
    const select = { id: true, label: true } as const;

    const ensureFree = (existing: { id: string } | null) => {
      if (existing) {
        throw new ConflictException(
          `« ${label} » existe déjà dans cette liste`,
        );
      }
    };

    switch (kind) {
      case 'degreeLevels':
        ensureFree(
          await this.prisma.degreeLevel.findFirst({ where: sameLabel, select }),
        );
        return this.prisma.degreeLevel.create({ data: { label }, select });
      case 'degreeNames':
        ensureFree(
          await this.prisma.degreeName.findFirst({ where: sameLabel, select }),
        );
        return this.prisma.degreeName.create({ data: { label }, select });
      case 'institutions':
        ensureFree(
          await this.prisma.institution.findFirst({ where: sameLabel, select }),
        );
        return this.prisma.institution.create({ data: { label }, select });
      case 'skillDomains':
        ensureFree(
          await this.prisma.skillDomain.findFirst({ where: sameLabel, select }),
        );
        return this.prisma.skillDomain.create({ data: { label }, select });
      case 'skillCategories': {
        if (!dto.skillDomainId) {
          throw new BadRequestException(
            'Choisissez le domaine de cette spécialité',
          );
        }
        const domain = await this.prisma.skillDomain.findUnique({
          where: { id: dto.skillDomainId },
          select: { id: true },
        });
        if (!domain) {
          throw new NotFoundException('Domaine introuvable');
        }
        ensureFree(
          await this.prisma.skillCategory.findFirst({
            where: sameLabel,
            select,
          }),
        );
        return this.prisma.skillCategory.create({
          data: { label, skillDomainId: domain.id },
          select: { ...select, skillDomainId: true },
        });
      }
      case 'experiences':
        ensureFree(
          await this.prisma.experience.findFirst({ where: sameLabel, select }),
        );
        return this.prisma.experience.create({ data: { label }, select });
      case 'contractTypes':
        ensureFree(
          await this.prisma.contractType.findFirst({
            where: sameLabel,
            select,
          }),
        );
        return this.prisma.contractType.create({ data: { label }, select });
      case 'qualifications':
        ensureFree(
          await this.prisma.qualification.findFirst({
            where: sameLabel,
            select,
          }),
        );
        if (dto.roleId) {
          await this.requireRole(dto.roleId);
        }
        return this.prisma.qualification.create({
          data: { label, roleId: dto.roleId ?? null },
          select: { ...select, roleId: true },
        });
    }
  }

  // ─── Nom d'utilisateur ─────────────────────────────────────────────────────

  /** Premier nom d'utilisateur libre pour « nom.prenom ». */
  async suggestUsername(firstName: string, lastName: string) {
    const base = usernameBase(lastName, firstName);
    if (!base) {
      throw new BadRequestException(
        'Le nom et le prénom doivent contenir au moins une lettre ou un chiffre',
      );
    }
    return {
      username: await firstAvailableUsername(base, (candidate) =>
        this.usernameTaken(candidate),
      ),
    };
  }

  /** Vérifie qu'un nom d'utilisateur saisi à la main est valide et libre. */
  async usernameAvailability(username: string, employeeId?: string) {
    const normalized = normalizeUsername(username);
    if (!USERNAME_PATTERN.test(normalized)) {
      return { username: normalized, available: false, valid: false };
    }
    const ownerUserId = employeeId
      ? (
          await this.prisma.employee.findUnique({
            where: { id: employeeId },
            select: { userId: true },
          })
        )?.userId
      : null;
    const taken = await this.usernameTaken(
      normalized,
      ownerUserId ?? undefined,
    );
    return { username: normalized, available: !taken, valid: true };
  }

  // ─── Création / modification ───────────────────────────────────────────────

  /**
   * Crée la fiche employé ET son compte de connexion (même principe que kusa-erp).
   * Le mot de passe provisoire n'est renvoyé qu'une seule fois, dans `account`.
   */
  async createEmployee(dto: CreateEmployeeDto, actorId: string) {
    const firstName = this.requiredText(dto.firstName, 'firstName');
    const lastName = this.requiredText(dto.lastName, 'lastName');
    const email = dto.email.trim().toLowerCase();
    const cin = dto.cin.trim();
    const phone = dto.phone.trim();
    const address = this.requiredText(dto.address, 'address');
    const birthDate = this.parseDate(dto.birthDate);
    const hiredAt = this.parseDate(dto.hiredAt);
    const skillCategoryIds = dto.skillCategoryIds ?? [];
    const qualificationIds = this.normalizeQualifications(dto);
    await this.requireQualifications(qualificationIds);

    const username = dto.username
      ? normalizeUsername(dto.username)
      : (await this.suggestUsername(firstName, lastName)).username;

    await this.assertUniqueIdentity({ email, cin, phone, username });
    // Le rôle d'origine est facultatif pour un responsable (il peut être réglé plus tard).
    const leads = Boolean(
      dto.directedCompanyId ||
      dto.directedBranchId ||
      dto.managedDepartmentId ||
      dto.ledTeamId,
    );
    if (!dto.roleId && !leads) {
      throw new BadRequestException('Choisissez le poste de l’employé');
    }
    if (dto.roleId) {
      await this.requireRole(dto.roleId);
      await assertMayChangeConfigAccess(this.prisma, actorId, {
        assignedRoleIds: [dto.roleId],
      });
    }
    for (const field of REFERENCE_FIELDS) {
      const id = dto[field];
      if (id) {
        await this.requireReference(field, id);
      }
    }
    const state: EmployeeState = {
      birthDate,
      hiredAt,
      companyId: dto.companyId,
      branchId: dto.branchId ?? null,
      departmentId: dto.departmentId ?? null,
      teamId: dto.teamId ?? null,
      skillDomainId: dto.skillDomainId ?? null,
      skillCategoryIds,
    };
    await this.validateState(state);
    const { balanceStartDate, openingBalances } =
      await this.resolveOpeningBalances(dto, hiredAt);
    const leadership = await resolveLeadership(
      this.prisma,
      state,
      dto,
      NO_LEADERSHIP,
    );
    // Les responsables remplacés doivent avoir un rôle d'origine à retrouver.
    await assertHoldersHaveOriginRole(
      this.prisma,
      await holdersOf(this.prisma, leadership),
    );

    const employeeNumber =
      dto.employeeNumber?.trim() || (await this.nextEmployeeNumber());
    // Mot de passe initial identique pour tous : l'employé doit le changer à sa première connexion.
    const temporaryPassword = DEFAULT_EMPLOYEE_PASSWORD;
    const passwordHash = await argon2.hash(temporaryPassword);

    try {
      const employee = await this.prisma.$transaction(async (transaction) => {
        const user = await transaction.user.create({
          data: {
            email,
            username,
            passwordHash,
            mustChangePassword: true,
            ...(dto.roleId
              ? {
                  roles: {
                    create: [{ role: { connect: { id: dto.roleId } } }],
                  },
                }
              : {}),
          },
          select: { id: true },
        });
        const created = await transaction.employee.create({
          data: {
            employeeNumber,
            firstName,
            lastName,
            birthDate,
            cin,
            email,
            phone,
            address,
            hiredAt,
            balanceStartDate,
            userId: user.id,
            experienceId: dto.experienceId,
            contractTypeId: dto.contractTypeId,
            degreeLevelId: dto.degreeLevelId ?? null,
            degreeNameId: dto.degreeNameId ?? null,
            institutionId: dto.institutionId ?? null,
            skillDomainId: dto.skillDomainId ?? null,
            qualificationId: dto.qualificationId ?? null,
            companyId: dto.companyId,
            branchId: dto.branchId ?? null,
            departmentId: dto.departmentId ?? null,
            teamId: dto.teamId ?? null,
            skillCategories: {
              create: skillCategoryIds.map((skillCategoryId) => ({
                skillCategoryId,
              })),
            },
            qualificationLinks: {
              create: qualificationIds.map((qualificationId) => ({
                qualificationId,
              })),
            },
            ...this.extraFields(dto, false),
            ...(dto.monthlyGrossSalary != null
              ? {
                  salarySettings: {
                    create: {
                      monthlyGrossSalaryMillimes: Math.round(
                        dto.monthlyGrossSalary * 1000,
                      ),
                      effectiveFrom: hiredAt,
                      createdById: actorId,
                    },
                  },
                }
              : {}),
          },
          select: { id: true },
        });
        const replaced = await holdersOf(transaction, leadership);
        await applyLeadership(transaction, created.id, leadership);
        // Soldes initiaux : année de la date d'initialisation, calcul automatique par-dessus.
        if (balanceStartDate && openingBalances.length) {
          await transaction.leaveBalance.createMany({
            data: openingBalances.map((opening) => ({
              employeeId: created.id,
              leaveTypeId: opening.leaveTypeId,
              year: balanceStartDate.getUTCFullYear(),
              openingDays: opening.days,
              entitledDays: opening.days,
            })),
          });
        }
        const openingNote = balanceStartDate
          ? ` ; soldes de congé initialisés au ${formatDayFr(balanceStartDate)}`
          : '';
        await transaction.employeeHistory.create({
          data: {
            employeeId: created.id,
            actorId,
            type: EmployeeHistoryType.PROFILE_CREATED,
            description: `Création de la fiche employé et du compte ${username}${openingNote}`,
          },
        });
        // Nomination : sauvegarde du rôle d'origine ; les responsables remplacés le retrouvent.
        await syncLeadershipPermissions(
          transaction,
          [created.id, ...replaced],
          {
            actorId,
            modes: { [created.id]: dto.leadershipPermissionMode },
          },
        );
        return withInterims(
          await transaction.employee.findUniqueOrThrow({
            where: { id: created.id },
            include: employeeDetailsInclude,
          }),
        );
      });
      return { ...employee, account: { username, temporaryPassword } };
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  async updateEmployee(
    employeeId: string,
    dto: UpdateEmployeeDto,
    actorId: string,
  ) {
    const existing = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            roles: { select: { roleId: true } },
          },
        },
        skillCategories: { select: { skillCategoryId: true } },
      },
    });
    if (!existing) {
      throw new NotFoundException('Employee not found');
    }

    for (const [field, label] of Object.entries(REQUIRED_ON_UPDATE)) {
      if (dto[field as keyof UpdateEmployeeDto] === null) {
        throw new BadRequestException(`${label} est obligatoire`);
      }
    }

    const email = dto.email ? dto.email.trim().toLowerCase() : undefined;
    const cin = dto.cin ? dto.cin.trim() : undefined;
    const phone = dto.phone ? dto.phone.trim() : undefined;
    const username = dto.username ? normalizeUsername(dto.username) : undefined;
    const birthDate = dto.birthDate ? this.parseDate(dto.birthDate) : undefined;
    const hiredAt = dto.hiredAt ? this.parseDate(dto.hiredAt) : undefined;
    const user = existing.user;

    if (!user && username && !dto.roleId) {
      throw new BadRequestException(
        'Choisissez un rôle pour créer le compte de connexion de cette fiche',
      );
    }
    await this.assertUniqueIdentity(
      {
        email: email !== existing.email ? email : undefined,
        cin: cin !== existing.cin ? cin : undefined,
        phone: phone !== existing.phone ? phone : undefined,
        username: username !== user?.username ? username : undefined,
      },
      { employeeId, userId: user?.id },
    );
    if (dto.roleId) {
      await this.requireRole(
        dto.roleId,
        user?.roles.map(({ roleId }) => roleId) ?? [],
      );
    }
    for (const field of REFERENCE_FIELDS) {
      const id = dto[field];
      if (id && id !== existing[field]) {
        await this.requireReference(field, id);
      }
    }

    const state: EmployeeState = {
      birthDate: birthDate ?? existing.birthDate,
      hiredAt: hiredAt ?? existing.hiredAt,
      companyId:
        dto.companyId !== undefined ? dto.companyId : existing.companyId,
      branchId: dto.branchId !== undefined ? dto.branchId : existing.branchId,
      departmentId:
        dto.departmentId !== undefined
          ? dto.departmentId
          : existing.departmentId,
      teamId: dto.teamId !== undefined ? dto.teamId : existing.teamId,
      skillDomainId:
        dto.skillDomainId !== undefined
          ? dto.skillDomainId
          : existing.skillDomainId,
      skillCategoryIds:
        dto.skillCategoryIds ??
        existing.skillCategories.map(
          (assignment) => assignment.skillCategoryId,
        ),
    };
    // L'âge n'est contrôlé que si la date de naissance change (une fiche ancienne reste modifiable).
    await this.validateState(state, { checkAge: birthDate !== undefined });
    const previousLeadership = await currentLeadership(this.prisma, employeeId);
    const leadership = await resolveLeadership(
      this.prisma,
      state,
      dto,
      previousLeadership,
    );
    const leadershipChanged = !sameLeadership(previousLeadership, leadership);
    if (leadershipChanged) {
      await assertHoldersHaveOriginRole(
        this.prisma,
        (await holdersOf(this.prisma, leadership)).filter(
          (id) => id !== employeeId,
        ),
      );
      // Il quitte tout poste de responsable : il lui faut un rôle d'origine.
      const leavesAll =
        sameLeadership(leadership, NO_LEADERSHIP) &&
        !sameLeadership(previousLeadership, NO_LEADERSHIP);
      if (leavesAll && user && !dto.roleId) {
        await assertHoldersHaveOriginRole(this.prisma, [employeeId]);
      }
    }
    const skillCategoriesChanged = dto.skillCategoryIds !== undefined;
    const qualificationsChanged =
      dto.qualificationIds !== undefined || dto.qualificationId !== undefined;
    const qualificationIds = this.normalizeQualifications(dto);
    if (dto.qualificationIds !== undefined) {
      await this.requireQualifications(qualificationIds);
    }

    // Compte de connexion existant : e-mail, nom d'utilisateur, rôle et statut restent synchronisés.
    if (user) {
      const roleChanged =
        dto.roleId !== undefined &&
        !(user.roles.length === 1 && user.roles[0].roleId === dto.roleId);
      const accountChanges = {
        ...(email && email !== user.email ? { email } : {}),
        ...(username && username !== user.username ? { username } : {}),
        ...(roleChanged && dto.roleId ? { roleIds: [dto.roleId] } : {}),
        ...(dto.status !== undefined && dto.status !== existing.status
          ? { status: dto.status }
          : {}),
      };
      if (Object.keys(accountChanges).length > 0) {
        await this.usersService.update(user.id, accountChanges, actorId);
      }
    }

    // Fiche sans compte (créée avant cette version) : le compte est créé dès qu'un rôle est choisi.
    let account: { username: string; temporaryPassword: string } | undefined;
    const newAccount = !user && dto.roleId ? dto.roleId : null;
    let newAccountData: Prisma.UserCreateInput | null = null;
    if (newAccount) {
      const accountEmail = email ?? existing.email;
      if (!accountEmail) {
        throw new BadRequestException(
          'Renseignez l’e-mail de l’employé pour créer son compte de connexion',
        );
      }
      const accountUsername =
        username ??
        (
          await this.suggestUsername(
            dto.firstName ?? existing.firstName,
            dto.lastName ?? existing.lastName,
          )
        ).username;
      await this.assertUniqueIdentity(
        { email: accountEmail, username: accountUsername },
        { employeeId },
      );
      const temporaryPassword = DEFAULT_EMPLOYEE_PASSWORD;
      newAccountData = {
        email: accountEmail.toLowerCase(),
        username: accountUsername,
        passwordHash: await argon2.hash(temporaryPassword),
        mustChangePassword: true,
        roles: { create: [{ role: { connect: { id: newAccount } } }] },
      };
      account = { username: accountUsername, temporaryPassword };
    }

    const roleChange =
      user &&
      dto.roleId !== undefined &&
      !user.roles.some(({ roleId }) => roleId === dto.roleId)
        ? { from: user.roles.map(({ roleId }) => roleId), to: dto.roleId }
        : null;
    const statusChanged =
      dto.status !== undefined && dto.status !== existing.status;
    const profileChanged =
      [
        dto.employeeNumber,
        dto.firstName,
        dto.lastName,
        dto.birthDate,
        dto.cin,
        dto.email,
        dto.phone,
        dto.address,
        dto.hiredAt,
        dto.username,
        dto.roleId,
        dto.companyId,
        dto.branchId,
        dto.departmentId,
        dto.teamId,
        dto.skillCategoryIds,
        dto.qualificationIds,
        ...EXTRA_FIELD_KEYS.map((key) => dto[key]),
        dto.monthlyGrossSalary,
        ...REFERENCE_FIELDS.map((field) => dto[field]),
      ].some((value) => value !== undefined) ||
      Boolean(newAccountData) ||
      leadershipChanged;

    try {
      const employee = await this.prisma.$transaction(async (transaction) => {
        const createdUser = newAccountData
          ? await transaction.user.create({
              data: newAccountData,
              select: { id: true },
            })
          : null;

        await transaction.employee.update({
          where: { id: employeeId },
          data: {
            ...(dto.employeeNumber !== undefined
              ? { employeeNumber: dto.employeeNumber.trim() }
              : {}),
            ...(dto.firstName !== undefined
              ? { firstName: this.requiredText(dto.firstName, 'firstName') }
              : {}),
            ...(dto.lastName !== undefined
              ? { lastName: this.requiredText(dto.lastName, 'lastName') }
              : {}),
            ...(birthDate ? { birthDate } : {}),
            ...(cin ? { cin } : {}),
            ...(email ? { email } : {}),
            ...(phone ? { phone } : {}),
            ...(dto.address
              ? { address: this.requiredText(dto.address, 'address') }
              : {}),
            ...(hiredAt ? { hiredAt } : {}),
            ...(dto.companyId !== undefined
              ? { companyId: dto.companyId }
              : {}),
            ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
            ...(dto.departmentId !== undefined
              ? { departmentId: dto.departmentId }
              : {}),
            ...(dto.teamId !== undefined ? { teamId: dto.teamId } : {}),
            ...Object.fromEntries(
              REFERENCE_FIELDS.filter((field) => dto[field] !== undefined).map(
                (field) => [field, dto[field]],
              ),
            ),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
            ...(createdUser ? { userId: createdUser.id } : {}),
            ...this.extraFields(dto, true),
          },
        });

        const replaced = leadershipChanged
          ? (await holdersOf(transaction, leadership)).filter(
              (id) => id !== employeeId,
            )
          : [];
        if (leadershipChanged) {
          await applyLeadership(transaction, employeeId, leadership);
        }
        // Nomination, changement de mode, départ ou remplacement : sauvegarde ou rétablissement.
        await syncLeadershipPermissions(
          transaction,
          [employeeId, ...replaced],
          {
            actorId,
            modes: { [employeeId]: dto.leadershipPermissionMode },
            refreshBackup: roleChange ? [employeeId] : [],
          },
        );

        if (dto.monthlyGrossSalary != null) {
          await this.saveSalary(
            transaction,
            employeeId,
            dto.monthlyGrossSalary,
            actorId,
          );
        }

        if (qualificationsChanged) {
          await transaction.employeeQualification.deleteMany({
            where: { employeeId },
          });
          if (qualificationIds.length > 0) {
            await transaction.employeeQualification.createMany({
              data: qualificationIds.map((qualificationId) => ({
                employeeId,
                qualificationId,
              })),
            });
          }
        }

        if (skillCategoriesChanged) {
          await transaction.employeeSkillCategory.deleteMany({
            where: { employeeId },
          });
          if (state.skillCategoryIds.length > 0) {
            await transaction.employeeSkillCategory.createMany({
              data: state.skillCategoryIds.map((skillCategoryId) => ({
                employeeId,
                skillCategoryId,
              })),
            });
          }
        }

        if (profileChanged) {
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.PROFILE_UPDATED,
              description: createdUser
                ? `Mise à jour du profil et création du compte ${account?.username}`
                : 'Mise à jour du profil employé',
            },
          });
        }
        if (roleChange) {
          const roles = await transaction.role.findMany({
            where: { id: { in: [...roleChange.from, roleChange.to] } },
            select: { id: true, name: true },
          });
          const nameOf = (ids: string[]) =>
            roles
              .filter((role) => ids.includes(role.id))
              .map((role) => role.name)
              .join(', ') || 'Aucun poste';
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.POSITION_CHANGED,
              description: `Changement de poste : ${nameOf(roleChange.from)} → ${nameOf([roleChange.to])}`,
            },
          });
        }
        if (statusChanged) {
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.STATUS_CHANGED,
              description:
                dto.status === EmployeeStatus.ACTIVE
                  ? 'Réactivation de la fiche employé'
                  : 'Désactivation de la fiche employé',
            },
          });
        }
        return withInterims(
          await transaction.employee.findUniqueOrThrow({
            where: { id: employeeId },
            include: employeeDetailsInclude,
          }),
        );
      });
      return account ? { ...employee, account } : employee;
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  /** Remet le mot de passe initial (changement obligatoire à la prochaine connexion). */
  async resetPassword(employeeId: string, actorId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, userId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (!employee.userId) {
      throw new BadRequestException(
        'Cette fiche n’a pas de compte de connexion',
      );
    }
    const userId = employee.userId;
    const passwordHash = await argon2.hash(DEFAULT_EMPLOYEE_PASSWORD);
    await this.prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: userId },
        data: { passwordHash, mustChangePassword: true },
      });
      await transaction.refreshToken.updateMany({
        where: {
          userId,
          OR: [{ revokedAt: null }, { revokedAt: { isSet: false } }],
        },
        data: { revokedAt: new Date() },
      });
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId,
          type: EmployeeHistoryType.PROFILE_UPDATED,
          description: 'Réinitialisation du mot de passe',
        },
      });
    });
    return { id: employeeId, temporaryPassword: DEFAULT_EMPLOYEE_PASSWORD };
  }

  async deleteEmployee(employeeId: string, actorId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, userId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    const [
      contracts,
      documents,
      requests,
      balances,
      salarySettings,
      payrollEntries,
    ] = await Promise.all([
      this.prisma.employmentContract.count({ where: { employeeId } }),
      this.prisma.employeeDocument.count({ where: { employeeId } }),
      this.prisma.leaveRequest.count({ where: { employeeId } }),
      this.prisma.leaveBalance.count({ where: { employeeId } }),
      this.prisma.salarySetting.count({ where: { employeeId } }),
      this.prisma.payrollEntry.count({ where: { employeeId } }),
    ]);
    // Un simple réglage de salaire ne bloque pas : seuls les bulletins (payrollEntries) comptent.
    void salarySettings;
    if (contracts + documents + requests + balances + payrollEntries > 0) {
      throw new ConflictException(
        'This employee has linked records, including payroll history; deactivate the profile instead of deleting it',
      );
    }
    // Le compte créé avec la fiche ne doit plus permettre de se connecter.
    if (employee.userId) {
      await this.usersService.deactivate(employee.userId, actorId);
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.employeeHistory.deleteMany({ where: { employeeId } });
      await transaction.jobSheetAssignment.deleteMany({
        where: { employeeId },
      });
      await transaction.employeeSkillCategory.deleteMany({
        where: { employeeId },
      });
      await transaction.employeeQualification.deleteMany({
        where: { employeeId },
      });
      // Salaire saisi sur la fiche, sans bulletin de paie (sinon la suppression est refusée).
      await transaction.salarySetting.deleteMany({ where: { employeeId } });
      await applyLeadership(transaction, employeeId, NO_LEADERSHIP);
      // Ses binômes d'intérim disparaissent aussi du profil de ses collègues.
      await transaction.interimLink.deleteMany({
        where: interimLinksOf(employeeId),
      });
      await transaction.employee.delete({ where: { id: employeeId } });
    });
    return { id: employeeId, deleted: true };
  }

  /**
   * Binômes d'intérim d'un employé : la liste complète des collègues qui le remplacent pendant
   * ses congés. Chaque binôme est réciproque (il le remplace aussi) et commun aux deux profils :
   * l'ajouter ou le retirer ici le fait aussi pour le collègue. [] : aucun binôme.
   */
  async setInterims(
    employeeId: string,
    interimEmployeeIds: string[],
    actor: Pick<AuthenticatedUser, 'id' | 'access' | 'permissions'>,
  ) {
    const actorId = actor.id;
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, firstName: true, lastName: true, companyId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    const wanted = [...new Set(interimEmployeeIds)];
    if (wanted.includes(employeeId)) {
      throw new BadRequestException(
        'Un employé ne peut pas être son propre intérimaire.',
      );
    }
    const links = await this.prisma.interimLink.findMany({
      where: interimLinksOf(employeeId),
      select: { id: true, employeeAId: true, employeeBId: true },
    });
    const current = partnerIdsOf(employeeId, links);
    const added = wanted.filter((id) => !current.includes(id));
    const removed = current.filter((id) => !wanted.includes(id));

    // Seuls les nouveaux binômes sont contrôlés : on peut toujours retirer un ancien.
    const partners = await this.prisma.employee.findMany({
      where: { id: { in: [...added, ...removed] } },
      select: { ...interimPartnerSelect, companyId: true },
    });
    const partnerOf = new Map(partners.map((item) => [item.id, item]));
    for (const id of added) {
      const partner = partnerOf.get(id);
      if (!partner) {
        throw new NotFoundException('Intérimaire introuvable.');
      }
      // Un nouveau binôme est choisi parmi les employés visibles (sa liste).
      await this.assertReach(actor, 'employee.all.read', id);
      if (partner.status !== EmployeeStatus.ACTIVE) {
        throw new BadRequestException(
          `${partner.firstName} ${partner.lastName} n’est pas un employé actif.`,
        );
      }
      if (
        employee.companyId &&
        partner.companyId &&
        employee.companyId !== partner.companyId
      ) {
        throw new BadRequestException(
          `${partner.firstName} ${partner.lastName} n’est pas un collègue de la même entreprise.`,
        );
      }
    }

    const nameOf = (person: { firstName: string; lastName: string }) =>
      `${person.firstName} ${person.lastName}`;
    await this.prisma.$transaction(async (transaction) => {
      const history = (subjectId: string, description: string) =>
        transaction.employeeHistory.create({
          data: {
            employeeId: subjectId,
            actorId,
            type: EmployeeHistoryType.PROFILE_UPDATED,
            description,
          },
        });
      for (const id of added) {
        const partner = partnerOf.get(id)!;
        await transaction.interimLink.create({
          data: { ...interimPair(employeeId, id), createdById: actorId },
        });
        // La relation est inscrite dans l'historique des deux employés.
        await history(
          employeeId,
          `Binôme d’intérim avec ${nameOf(partner)} (${partner.employeeNumber})`,
        );
        await history(id, `Binôme d’intérim avec ${nameOf(employee)}`);
      }
      for (const id of removed) {
        const link = links.find((item) =>
          [item.employeeAId, item.employeeBId].includes(id),
        )!;
        await transaction.interimLink.delete({ where: { id: link.id } });
        const partner = partnerOf.get(id);
        await history(
          employeeId,
          `Binôme d’intérim retiré${partner ? ` : ${nameOf(partner)}` : ''}`,
        );
        await history(id, `Binôme d’intérim retiré : ${nameOf(employee)}`);
      }
    });

    const updated = await this.prisma.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: { id: true, ...interimLinksInclude },
    });
    return withInterims(updated);
  }

  /**
   * Ancien format (un seul intérimaire par fiche, et par demande de congé) : converti une fois
   * en binômes réciproques et en liste d'intérimaires prévenus, puis vidé.
   */
  async onModuleInit(): Promise<void> {
    try {
      const legacy = await this.prisma.employee.findMany({
        where: { interimEmployeeId: { not: null } },
        select: { id: true, interimEmployeeId: true },
      });
      for (const { id, interimEmployeeId } of legacy) {
        if (interimEmployeeId && interimEmployeeId !== id) {
          const pair = interimPair(id, interimEmployeeId);
          await this.prisma.interimLink.upsert({
            where: { employeeAId_employeeBId: pair },
            update: {},
            create: pair,
          });
        }
        await this.prisma.employee.update({
          where: { id },
          data: { interimEmployeeId: null },
        });
      }
      const requests = await this.prisma.leaveRequest.findMany({
        where: { interimEmployeeId: { not: null } },
        select: { id: true, interimEmployeeId: true, interimEmployeeIds: true },
      });
      for (const request of requests) {
        await this.prisma.leaveRequest.update({
          where: { id: request.id },
          data: {
            interimEmployeeIds: [
              ...new Set([
                ...(request.interimEmployeeIds ?? []),
                request.interimEmployeeId!,
              ]),
            ],
            interimEmployeeId: null,
          },
        });
      }
      if (legacy.length + requests.length > 0) {
        this.logger.log(
          `Intérim : ${legacy.length} fiche(s) et ${requests.length} demande(s) converties en binômes.`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Intérim (ancien format) non converti : ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // ─── Contrôles ─────────────────────────────────────────────────────────────

  /** E-mail, CIN, téléphone et nom d'utilisateur doivent être uniques (même règle que kusa-erp). */
  /**
   * Vérification anticipée (bouton « Suivant » de l'assistant) : renvoie, champ par champ,
   * les valeurs déjà utilisées par une autre fiche ou un autre compte.
   */
  async identityAvailability(query: {
    email?: string;
    cin?: string;
    phone?: string;
    username?: string;
    employeeId?: string;
  }) {
    const userId = query.employeeId
      ? (
          await this.prisma.employee.findUnique({
            where: { id: query.employeeId },
            select: { userId: true },
          })
        )?.userId
      : null;
    const conflicts = await this.findIdentityConflicts(
      {
        email: query.email?.trim().toLowerCase() || undefined,
        cin: query.cin?.trim() || undefined,
        phone: query.phone?.trim() || undefined,
        username: query.username
          ? normalizeUsername(query.username)
          : undefined,
      },
      { employeeId: query.employeeId, userId: userId ?? undefined },
    );
    return { conflicts };
  }

  private async assertUniqueIdentity(
    values: IdentityValues,
    exclude: { employeeId?: string; userId?: string } = {},
  ) {
    const conflicts = await this.findIdentityConflicts(values, exclude);
    const first = IDENTITY_FIELDS.map((field) => conflicts[field]).find(
      Boolean,
    );
    if (first) {
      throw new ConflictException(first);
    }
  }

  /** Message par champ déjà utilisé (e-mail, CIN, téléphone, nom d'utilisateur). */
  private async findIdentityConflicts(
    values: IdentityValues,
    exclude: { employeeId?: string; userId?: string } = {},
  ): Promise<Partial<Record<IdentityField, string>>> {
    const conflicts: Partial<Record<IdentityField, string>> = {};
    const otherEmployee = exclude.employeeId
      ? { NOT: { id: exclude.employeeId } }
      : {};
    const otherUser = exclude.userId ? { NOT: { id: exclude.userId } } : {};

    if (values.email) {
      const [user, employee] = await Promise.all([
        this.prisma.user.findFirst({
          where: { email: values.email, ...otherUser },
          select: { id: true },
        }),
        this.prisma.employee.findFirst({
          where: {
            email: { equals: values.email, mode: 'insensitive' },
            ...otherEmployee,
          },
          select: { id: true },
        }),
      ]);
      if (user || employee) {
        conflicts.email = 'Cet e-mail est déjà utilisé';
      }
    }
    if (values.cin) {
      const employee = await this.prisma.employee.findFirst({
        where: { cin: values.cin, ...otherEmployee },
        select: { id: true },
      });
      if (employee) {
        conflicts.cin = 'Ce CIN est déjà utilisé';
      }
    }
    if (values.phone) {
      const employee = await this.prisma.employee.findFirst({
        where: { phone: values.phone, ...otherEmployee },
        select: { id: true },
      });
      if (employee) {
        conflicts.phone = 'Ce numéro de téléphone est déjà utilisé';
      }
    }
    if (
      values.username &&
      (await this.usernameTaken(values.username, exclude.userId))
    ) {
      conflicts.username = 'Ce nom d’utilisateur est déjà utilisé';
    }
    return conflicts;
  }

  private async usernameTaken(username: string, exceptUserId?: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        username,
        ...(exceptUserId ? { NOT: { id: exceptUserId } } : {}),
      },
      select: { id: true },
    });
    return Boolean(user);
  }

  /**
   * Plusieurs spécialités : la première devient la qualification principale (qualificationId).
   * Sans liste, l'ancienne qualification seule est reprise.
   */
  private normalizeQualifications(dto: {
    qualificationId?: string | null;
    qualificationIds?: string[];
  }): string[] {
    if (dto.qualificationIds !== undefined) {
      dto.qualificationId = dto.qualificationIds[0] ?? null;
      return dto.qualificationIds;
    }
    return dto.qualificationId ? [dto.qualificationId] : [];
  }

  private async requireQualifications(ids: string[]) {
    if (ids.length === 0) return;
    const found = await this.prisma.qualification.count({
      where: { id: { in: ids } },
    });
    if (found !== ids.length) {
      throw new NotFoundException(
        'Une ou plusieurs spécialités du poste sont introuvables',
      );
    }
  }

  /** Le poste existe ; le Super administrateur n'est pas un poste d'employé (sauf s'il l'avait déjà). */
  private async requireRole(roleId: string, currentRoleIds: string[] = []) {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: { id: true, code: true },
    });
    if (!role) {
      throw new NotFoundException('Rôle introuvable');
    }
    if (role.code === ADMIN_ROLE_CODE && !currentRoleIds.includes(role.id)) {
      throw new BadRequestException(
        'Le Super administrateur n’est pas un poste : choisissez un autre poste.',
      );
    }
    if (isLeadershipRole(role.code)) {
      throw new BadRequestException(
        'Ce rôle de responsabilité s’attribue dans « Responsabilités » (directeur, chef de département, chef d’équipe), pas comme poste.',
      );
    }
  }

  private async requireReference(field: ReferenceField, id: string) {
    const select = { id: true, isActive: true } as const;
    const where = { id };
    const found = await {
      degreeLevelId: () =>
        this.prisma.degreeLevel.findUnique({ where, select }),
      degreeNameId: () => this.prisma.degreeName.findUnique({ where, select }),
      institutionId: () =>
        this.prisma.institution.findUnique({ where, select }),
      skillDomainId: () =>
        this.prisma.skillDomain.findUnique({ where, select }),
      experienceId: () => this.prisma.experience.findUnique({ where, select }),
      contractTypeId: () =>
        this.prisma.contractType.findUnique({ where, select }),
      qualificationId: () =>
        this.prisma.qualification.findUnique({ where, select }),
    }[field]();
    if (!found) {
      throw new NotFoundException(
        `${REFERENCE_LABELS[field]} choisi(e) n’existe pas`,
      );
    }
    if (!found.isActive) {
      throw new BadRequestException(
        `${REFERENCE_LABELS[field]} choisi(e) n’est plus disponible`,
      );
    }
  }

  /**
   * Cohérence de la fiche :
   * - âge entre 18 et 70 ans, embauche après la naissance ;
   * - départements de la branche choisie, département principal parmi eux ;
   * - poste dans l'un des départements choisis ;
   * - spécialités du domaine choisi.
   */
  private async validateState(
    state: EmployeeState,
    options: { checkAge?: boolean } = {},
  ) {
    const { checkAge = true } = options;
    if (checkAge && state.birthDate) {
      const age = this.ageOn(state.birthDate, new Date());
      if (age < MIN_AGE || age > MAX_AGE) {
        throw new BadRequestException(
          `L’employé doit avoir entre ${MIN_AGE} et ${MAX_AGE} ans`,
        );
      }
    }
    if (state.birthDate && state.hiredAt && state.hiredAt <= state.birthDate) {
      throw new BadRequestException(
        'La date d’embauche doit être postérieure à la date de naissance',
      );
    }

    await this.validateAssignment(state);

    if (state.skillCategoryIds.length > 0) {
      if (!state.skillDomainId) {
        throw new BadRequestException(
          'Choisissez le domaine avant les spécialités',
        );
      }
      const categories = await this.prisma.skillCategory.findMany({
        where: { id: { in: state.skillCategoryIds } },
        select: { id: true, skillDomainId: true, isActive: true },
      });
      if (categories.length !== state.skillCategoryIds.length) {
        throw new NotFoundException(
          'Une ou plusieurs spécialités sont introuvables',
        );
      }
      if (
        categories.some(
          (category) => category.skillDomainId !== state.skillDomainId,
        )
      ) {
        throw new BadRequestException(
          'Les spécialités doivent appartenir au domaine sélectionné',
        );
      }
    }
  }

  /**
   * Cohérence de l'affectation : la branche appartient à l'entreprise, le département à
   * l'entreprise (et à la branche choisie, ou sans branche), l'équipe au département.
   */
  private async validateAssignment(state: EmployeeState) {
    if (!state.companyId) {
      if (state.branchId || state.departmentId || state.teamId) {
        throw new BadRequestException('Choisissez d’abord l’entreprise');
      }
      return;
    }
    const company = await this.prisma.company.findUnique({
      where: { id: state.companyId },
      select: { id: true },
    });
    if (!company) {
      throw new NotFoundException('Entreprise introuvable');
    }
    if (state.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: state.branchId },
        select: { companyId: true },
      });
      if (!branch) {
        throw new NotFoundException('Branche introuvable');
      }
      if (branch.companyId !== state.companyId) {
        throw new BadRequestException(
          'La branche doit appartenir à l’entreprise sélectionnée',
        );
      }
    }
    if (state.departmentId) {
      const department = await this.prisma.department.findUnique({
        where: { id: state.departmentId },
        select: { companyId: true, branchId: true },
      });
      if (!department) {
        throw new NotFoundException('Département introuvable');
      }
      if (department.companyId !== state.companyId) {
        throw new BadRequestException(
          'Le département doit appartenir à l’entreprise sélectionnée',
        );
      }
      if ((department.branchId ?? null) !== state.branchId) {
        throw new BadRequestException(
          state.branchId
            ? 'Le département doit appartenir à la branche sélectionnée'
            : 'Choisissez la branche de ce département',
        );
      }
    }
    if (state.teamId) {
      if (!state.departmentId) {
        throw new BadRequestException('Choisissez le département de l’équipe');
      }
      const team = await this.prisma.team.findUnique({
        where: { id: state.teamId },
        select: { departmentId: true },
      });
      if (!team) {
        throw new NotFoundException('Équipe introuvable');
      }
      if (team.departmentId !== state.departmentId) {
        throw new BadRequestException(
          'L’équipe doit appartenir au département sélectionné',
        );
      }
    }
  }

  private ageOn(birthDate: Date, day: Date): number {
    let age = day.getUTCFullYear() - birthDate.getUTCFullYear();
    const beforeBirthday =
      day.getUTCMonth() < birthDate.getUTCMonth() ||
      (day.getUTCMonth() === birthDate.getUTCMonth() &&
        day.getUTCDate() < birthDate.getUTCDate());
    if (beforeBirthday) {
      age -= 1;
    }
    return age;
  }

  /** Matricule suivant au format EMP-0001. */
  private async nextEmployeeNumber(): Promise<string> {
    const numbers = await this.prisma.employee.findMany({
      where: { employeeNumber: { startsWith: 'EMP-' } },
      select: { employeeNumber: true },
    });
    let next =
      numbers.reduce((max, { employeeNumber }) => {
        const match = /^EMP-(\d+)$/.exec(employeeNumber);
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0) + 1;
    // Sécurité : on avance tant que le matricule est déjà pris.
    for (;;) {
      const candidate = `EMP-${String(next).padStart(4, '0')}`;
      const taken = await this.prisma.employee.findUnique({
        where: { employeeNumber: candidate },
        select: { id: true },
      });
      if (!taken) {
        return candidate;
      }
      next += 1;
    }
  }

  async listContracts(employeeId: string, userId: string, canManage: boolean) {
    await this.requireAccess(employeeId, userId, canManage);
    return this.prisma.employmentContract.findMany({
      where: { employeeId },
      orderBy: { startDate: 'desc' },
    });
  }

  async createContract(
    employeeId: string,
    dto: CreateEmploymentContractDto,
    actorId: string,
  ) {
    await this.requireEmployee(employeeId);
    const dates = this.contractDates(dto);
    const { prefix, width } = CODE_PREFIXES.contract;
    try {
      return await createWithSequentialCode({
        nextCode: async () =>
          nextSequentialCode(
            prefix,
            (
              await this.prisma.employmentContract.findMany({
                where: { reference: { startsWith: `${prefix}-` } },
                select: { reference: true },
              })
            ).map((item) => item.reference),
            width,
          ),
        create: (reference) =>
          this.insertContract(employeeId, dto, actorId, dates, reference),
      });
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  private insertContract(
    employeeId: string,
    dto: CreateEmploymentContractDto,
    actorId: string,
    dates: ReturnType<EmployeesService['contractDates']>,
    reference: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const contract = await transaction.employmentContract.create({
        data: {
          employeeId,
          reference,
          contractType: dto.contractType,
          ...dates,
          ...(dto.weeklyHours !== undefined
            ? { weeklyHours: dto.weeklyHours }
            : {}),
          ...(dto.status !== undefined ? { status: dto.status } : {}),
          notes: this.optionalText(dto.notes),
        },
      });
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId,
          type: EmployeeHistoryType.CONTRACT_CREATED,
          description: `Création du contrat ${contract.reference}`,
        },
      });
      return contract;
    });
  }

  async updateContract(
    employeeId: string,
    contractId: string,
    dto: UpdateEmploymentContractDto,
    actorId: string,
  ) {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const existing = await transaction.employmentContract.findFirst({
          where: { id: contractId, employeeId },
        });
        if (!existing) {
          throw new NotFoundException('Employment contract not found');
        }
        const values = {
          startDate: dto.startDate
            ? this.parseDate(dto.startDate)
            : existing.startDate,
          endDate:
            dto.endDate !== undefined
              ? this.optionalDate(dto.endDate)
              : existing.endDate,
          trialPeriodEnd:
            dto.trialPeriodEnd !== undefined
              ? this.optionalDate(dto.trialPeriodEnd)
              : existing.trialPeriodEnd,
        };
        this.validateContractDates(
          values.startDate,
          values.endDate,
          values.trialPeriodEnd,
        );
        const contract = await transaction.employmentContract.update({
          where: { id: contractId },
          data: {
            ...(dto.contractType !== undefined
              ? { contractType: dto.contractType }
              : {}),
            ...(dto.startDate !== undefined
              ? { startDate: values.startDate }
              : {}),
            ...(dto.endDate !== undefined ? { endDate: values.endDate } : {}),
            ...(dto.trialPeriodEnd !== undefined
              ? { trialPeriodEnd: values.trialPeriodEnd }
              : {}),
            ...(dto.weeklyHours !== undefined
              ? { weeklyHours: dto.weeklyHours }
              : {}),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
            ...(dto.notes !== undefined
              ? { notes: this.optionalText(dto.notes) }
              : {}),
          },
        });
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId,
            type: EmployeeHistoryType.CONTRACT_UPDATED,
            description: `Mise à jour du contrat ${contract.reference}`,
          },
        });
        return contract;
      });
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
  }

  async deleteContract(
    employeeId: string,
    contractId: string,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (transaction) => {
      const contract = await transaction.employmentContract.findFirst({
        where: { id: contractId, employeeId },
      });
      if (!contract) {
        throw new NotFoundException('Employment contract not found');
      }
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId,
          type: EmployeeHistoryType.CONTRACT_DELETED,
          description: `Suppression du contrat ${contract.reference}`,
        },
      });
      await transaction.employmentContract.delete({
        where: { id: contractId },
      });
      return { id: contractId, deleted: true };
    });
  }

  async listHistory(employeeId: string, userId: string, canManage: boolean) {
    await this.requireAccess(employeeId, userId, canManage);
    return this.prisma.employeeHistory.findMany({
      where: { employeeId },
      include: { actor: { select: { id: true, email: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listDocuments(employeeId: string, userId: string, canManage: boolean) {
    await this.requireAccess(employeeId, userId, canManage);
    return this.prisma.employeeDocument.findMany({
      where: { employeeId },
      select: {
        id: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        createdAt: true,
        uploadedBy: { select: { id: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async uploadDocument(
    employeeId: string,
    actorId: string,
    file: EmployeeUpload,
  ) {
    await this.requireEmployee(employeeId);
    const documentFormat = supportedDocuments.get(file.mimetype);
    if (
      !documentFormat ||
      !documentFormat.allowedExtensions.includes(
        extname(file.originalname).toLowerCase(),
      ) ||
      file.size > MAX_DOCUMENT_SIZE ||
      !this.validFileSignature(file)
    ) {
      throw new BadRequestException(
        'Only valid PDF, JPEG, PNG and DOCX documents are accepted',
      );
    }
    const storageKey = `${randomUUID()}${documentFormat.storageExtension}`;
    await mkdir(this.documentsDirectory, { recursive: true });
    const filePath = join(this.documentsDirectory, storageKey);
    await writeFile(filePath, file.buffer, { flag: 'wx', mode: 0o600 });

    try {
      return await this.prisma.$transaction(async (transaction) => {
        const document = await transaction.employeeDocument.create({
          data: {
            employeeId,
            uploadedById: actorId,
            originalName: this.safeOriginalName(file.originalname),
            storageKey,
            mimeType: file.mimetype,
            sizeBytes: file.size,
          },
          select: {
            id: true,
            originalName: true,
            mimeType: true,
            sizeBytes: true,
            createdAt: true,
          },
        });
        await transaction.employeeHistory.create({
          data: {
            employeeId,
            actorId,
            type: EmployeeHistoryType.DOCUMENT_UPLOADED,
            description: `Ajout du document ${document.originalName}`,
          },
        });
        return document;
      });
    } catch (error) {
      try {
        await unlink(filePath);
      } catch (cleanupError) {
        if (!hasErrorCode(cleanupError, 'ENOENT')) {
          throw new InternalServerErrorException(
            'The document upload failed and its temporary file could not be removed',
          );
        }
      }
      throw error;
    }
  }

  async documentFile(
    employeeId: string,
    documentId: string,
    userId: string,
    canManage: boolean,
  ) {
    await this.requireAccess(employeeId, userId, canManage);
    const document = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
    });
    if (!document) {
      throw new NotFoundException('Employee document not found');
    }
    if (!/^[\w-]+\.(pdf|jpg|png|docx)$/.test(document.storageKey)) {
      throw new InternalServerErrorException(
        'Invalid employee document storage key',
      );
    }
    const path = join(this.documentsDirectory, document.storageKey);
    try {
      await stat(path);
    } catch (error) {
      if (hasErrorCode(error, 'ENOENT')) {
        throw new NotFoundException('Employee document file not found');
      }
      throw error;
    }
    return {
      path,
      originalName: document.originalName,
      mimeType: document.mimeType,
    };
  }

  async deleteDocument(
    employeeId: string,
    documentId: string,
    actorId: string,
  ) {
    const document = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId },
    });
    if (!document) {
      throw new NotFoundException('Employee document not found');
    }
    const filePath = join(this.documentsDirectory, document.storageKey);
    try {
      await unlink(filePath);
    } catch (error) {
      if (!hasErrorCode(error, 'ENOENT')) {
        throw new InternalServerErrorException(
          'The employee document could not be removed from storage',
        );
      }
    }
    await this.prisma.$transaction(async (transaction) => {
      await transaction.employeeHistory.create({
        data: {
          employeeId,
          actorId,
          type: EmployeeHistoryType.DOCUMENT_DELETED,
          description: `Suppression du document ${document.originalName}`,
        },
      });
      await transaction.employeeDocument.delete({ where: { id: documentId } });
    });
    return { id: documentId, deleted: true };
  }

  private async requireAccess(
    employeeId: string,
    userId: string,
    canManage: boolean,
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, userId: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (!canManage && employee.userId !== userId) {
      throw new ForbiddenException(
        'You can only access your own employee records',
      );
    }
    return employee;
  }

  private async requireEmployee(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    return employee;
  }

  private contractDates(
    dto: CreateEmploymentContractDto,
  ): Pick<
    Prisma.EmploymentContractCreateInput,
    'startDate' | 'endDate' | 'trialPeriodEnd'
  > {
    const startDate = this.parseDate(dto.startDate);
    const endDate = this.optionalDate(dto.endDate);
    const trialPeriodEnd = this.optionalDate(dto.trialPeriodEnd);
    this.validateContractDates(startDate, endDate, trialPeriodEnd);
    return { startDate, endDate, trialPeriodEnd };
  }

  private validateContractDates(
    startDate: Date,
    endDate: Date | null,
    trialPeriodEnd: Date | null,
  ) {
    if (endDate && endDate < startDate) {
      throw new BadRequestException(
        'The contract end date must be on or after its start date',
      );
    }
    if (trialPeriodEnd && trialPeriodEnd < startDate) {
      throw new BadRequestException(
        'The trial period must end on or after the contract start date',
      );
    }
    if (endDate && trialPeriodEnd && trialPeriodEnd > endDate) {
      throw new BadRequestException(
        'The trial period cannot end after the contract',
      );
    }
  }

  /**
   * Étape « Soldes initiaux » : date d'initialisation (au plus tôt l'embauche) et solde de
   * départ de chaque type à solde de l'entreprise de l'employé (un seul par type).
   */
  private async resolveOpeningBalances(
    dto: Pick<
      CreateEmployeeDto,
      'balanceStartDate' | 'openingBalances' | 'companyId'
    >,
    hiredAt: Date,
  ): Promise<{
    balanceStartDate: Date | null;
    openingBalances: { leaveTypeId: string; days: number }[];
  }> {
    const openings = dto.openingBalances ?? [];
    if (!dto.balanceStartDate) {
      if (openings.length) {
        throw new BadRequestException(
          'Indiquez la date d’initialisation des soldes de congé.',
        );
      }
      return { balanceStartDate: null, openingBalances: [] };
    }
    const balanceStartDate = this.parseDate(dto.balanceStartDate);
    if (balanceStartDate < hiredAt) {
      throw new BadRequestException(
        'La date d’initialisation des soldes ne peut pas précéder la date d’embauche.',
      );
    }
    const typeIds = openings.map((opening) => opening.leaveTypeId);
    if (new Set(typeIds).size !== typeIds.length) {
      throw new BadRequestException('Un seul solde initial par type de congé.');
    }
    if (!typeIds.length) return { balanceStartDate, openingBalances: [] };
    const [types, settings] = await Promise.all([
      this.prisma.leaveType.findMany({
        where: { id: { in: typeIds } },
        select: {
          id: true,
          name: true,
          companyId: true,
          tracksBalance: true,
          isActive: true,
        },
      }),
      this.prisma.leaveTypeCompanySetting.findMany({
        where: { leaveTypeId: { in: typeIds }, companyId: dto.companyId },
        select: {
          leaveTypeId: true,
          companyId: true,
          name: true,
          isActive: true,
        },
      }),
    ]);
    const settingsByKey = new Map(
      settings.map((setting) => [
        settingKey(setting.leaveTypeId, setting.companyId),
        setting,
      ]),
    );
    for (const id of typeIds) {
      const stored = types.find((type) => type.id === id);
      if (!stored) {
        throw new BadRequestException('Type de congé introuvable.');
      }
      const type = effectiveType(
        stored,
        settingsByKey.get(settingKey(id, dto.companyId)),
      );
      if (
        !type.tracksBalance ||
        !type.isActive ||
        (type.companyId && type.companyId !== dto.companyId)
      ) {
        throw new BadRequestException(
          `Le type « ${type.name} » n’a pas de solde pour l’entreprise de l’employé.`,
        );
      }
    }
    return {
      balanceStartDate,
      openingBalances: openings.map((opening) => ({
        leaveTypeId: opening.leaveTypeId,
        days: roundDays(opening.days),
      })),
    };
  }

  private parseDate(value: string): Date {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException('Invalid date');
    }
    return date;
  }

  /**
   * Champs facultatifs (identité complémentaire, CNSS, RIB…) prêts pour Prisma.
   * onlyDefined : en modification, seuls les champs envoyés changent.
   */
  private extraFields(
    dto: EmployeeExtraFieldsDto,
    onlyDefined: boolean,
  ): Pick<Prisma.EmployeeUncheckedCreateInput, ExtraFieldKey> {
    const text = (value?: string | null) => this.optionalText(value);
    const upper = (value?: string | null) =>
      value?.trim() ? value.trim().toUpperCase() : null;
    const converters: Record<ExtraFieldKey, () => unknown> = {
      gender: () => dto.gender ?? null,
      birthPlace: () => text(dto.birthPlace),
      nationality: () => text(dto.nationality),
      maritalStatus: () => dto.maritalStatus ?? null,
      childrenCount: () => dto.childrenCount ?? null,
      cinIssuedAt: () => this.optionalDate(dto.cinIssuedAt),
      cinIssuedPlace: () => text(dto.cinIssuedPlace),
      passportNumber: () => upper(dto.passportNumber),
      passportExpiresAt: () => this.optionalDate(dto.passportExpiresAt),
      cnssNumber: () => upper(dto.cnssNumber),
      rib: () => text(dto.rib),
    };
    return Object.fromEntries(
      EXTRA_FIELD_KEYS.filter((key) => !onlyDefined || dto[key] !== undefined)
        .filter((key) => onlyDefined || dto[key] != null)
        .map((key) => [key, converters[key]()]),
    );
  }

  /** Nouveau salaire : un réglage de paie daté du jour (inchangé = rien n'est créé). */
  private async saveSalary(
    transaction: Prisma.TransactionClient,
    employeeId: string,
    amount: number,
    actorId: string,
  ) {
    const millimes = Math.round(amount * 1000);
    const current = await transaction.salarySetting.findFirst({
      where: { employeeId },
      orderBy: { effectiveFrom: 'desc' },
      select: { monthlyGrossSalaryMillimes: true },
    });
    if (current?.monthlyGrossSalaryMillimes === millimes) return;
    const today = new Date(
      `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
    );
    await transaction.salarySetting.upsert({
      where: { employeeId_effectiveFrom: { employeeId, effectiveFrom: today } },
      update: { monthlyGrossSalaryMillimes: millimes },
      create: {
        employeeId,
        effectiveFrom: today,
        monthlyGrossSalaryMillimes: millimes,
        createdById: actorId,
      },
    });
  }

  private optionalDate(value?: string | null): Date | null {
    return value ? this.parseDate(value) : null;
  }

  private optionalText(value?: string | null): string | null {
    return value?.trim() || null;
  }

  private requiredText(value: string, field: string): string {
    const text = value.trim();
    if (!text) {
      throw new BadRequestException(`${field} must not be empty`);
    }
    return text;
  }

  private safeOriginalName(value: string): string {
    const basename = value.replace(/[\\/]/g, '_').replace(/[\r\n"]/g, '');
    const trimmed = basename.trim().slice(0, 180);
    return trimmed || 'document';
  }

  private validFileSignature(file: EmployeeUpload): boolean {
    if (!file.buffer?.length || file.size !== file.buffer.length) {
      return false;
    }
    if (file.mimetype === 'application/pdf') {
      return file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    }
    if (file.mimetype === 'image/png') {
      return file.buffer
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
    if (file.mimetype === 'image/jpeg') {
      return (
        file.buffer[0] === 0xff &&
        file.buffer[1] === 0xd8 &&
        file.buffer[2] === 0xff
      );
    }
    return (
      file.mimetype ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' &&
      file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
    );
  }

  private throwForUniqueConflict(error: unknown): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException(
        'Un matricule, un compte (e-mail ou nom d’utilisateur) ou une référence de contrat est déjà utilisé',
      );
    }
  }
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}
