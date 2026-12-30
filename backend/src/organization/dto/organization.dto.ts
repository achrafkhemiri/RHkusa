import { Transform } from 'class-transformer';
import { LeadershipPermissionMode } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/**
 * Hiérarchie : Entreprise -> (Branche facultative) -> Département -> Équipe -> Poste.
 * Les entités sont identifiées par leur nom (plus de « code ») ; l'unicité du nom
 * est contrôlée dans son parent par le service (sans tenir compte de la casse).
 */
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

/** Chaîne vide → null : permet d'effacer un champ facultatif. */
const trimOrNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed === '' ? null : trimmed;
};

export class CreateCompanyDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  /** Matricule fiscal ; format vérifié et normalisé par le service. */
  @Transform(trim)
  @IsString()
  @MaxLength(30)
  taxId!: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(30)
  phone?: string | null;
}

export class CreateBranchDto {
  @IsUUID('4')
  companyId!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  /**
   * Directeur de branche (facultatif) : un employé actif de l'entreprise. Il est
   * automatiquement rattaché à la nouvelle branche.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  directorEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export class CreateDepartmentDto {
  @IsUUID('4')
  companyId!: string;

  /** Facultative : sans branche, le département dépend directement de l'entreprise. */
  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsUUID('4')
  branchId?: string | null;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  /**
   * Chef de département (facultatif) : un employé actif de l'entreprise, même rattaché
   * à l'entreprise seulement. Il est automatiquement rattaché au nouveau département.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  managerEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export class CreateTeamDto {
  @IsUUID('4')
  departmentId!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  /**
   * Chef d'équipe (facultatif) : un employé actif de l'entreprise du département.
   * Il est automatiquement rattaché à la nouvelle équipe.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  leadEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}

/** Rattache un employé existant (de la même entreprise) à un département ou à une équipe. */
export class AssignEmployeeDto {
  @IsUUID('4')
  employeeId!: string;
}

export class UpdateCompanyDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(30)
  taxId?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsString()
  @MaxLength(30)
  phone?: string | null;

  /** Directeur d'entreprise : un employé actif de l'entreprise ; null pour retirer. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  directorEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export class UpdateBranchDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trimOrNull)
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  /**
   * Directeur : un employé actif de l'entreprise, rattaché automatiquement à la branche ;
   * null pour retirer.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  directorEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export class UpdateDepartmentDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  /**
   * Chef de département qui valide l'étape « Manager » ; null pour retirer. Un employé actif de
   * l'entreprise qui n'est pas encore dans ce département y est rattaché automatiquement.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  managerEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export class UpdateTeamDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  /** Chef d'équipe (employé de l'équipe) qui valide l'étape « Chef d'équipe » ; null pour retirer. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  leadEmployeeId?: string | null;

  /** Permissions du responsable nommé : fusionnées avec son rôle d'origine (défaut) ou remplacées. */
  @IsOptional()
  @IsEnum(LeadershipPermissionMode)
  leadershipPermissionMode?: LeadershipPermissionMode;
}
