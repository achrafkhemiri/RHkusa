import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { EmployeeHistoryType, EmployeeStatus, Prisma } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import {
  firstAvailableUsername,
  normalizeUsername,
  USERNAME_PATTERN,
  usernameBase,
} from '../common/username';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import {
  CreateEmployeeDto,
  CreateEmploymentContractDto,
  CreateReferenceValueDto,
  ReferenceKind,
  UpdateEmployeeDto,
  UpdateEmploymentContractDto,
} from './dto/employee.dto';

const referenceSelect = { select: { id: true, label: true } } as const;

const employeeListInclude = {
  position: {
    select: {
      id: true,
      title: true,
      department: { select: { id: true, name: true } },
      team: { select: { id: true, name: true } },
      // Responsabilités du poste et droits qu'il ajoute au rôle de l'employé.
      responsibilities: true,
      permissions: {
        select: {
          permission: { select: { id: true, code: true, description: true } },
        },
      },
    },
  },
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
  branch: { select: { id: true, name: true } },
  departments: {
    select: {
      isPrimary: true,
      department: {
        select: { id: true, name: true, branchId: true },
      },
    },
    orderBy: { assignedAt: 'asc' },
  },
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
  positionId: 'Le poste',
};

const MIN_AGE = 18;
const MAX_AGE = 70;

/** État complet (après fusion avec l'existant) d'une fiche, pour les contrôles de cohérence. */
interface EmployeeState {
  birthDate: Date | null;
  hiredAt: Date | null;
  positionId: string | null;
  branchId: string | null;
  departmentIds: string[];
  primaryDepartmentId: string | null;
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

export interface EmployeeUpload {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

@Injectable()
export class EmployeesService {
  private readonly documentsDirectory = join(
    process.cwd(),
    'storage',
    'employee-documents',
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
  ) {}

  listEmployees() {
    return this.prisma.employee.findMany({
      include: employeeListInclude,
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    });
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

  async getProfile(employeeId: string, userId: string, canManage: boolean) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: employeeDetailsInclude,
    });
    if (!employee) {
      throw new NotFoundException('Employee not found');
    }
    if (!canManage && employee.userId !== userId) {
      throw new ForbiddenException(
        'You can only view your own employee profile',
      );
    }
    return employee;
  }

  // ─── Listes du formulaire ──────────────────────────────────────────────────

