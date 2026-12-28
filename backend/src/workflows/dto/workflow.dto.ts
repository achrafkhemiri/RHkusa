import { WorkflowRequestType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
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

  /** Entreprise concernée (circuit propre) ; absent ou null = circuit général. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID('4')
  companyId?: string | null;

  /** Codes des rôles (Rôles et permissions), dans l'ordre de validation ; « ADMIN » = administrateur. */
  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins une étape de validation.' })
  @ArrayMaxSize(12)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(60, { each: true })
  steps!: string[];
}

export class ResetWorkflowDto {
  @IsEnum(WorkflowRequestType)
  requestType!: WorkflowRequestType;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  subTypeCode?: string;

  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID('4')
  companyId?: string | null;
}
