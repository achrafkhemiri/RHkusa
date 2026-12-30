import {
  EmploymentContractStatus,
  EmployeeStatus,
  LeadershipPermissionMode,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { USERNAME_MAX_LENGTH, USERNAME_PATTERN } from '../../common/username';

const CONTRACT_TYPES = ['CDI', 'CDD', 'INTERNSHIP', 'FREELANCE', 'OTHER'];

/** Code date « AAAA-MM-JJ ». */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** CIN tunisienne : 8 chiffres (même règle que kusa-erp). */
export const CIN_PATTERN = /^\d{8}$/;
/** Téléphone : chiffres uniquement, 8 à 15, avec un « + » facultatif au début. */
export const PHONE_PATTERN = /^\+?\d{8,15}$/;

export const GENDERS = ['MALE', 'FEMALE'] as const;
export const MARITAL_STATUSES = [
  'SINGLE',
  'MARRIED',
  'DIVORCED',
  'WIDOWED',
] as const;

/** Solde initial d'un type de congé, saisi à la création de l'employé. */
export class OpeningBalanceDto {
  @IsUUID('4')
  leaveTypeId!: string;

  /** Jours restants à la date d'initialisation des soldes (2 décimales au plus). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(366)
  days!: number;
}

/** Champs facultatifs de la fiche (identité complémentaire, administratif, salaire). */
export class EmployeeExtraFieldsDto {
  @IsOptional()
  @IsIn(GENDERS)
  gender?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  birthPlace?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  nationality?: string | null;

  @IsOptional()
  @IsIn(MARITAL_STATUSES)
  maritalStatus?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  childrenCount?: number | null;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  cinIssuedAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  cinIssuedPlace?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{5,20}$/, {
    message: 'Le numéro de passeport contient 5 à 20 lettres ou chiffres',
  })
  passportNumber?: string | null;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  passportExpiresAt?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9A-Za-z-]{4,20}$/, {
    message: 'Le numéro CNSS contient 4 à 20 chiffres, lettres ou tirets',
  })
  cnssNumber?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{20}$/, { message: 'Le RIB contient exactement 20 chiffres' })
  rib?: string | null;

  /** Salaire mensuel brut en dinars (ex. 1850.5) : enregistré dans les réglages de paie. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1000000)
  monthlyGrossSalary?: number | null;
}

/**
 * Création d'une fiche employé, sur le modèle du formulaire kusa-erp.
 * Crée aussi le compte de connexion (nom d'utilisateur + rôle).
 */
export class CreateEmployeeDto extends EmployeeExtraFieldsDto {
  // ── Informations personnelles ──
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName!: string;

  /** Facultatif : généré à partir du nom et du prénom s'il n'est pas fourni. */
  @IsOptional()
  @IsString()
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      'Le nom d’utilisateur ne peut contenir que des minuscules, des chiffres et les séparateurs . _ -',
  })
  username?: string;

  @IsDateString()
  @Matches(DATE_ONLY)
  birthDate!: string;

  @IsString()
  @Matches(CIN_PATTERN, {
    message: 'Le CIN doit contenir exactement 8 chiffres',
  })
  cin!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  address!: string;

  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'Le téléphone doit contenir 8 à 15 chiffres',
  })
  phone!: string;

  // ── Formation ──
  @IsOptional()
  @IsUUID('4')
  degreeLevelId?: string | null;

  @IsOptional()
  @IsUUID('4')
  degreeNameId?: string | null;

  @IsOptional()
  @IsUUID('4')
  institutionId?: string | null;

  // ── Compte : le poste de l'employé est un rôle créé dans « Rôles et permissions » ──
  // Facultatif pour un responsable (directeur, chef) : son rôle d'origine peut être réglé plus tard.
  @IsOptional()
  @IsUUID('4')
  roleId?: string;

  // ── Compétences ──
  @IsOptional()
  @IsUUID('4')
  skillDomainId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  skillCategoryIds?: string[];

  // ── Informations professionnelles ──
  @IsDateString()
  @Matches(DATE_ONLY)
  hiredAt!: string;

  @IsUUID('4')
  experienceId!: string;

  @IsUUID('4')
  contractTypeId!: string;

  @IsOptional()
  @IsUUID('4')
  qualificationId?: string | null;

  /** Spécialités du poste (plusieurs possibles) ; la première devient la qualification principale. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  qualificationIds?: string[];

  // ── Étape facultative : fiches fonctionnelles attribuées dès la création ──
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  jobSheetIds?: string[];

  // ── Étape « Soldes initiaux » ──
  /**
   * Date d'initialisation des soldes de congé (au plus tôt l'embauche) : le calcul automatique
   * part de cette date. Absente : calcul depuis la date d'embauche.
   */
  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  balanceStartDate?: string;

  /** Solde de départ de chaque type de congé, à la date d'initialisation. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => OpeningBalanceDto)
  openingBalances?: OpeningBalanceDto[];

  // ── Affectation : entreprise > branche (facultative) > département > équipe ──
  @IsUUID('4')
  companyId!: string;

  @IsOptional()
  @IsUUID('4')
  branchId?: string | null;

  /**
   * Facultatif : un employé peut n'être rattaché qu'à l'entreprise (ou à une branche),
   * par exemple avant d'être nommé chef d'un département créé ensuite.
   */
  @IsOptional()
  @IsUUID('4')
  departmentId?: string | null;

  @IsOptional()
  @IsUUID('4')
  teamId?: string | null;

  // ── Responsabilités (indépendantes du rattachement ; null pour retirer) ──
  /** Entreprise dirigée (directeur d'entreprise) : celle de la fiche. */
  @IsOptional()
  @IsUUID('4')
  directedCompanyId?: string | null;

  /** Branche dirigée : celle de la fiche. */
  @IsOptional()
  @IsUUID('4')
  directedBranchId?: string | null;

  /** Département dirigé (chef de département) : celui de la fiche. */
  @IsOptional()
  @IsUUID('4')
  managedDepartmentId?: string | null;

  /** Équipe dirigée : du département de la fiche ; membre de cette équipe ou d'aucune. */
  @IsOptional()
  @IsUUID('4')
  ledTeamId?: string | null;

  /** Responsable : permissions du rôle d'origine fusionnées avec celles du poste (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;

  /** Facultatif : généré automatiquement (EMP-0001, EMP-0002...). */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]*$/)
  employeeNumber?: string;
}