  /** Toutes les listes déroulantes du formulaire employé, en un seul appel. */
  async referenceData() {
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
      branches,
      departments,
      positions,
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
      this.prisma.qualification.findMany(active),
      this.prisma.role.findMany({
        select: { id: true, code: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.branch.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.department.findMany({
        select: { id: true, name: true, branchId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.position.findMany({
        select: {
          id: true,
          title: true,
          departmentId: true,
          department: { select: { id: true, name: true } },
        },
        orderBy: { title: 'asc' },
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
      roles,
      branches,
      departments,
      positions,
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
        return this.prisma.qualification.create({ data: { label }, select });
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
    const departmentIds = dto.departmentIds ?? [];
    const skillCategoryIds = dto.skillCategoryIds ?? [];

    const username = dto.username
      ? normalizeUsername(dto.username)
      : (await this.suggestUsername(firstName, lastName)).username;

    await this.assertUniqueIdentity({ email, cin, phone, username });
    await this.requireRole(dto.roleId);
    for (const field of REFERENCE_FIELDS) {
      const id = dto[field];
      if (id) {
        await this.requireReference(field, id);
      }
    }
    const state: EmployeeState = {
      birthDate,
      hiredAt,
      positionId: dto.positionId,
      branchId: dto.branchId ?? null,
      departmentIds,
      primaryDepartmentId: dto.primaryDepartmentId ?? null,
      skillDomainId: dto.skillDomainId ?? null,
      skillCategoryIds,
    };
    await this.validateState(state);
    const primaryDepartmentId = this.primaryDepartment(state);

    const employeeNumber =
      dto.employeeNumber?.trim() || (await this.nextEmployeeNumber());
    const temporaryPassword = this.temporaryPassword();
    const passwordHash = await argon2.hash(temporaryPassword);

    try {
      const employee = await this.prisma.$transaction(async (transaction) => {
        const user = await transaction.user.create({
          data: {
            email,
            username,
            passwordHash,
            roles: { create: [{ role: { connect: { id: dto.roleId } } }] },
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
            userId: user.id,
            positionId: dto.positionId,
            experienceId: dto.experienceId,
            contractTypeId: dto.contractTypeId,
            degreeLevelId: dto.degreeLevelId ?? null,
            degreeNameId: dto.degreeNameId ?? null,
            institutionId: dto.institutionId ?? null,
            skillDomainId: dto.skillDomainId ?? null,
            qualificationId: dto.qualificationId ?? null,
            branchId: dto.branchId ?? null,
            departments: {
              create: departmentIds.map((departmentId) => ({
                departmentId,
                isPrimary: departmentId === primaryDepartmentId,
              })),
            },
            skillCategories: {
              create: skillCategoryIds.map((skillCategoryId) => ({
                skillCategoryId,
              })),
            },
          },
          select: { id: true },
        });
        await transaction.employeeHistory.create({
          data: {
            employeeId: created.id,
            actorId,
            type: EmployeeHistoryType.PROFILE_CREATED,
            description: `Création de la fiche employé et du compte ${username}`,
          },
        });
        return transaction.employee.findUniqueOrThrow({
          where: { id: created.id },
          include: employeeDetailsInclude,
        });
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
        departments: { select: { departmentId: true, isPrimary: true } },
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
      await this.requireRole(dto.roleId);
    }
    for (const field of REFERENCE_FIELDS) {
      const id = dto[field];
      if (id && id !== existing[field]) {
        await this.requireReference(field, id);
      }
    }

    const existingPrimary =
      existing.departments.find((assignment) => assignment.isPrimary)
        ?.departmentId ?? null;
    const state: EmployeeState = {
      birthDate: birthDate ?? existing.birthDate,
      hiredAt: hiredAt ?? existing.hiredAt,
      positionId:
        dto.positionId !== undefined ? dto.positionId : existing.positionId,
      branchId: dto.branchId !== undefined ? dto.branchId : existing.branchId,
      departmentIds:
        dto.departmentIds ??
        existing.departments.map((assignment) => assignment.departmentId),
      primaryDepartmentId:
        dto.primaryDepartmentId !== undefined
          ? dto.primaryDepartmentId
          : existingPrimary,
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
    const primaryDepartmentId = this.primaryDepartment(state);
    const departmentsChanged =
      dto.departmentIds !== undefined || dto.primaryDepartmentId !== undefined;
    const skillCategoriesChanged = dto.skillCategoryIds !== undefined;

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
      const temporaryPassword = this.temporaryPassword();
      newAccountData = {
        email: accountEmail.toLowerCase(),
        username: accountUsername,
        passwordHash: await argon2.hash(temporaryPassword),
        roles: { create: [{ role: { connect: { id: newAccount } } }] },
      };
      account = { username: accountUsername, temporaryPassword };
    }

    const positionChanged =
      dto.positionId !== undefined && dto.positionId !== existing.positionId;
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
        dto.branchId,
        dto.departmentIds,
        dto.primaryDepartmentId,
        dto.skillCategoryIds,
        ...REFERENCE_FIELDS.map((field) => dto[field]),
      ].some((value) => value !== undefined) || Boolean(newAccountData);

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
            ...(dto.positionId ? { positionId: dto.positionId } : {}),
            ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
            ...Object.fromEntries(
              REFERENCE_FIELDS.filter((field) => dto[field] !== undefined).map(
                (field) => [field, dto[field]],
              ),
            ),
            ...(dto.status !== undefined ? { status: dto.status } : {}),
            ...(createdUser ? { userId: createdUser.id } : {}),
          },
        });

        if (departmentsChanged) {
          await transaction.employeeDepartment.deleteMany({
            where: { employeeId },
          });
          if (state.departmentIds.length > 0) {
            await transaction.employeeDepartment.createMany({
              data: state.departmentIds.map((departmentId) => ({
                employeeId,
                departmentId,
                isPrimary: departmentId === primaryDepartmentId,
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
        if (positionChanged) {
          const positionIds = [existing.positionId, dto.positionId].filter(
            (id): id is string => Boolean(id),
          );
          const changedPositions = await transaction.position.findMany({
            where: { id: { in: positionIds } },
            select: { id: true, title: true },
          });
          const previousTitle =
            changedPositions.find(
              (position) => position.id === existing.positionId,
            )?.title ?? 'Aucun poste';
          const nextTitle =
            changedPositions.find((position) => position.id === dto.positionId)
              ?.title ?? 'Aucun poste';
          await transaction.employeeHistory.create({
            data: {
              employeeId,
              actorId,
              type: EmployeeHistoryType.POSITION_CHANGED,
              description: `Changement de poste : ${previousTitle} → ${nextTitle}`,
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
        return transaction.employee.findUniqueOrThrow({
          where: { id: employeeId },
          include: employeeDetailsInclude,
        });
      });
      return account ? { ...employee, account } : employee;
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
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
    if (
      contracts +
        documents +
        requests +
        balances +
        salarySettings +
        payrollEntries >
      0
    ) {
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
      await transaction.employeeDepartment.deleteMany({
        where: { employeeId },
      });
      await transaction.employeeSkillCategory.deleteMany({
        where: { employeeId },
      });
      await transaction.employee.delete({ where: { id: employeeId } });
    });
    return { id: employeeId, deleted: true };
  }

  // ─── Contrôles ─────────────────────────────────────────────────────────────

  /** E-mail, CIN, téléphone et nom d'utilisateur doivent être uniques (même règle que kusa-erp). */
  private async assertUniqueIdentity(
    values: { email?: string; cin?: string; phone?: string; username?: string },
    exclude: { employeeId?: string; userId?: string } = {},
  ) {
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
        throw new ConflictException('Cet e-mail est déjà utilisé');
      }
    }
    if (values.cin) {
      const employee = await this.prisma.employee.findFirst({
        where: { cin: values.cin, ...otherEmployee },
        select: { id: true },
      });
      if (employee) {
        throw new ConflictException('Ce CIN est déjà utilisé');
      }
    }
    if (values.phone) {
      const employee = await this.prisma.employee.findFirst({
        where: { phone: values.phone, ...otherEmployee },
        select: { id: true },
      });
      if (employee) {
        throw new ConflictException('Ce numéro de téléphone est déjà utilisé');
      }
    }
    if (
      values.username &&
      (await this.usernameTaken(values.username, exclude.userId))
    ) {
      throw new ConflictException('Ce nom d’utilisateur est déjà utilisé');
    }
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

  private async requireRole(roleId: string) {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: { id: true },
    });
    if (!role) {
      throw new NotFoundException('Rôle introuvable');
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

    if (state.branchId) {
      const branch = await this.prisma.branch.findUnique({
        where: { id: state.branchId },
        select: { id: true },
      });
      if (!branch) {
        throw new NotFoundException('Branche introuvable');
      }
    }
    if (state.departmentIds.length > 0) {
      const departments = await this.prisma.department.findMany({
        where: { id: { in: state.departmentIds } },
        select: { id: true, branchId: true },
      });
      if (departments.length !== state.departmentIds.length) {
        throw new NotFoundException(
          'Un ou plusieurs départements sont introuvables',
        );
      }
      if (
        departments.some(
          (department) => (department.branchId ?? null) !== state.branchId,
        )
      ) {
        throw new BadRequestException(
          state.branchId
            ? 'Les départements doivent appartenir à la branche sélectionnée'
            : 'Choisissez la branche des départements sélectionnés',
        );
      }
    }
    if (
      state.primaryDepartmentId &&
      !state.departmentIds.includes(state.primaryDepartmentId)
    ) {
      throw new BadRequestException(
        'Le département principal doit faire partie des départements sélectionnés',
      );
    }

    if (state.positionId) {
      const position = await this.prisma.position.findUnique({
        where: { id: state.positionId },
        select: { id: true, departmentId: true },
      });
      if (!position) {
        throw new NotFoundException('Poste introuvable');
      }
      if (
        state.departmentIds.length > 0 &&
        !state.departmentIds.includes(position.departmentId)
      ) {
        throw new BadRequestException(
          'Le poste doit appartenir à l’un des départements sélectionnés',
        );
      }
    }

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

  /** Département principal : celui choisi, sinon le premier de la liste. */
  private primaryDepartment(state: EmployeeState): string | null {
    return state.primaryDepartmentId ?? state.departmentIds[0] ?? null;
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

  /** Mot de passe provisoire de 16 caractères (au moins 12 exigés pour un compte). */
  private temporaryPassword(): string {
    return randomBytes(12).toString('base64url');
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
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const contract = await transaction.employmentContract.create({
          data: {
            employeeId,
            reference: dto.reference.trim(),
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
    } catch (error) {
      this.throwForUniqueConflict(error);
      throw error;
    }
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
            ...(dto.reference !== undefined
              ? { reference: dto.reference.trim() }
              : {}),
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
