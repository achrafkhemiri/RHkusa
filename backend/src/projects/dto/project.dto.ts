import { ProjectRole, ProjectStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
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

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class ProjectMemberDto {
  @IsUUID('4')
  employeeId!: string;

  @IsEnum(ProjectRole)
  role!: ProjectRole;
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
}

export class ArchiveProjectDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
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
