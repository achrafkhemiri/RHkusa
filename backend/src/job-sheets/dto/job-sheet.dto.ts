import { JobSheetStatus } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX_SHEET_HTML_LENGTH } from '../rich-text';

export class JobSheetCategoryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

export class UpdateJobSheetCategoryDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

/** Ciblage d'une fiche : sert aux suggestions lors de la création d'un employé. */
class JobSheetTargetingDto {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  roleIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  departmentIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  qualificationIds?: string[];

  /**
   * Employés à qui la fiche est affectée (liste complète, dans le périmètre de l'utilisateur) :
   * les nouveaux la reçoivent, les absents la perdent. Absent : affectations inchangées.
   */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(5000)
  @IsUUID('all', { each: true })
  employeeIds?: string[];
}

export class CreateJobSheetDto extends JobSheetTargetingDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  summary?: string | null;

  @IsUUID('all')
  categoryId!: string;

  @IsString()
  @MaxLength(MAX_SHEET_HTML_LENGTH)
  contentHtml!: string;

  @IsOptional()
  @IsEnum(JobSheetStatus)
  status?: JobSheetStatus;

  @IsOptional()
  @IsBoolean()
  allowDownload?: boolean;
}

export class UpdateJobSheetDto extends JobSheetTargetingDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  summary?: string | null;

  @IsOptional()
  @IsUUID('all')
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHEET_HTML_LENGTH)
  contentHtml?: string;

  @IsOptional()
  @IsEnum(JobSheetStatus)
  status?: JobSheetStatus;

  @IsOptional()
  @IsBoolean()
  allowDownload?: boolean;
}

/** Fiches attribuées à un employé (liste complète) ; [] : aucune. */
export class UpdateEmployeeJobSheetsDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  sheetIds!: string[];
}