/**
 * Modification : tous les champs sont facultatifs.
 * Les champs obligatoires à la création ne peuvent pas être vidés (null refusé par le service).
 */
export class UpdateEmployeeDto extends EmployeeExtraFieldsDto {
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]*$/)
  employeeNumber?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      'Le nom d’utilisateur ne peut contenir que des minuscules, des chiffres et les séparateurs . _ -',
  })
  username?: string;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  birthDate?: string | null;

  @IsOptional()
  @IsString()
  @Matches(CIN_PATTERN, {
    message: 'Le CIN doit contenir exactement 8 chiffres',
  })
  cin?: string | null;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  address?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;

  @IsOptional()
  @IsString()
  @Matches(PHONE_PATTERN, {
    message: 'Le téléphone doit contenir 8 à 15 chiffres',
  })
  phone?: string | null;

  @IsOptional()
  @IsUUID('4')
  degreeLevelId?: string | null;

  @IsOptional()
  @IsUUID('4')
  degreeNameId?: string | null;

  @IsOptional()
  @IsUUID('4')
  institutionId?: string | null;

  @IsOptional()
  @IsUUID('4')
  roleId?: string;

  @IsOptional()
  @IsUUID('4')
  skillDomainId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  skillCategoryIds?: string[];

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  hiredAt?: string | null;

  @IsOptional()
  @IsUUID('4')
  experienceId?: string | null;

  @IsOptional()
  @IsUUID('4')
  contractTypeId?: string | null;

  @IsOptional()
  @IsUUID('4')
  qualificationId?: string | null;

  /** Spécialités du poste (plusieurs possibles) ; la première devient la qualification principale. */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  qualificationIds?: string[];

  @IsOptional()
  @IsUUID('4')
  companyId?: string | null;

  @IsOptional()
  @IsUUID('4')
  branchId?: string | null;

  @IsOptional()
  @IsUUID('4')
  departmentId?: string | null;

  @IsOptional()
  @IsUUID('4')
  teamId?: string | null;

  // ── Responsabilités (indépendantes du rattachement ; null pour retirer) ──
  /** Entreprise dirigée (directeur d'entreprise) : celle de la fiche. */
  @IsOptional()
  @IsUUID('4')
  directedCompanyId?: string | null;

  /** Branche dirigée : celle de la fiche. */
  @IsOptional()
  @IsUUID('4')
  directedBranchId?: string | null;

  /** Département dirigé (chef de département) : celui de la fiche. */
  @IsOptional()
  @IsUUID('4')
  managedDepartmentId?: string | null;

  /** Équipe dirigée : du département de la fiche ; membre de cette équipe ou d'aucune. */
  @IsOptional()
  @IsUUID('4')
  ledTeamId?: string | null;

  /** Responsable : permissions du rôle d'origine fusionnées avec celles du poste (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;

  @IsOptional()
  @IsEnum(EmployeeStatus)
  status?: EmployeeStatus;
}

/** Listes déroulantes du formulaire que l'on peut compléter depuis l'application. */
export const REFERENCE_KINDS = [
  'degreeLevels',
  'degreeNames',
  'institutions',
  'skillDomains',
  'skillCategories',
  'experiences',
  'contractTypes',
  'qualifications',
] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

export class CreateReferenceValueDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label!: string;

  /** Obligatoire pour une spécialité (skillCategories) : le domaine auquel elle appartient. */
  @IsOptional()
  @IsUUID('4')
  skillDomainId?: string;

  /** Pour une qualification : le poste auquel cette spécialité appartient (facultatif). */
  @IsOptional()
  @IsUUID('4')
  roleId?: string;
}

export class UsernameSuggestionQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName!: string;
}

export class UsernameAvailabilityQueryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(USERNAME_MAX_LENGTH)
  username!: string;

  /** Fiche en cours de modification : son propre nom d'utilisateur reste « disponible ». */
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}

/** Vérification anticipée des identifiants uniques (assistant de création / modification). */
export class IdentityAvailabilityQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  cin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(USERNAME_MAX_LENGTH)
  username?: string;

  /** Fiche en cours de modification : ses propres valeurs restent « disponibles ». */
  @IsOptional()
  @IsUUID('4')
  employeeId?: string;
}

export class CreateEmploymentContractDto {
  // Référence attribuée automatiquement par le serveur (CTR-0001…).

  @IsString()
  @IsIn(CONTRACT_TYPES)
  contractType!: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate?: string | null;

  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  trialPeriodEnd?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(168)
  weeklyHours?: number | null;

  @IsOptional()
  @IsEnum(EmploymentContractStatus)
  status?: EmploymentContractStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UpdateEmploymentContractDto {
  // La référence d'un contrat ne change pas.

  @IsOptional()
  @IsString()
  @IsIn(CONTRACT_TYPES)
  contractType?: string;

  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate?: string;

  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate?: string | null;

  @IsOptional()
  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  trialPeriodEnd?: string | null;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(168)
  weeklyHours?: number | null;

  @IsOptional()
  @IsEnum(EmploymentContractStatus)
  status?: EmploymentContractStatus;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}
