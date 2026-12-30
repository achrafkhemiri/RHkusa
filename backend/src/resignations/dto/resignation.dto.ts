import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { MAX_NOTICE_DAYS } from '../resignation-rules';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MESSAGE = 'Date invalide (AAAA-MM-JJ).';

/** Démission déposée par l'employé. */
export class CreateResignationDto {
  @IsString()
  @MinLength(3, { message: 'Précisez le motif de la démission.' })
  @MaxLength(1000)
  reason!: string;

  /** Dernier jour souhaité ; au plus tôt, la fin du préavis. */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  desiredLastDay?: string;
}

/** Procédure lancée directement par les RH pour un employé. */
export class StartResignationDto {
  @IsUUID('4')
  employeeId!: string;

  @IsString()
  @MinLength(3, { message: 'Précisez le motif de la démission.' })
  @MaxLength(1000)
  reason!: string;

  /** Jour de la démission (début du préavis) ; aujourd'hui par défaut. */
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  noticeStartDate?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  desiredLastDay?: string;
}

export enum ResignationDecision {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

export class ReviewResignationDto {
  @IsEnum(ResignationDecision)
  decision!: ResignationDecision;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reviewerNote?: string;
}

export class HandoverTaskDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  id?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(200)
  label!: string;

  @IsBoolean()
  done!: boolean;
}

/** Suivi du préavis par les RH : dates, remplaçant, tâches de passation. */
export class UpdateResignationDto {
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  lastWorkingDay?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  handoverStartDate?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  handoverEndDate?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('4')
  successorEmployeeId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => HandoverTaskDto)
  handoverTasks?: HandoverTaskDto[];
}

export class ResignationNoteDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Règle d'un type de contrat (Configuration › Démissions). */
export class ResignationRuleDto {
  @IsInt()
  @Min(0)
  @Max(MAX_NOTICE_DAYS)
  noticeDays!: number;

  @IsInt()
  @Min(0)
  @Max(MAX_NOTICE_DAYS)
  handoverDays!: number;
}

/** Réintégration d'un employé parti : date de retour (aujourd'hui par défaut) et motif. */
export class ReinstateEmployeeDto {
  @IsOptional()
  @Matches(DATE_PATTERN, { message: DATE_MESSAGE })
  returnDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
