import { Transform } from 'class-transformer';
import {
  IsDefined,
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
}

export class CreateTeamDto {
  @IsUUID('4')
  departmentId!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;
}

export class CreatePositionDto {
  @IsUUID('4')
  departmentId!: string;

  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsUUID('4')
  teamId?: string | null;

  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsUUID('4')
  parentPositionId?: string | null;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title!: string;
}

export class UpdateCompanyDto {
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

  @IsOptional()
  @Transform(trimOrNull)
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsString()
  @MaxLength(30)
  phone?: string | null;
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
}

export class UpdateDepartmentDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;
}

export class UpdateTeamDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;
}

export class UpdatePositionDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title?: string;

  /** Changer d'équipe au sein du même département (null : directement dans le département). */
  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsUUID('4')
  teamId?: string | null;

  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsUUID('4')
  parentPositionId?: string | null;
}

/** Le poste est obligatoire dans le dossier employé : on affecte toujours un poste. */
export class UpdateEmployeePositionDto {
  @IsDefined()
  @IsUUID('4')
  positionId!: string;
}
