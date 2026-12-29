import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  KEY_PATTERN,
  MAX_FRAME_COUNT,
  OBJECTIVE_KINDS,
  OBJECTIVE_MODES,
} from '../project-types';

export class ProjectFrameDto {
  @Matches(KEY_PATTERN)
  key!: string;

  @IsString()
  @MaxLength(80)
  label!: string;

  @IsInt()
  @Min(0)
  @Max(MAX_FRAME_COUNT)
  min!: number;

  /** null = illimité (1..N). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_FRAME_COUNT)
  max?: number | null;

  @IsOptional()
  @IsBoolean()
  canEditProject?: boolean;
}

export class ProjectTypeDto {
  @Matches(KEY_PATTERN)
  key!: string;

  @IsString()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProjectFrameDto)
  frames!: ProjectFrameDto[];

  @IsIn(OBJECTIVE_MODES)
  objectiveMode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  objectiveLabel?: string | null;

  @IsIn(OBJECTIVE_KINDS)
  objectiveKind!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  objectiveTemplates?: string[];

  /** Clés de cadres, ou MEMBER (tous les membres). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @Matches(KEY_PATTERN, { each: true })
  taskAssignerRoles?: string[];
}

export class ProjectRulesDto {
  /** Absent = règle générale. */
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsBoolean()
  allowMultipleRoles!: boolean;

  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ProjectTypeDto)
  projectTypes!: ProjectTypeDto[];
}
