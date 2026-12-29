import { ProjectRole, ProjectStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayUnique,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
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
import { KEY_PATTERN } from '../project-types';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class ProjectMemberDto {
  @IsUUID('4')
  employeeId!: string;

  @IsEnum(ProjectRole)
  role!: ProjectRole;

  /** Spécialité tenue dans le projet (qualification), pour un membre de l'équipe. */
  @IsOptional()
  @IsUUID('4')
  qualificationId?: string | null;

  /** Cadre du type de projet tenu par ce membre (ex. PROJECT_MANAGER). */
  @IsOptional()
  @Matches(KEY_PATTERN)
  frameKey?: string | null;
}

export class CreateProjectDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsEnum(ProjectStatus)
  status?: ProjectStatus;

  @IsDateString()
  @Matches(DATE_ONLY)
  startDate!: string;

  @IsDateString()
  @Matches(DATE_ONLY)
  endDate!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  sprintDurationWeeks?: number;

  /** Entreprise du projet (obligatoire) : les membres sont choisis parmi ses employés. */
  @IsUUID('4')
  companyId!: string;

  @IsOptional()
  @IsUUID('4')
  branchId?: string;

  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @IsOptional()
  @IsUUID('4')
  teamId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ProjectMemberDto)
  members?: ProjectMemberDto[];

  /** Cadres qui créent et assignent les tâches, ou MEMBER (défaut : le type de projet). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @Matches(KEY_PATTERN, { each: true })
  taskAssignerRoles?: string[];

  /** Type de projet (Configuration › Projets). */
  @IsOptional()
  @Matches(KEY_PATTERN)
  projectTypeKey?: string;

  /** Objectif du projet (selon le type : texte, KPI ou livrable). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  objective?: string | null;
}

/** Every field optional; `null` clears branch, department, team or description. */
export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsEnum(ProjectStatus)
  status?: ProjectStatus;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  startDate?: string;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  endDate?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8)
  sprintDurationWeeks?: number;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsOptional()
  @IsUUID('4')
  branchId?: string | null;

  @IsOptional()
  @IsUUID('4')
  departmentId?: string | null;

  @IsOptional()
  @IsUUID('4')
  teamId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ProjectMemberDto)
  members?: ProjectMemberDto[];

  /** Cadres qui créent et assignent les tâches, ou MEMBER (défaut : le type de projet). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @Matches(KEY_PATTERN, { each: true })
  taskAssignerRoles?: string[];

  /** Type de projet (Configuration › Projets). */
  @IsOptional()
  @Matches(KEY_PATTERN)
  projectTypeKey?: string;

  /** Objectif du projet (selon le type : texte, KPI ou livrable). */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  objective?: string | null;
}

export class ArchiveProjectDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

/** Nom de projet déjà pris ? Vérifié pendant la saisie, avant l'enregistrement. */
export class ProjectNameAvailabilityQueryDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  /** Projet en cours de modification : son propre nom reste disponible. */
  @IsOptional()
  @IsUUID()
  excludeId?: string;
}

export class ListProjectsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsEnum(ProjectStatus)
  status?: ProjectStatus;

  /** Projects still running on or after this day. */
  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  from?: string;

  /** Projects started on or before this day. */
  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  to?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  archived?: boolean;
}
