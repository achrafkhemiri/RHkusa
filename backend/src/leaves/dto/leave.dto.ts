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

  /**
   * Report maximal du reliquat de l'année précédente (facultatif) : null avec le report
   * activé = tout le reliquat ; sans carryOverEnabled (anciens clients), null = pas de report.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber(DAYS)
  @Min(0)
  @Max(366)
  carryOverMaxDays?: number | null;

  /** Report du reliquat sur l'année suivante activé. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsBoolean()
  carryOverEnabled?: boolean | null;

  /**
   * Période de la date d'initialisation des soldes : false = comprise dans le solde initial
   * (calcul à partir de la période suivante) ; true = prorata des jours restants.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsBoolean()
  prorateOpeningPeriod?: boolean | null;

  /** Date limite d'utilisation du solde de l'année : jour (avec balanceDeadlineMonth) ; null = aucune. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(31)
  balanceDeadlineDay?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(12)
  balanceDeadlineMonth?: number | null;

  /** Alerte automatique des RH N jours avant la date limite ; null = pas de rappel. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  @Max(365)
  reminderDaysBefore?: number | null;
}

export class CreateLeaveTypeDto extends LeaveAccrualRuleDto {
  // Code attribué automatiquement par le serveur (CONG-001…).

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

  /** Entreprise concernée (type propre) ; absent ou null = toutes les entreprises. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID('4')
  companyId?: string | null;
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

/** Personnalisation d'un type commun pour une entreprise (champs absents : valeur actuelle). */
export class CompanyLeaveTypeSettingDto extends UpdateLeaveTypeDto {}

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

/** Rappel aux employés : tous les concernés par défaut, ou une sélection, avec un mot des RH. */
export class RemindBalanceDto {
  /** Personnalisation d'une entreprise (échéance propre) ; absent = règle commune. */
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsOptional()
  @IsUUID('4', { each: true })
  employeeIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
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
