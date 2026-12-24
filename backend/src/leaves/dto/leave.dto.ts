import { LeaveAccrualMethod } from '@prisma/client';
import {
  IsBoolean,
  IsNumber,
  ValidateIf,
  IsDateString,
  IsEnum,
  IsInt,
  MaxLength,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';

export enum LeaveDecision {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

const DAYS = { maxDecimalPlaces: 2 } as const;

/** Règle d'acquisition automatique du solde (commune à la création et à la modification). */
class LeaveAccrualRuleDto {
  @IsOptional()
  @IsEnum(LeaveAccrualMethod)
  accrualMethod?: LeaveAccrualMethod;

  /** Jours acquis par mois (MONTHLY) ou par an (ANNUAL). */
  @IsOptional()
  @IsNumber(DAYS)
  @Min(0)
  @Max(366)
  accrualDays?: number;

  @IsOptional()
  @IsBoolean()
  accrueAtPeriodStart?: boolean;

  @IsOptional()
  @IsBoolean()
  prorateOnHire?: boolean;

  /** Plafond annuel des jours acquis ; null = sans plafond. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber(DAYS)
  @Min(0)
  @Max(366)
  maxDaysPerYear?: number | null;

  /** Report maximal du reliquat de l'année précédente ; null = pas de report. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber(DAYS)
  @Min(0)
  @Max(366)
  carryOverMaxDays?: number | null;
}

export class CreateLeaveTypeDto extends LeaveAccrualRuleDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsBoolean()
  isPaid!: boolean;

  @IsBoolean()
  tracksBalance!: boolean;
}

export class UpdateLeaveTypeDto extends LeaveAccrualRuleDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateLeaveRequestDto {
  @IsUUID('4')
  leaveTypeId!: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class ReviewLeaveRequestDto {
  @IsEnum(LeaveDecision)
  decision!: LeaveDecision;

  @IsOptional()
  @IsString()
  reviewerNote?: string;
}

/** Annulation par l'employé : un motif facultatif, transmis à ses responsables. */
export class CancelLeaveRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SetLeaveBalanceDto {
  @IsUUID('4')
  employeeId!: string;

  @IsUUID('4')
  leaveTypeId!: string;

  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  /** Droit total souhaité : pour un type automatique, l'écart avec le calcul devient un ajustement. */
  @IsNumber(DAYS)
  @Min(0)
  @Max(732)
  entitledDays!: number;
}
