import { ProjectTaskPriority, ProjectTaskStatus } from '@prisma/client';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class CreateProjectTaskDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsEnum(ProjectTaskPriority)
  priority?: ProjectTaskPriority;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'dueDate doit être au format AAAA-MM-JJ.' })
  dueDate?: string;

  @IsOptional()
  @IsUUID('4')
  assigneeEmployeeId?: string;
}

export class UpdateProjectTaskDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @IsOptional()
  @IsEnum(ProjectTaskPriority)
  priority?: ProjectTaskPriority;

  @IsOptional()
  @IsEnum(ProjectTaskStatus)
  status?: ProjectTaskStatus;

  /** null efface l'échéance. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Matches(DATE_ONLY, { message: 'dueDate doit être au format AAAA-MM-JJ.' })
  dueDate?: string | null;

  /** null retire l'assignation. */
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID('4')
  assigneeEmployeeId?: string | null;
}

export class UpdateProjectTaskStatusDto {
  @IsEnum(ProjectTaskStatus)
  status!: ProjectTaskStatus;
}
