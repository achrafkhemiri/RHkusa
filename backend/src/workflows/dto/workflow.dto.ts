import { WorkflowRequestType, WorkflowStepRole } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class SaveWorkflowDto {
  @IsEnum(WorkflowRequestType)
  requestType!: WorkflowRequestType;

  /** Code d'un type de congé pour un circuit propre à ce type ; absent = circuit global. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() ? value.trim() : undefined,
  )
  @IsString()
  @MaxLength(40)
  subTypeCode?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins une étape de validation.' })
  @ArrayMaxSize(4)
  @IsEnum(WorkflowStepRole, { each: true })
  roles!: WorkflowStepRole[];
}

export class ResetWorkflowDto {
  @IsEnum(WorkflowRequestType)
  requestType!: WorkflowRequestType;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  subTypeCode?: string;
}
