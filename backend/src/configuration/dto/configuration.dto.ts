import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { WEEK_DAYS } from '../working-calendar';
import { WORK_REGIMES } from '../work-regimes';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'Heure attendue au format HH:MM';

// ─── Données de référence ────────────────────────────────────────────────────

export class CreateReferenceItemDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label!: string;

  /** Obligatoire pour une spécialité de compétences : son domaine. */
  @IsOptional()
  @IsUUID('4')
  skillDomainId?: string;

  /** Pour une qualification : le poste (rôle) concerné ; null = commune à tous les postes. */
  @IsOptional()
  @IsUUID('4')
  roleId?: string | null;
}

export class UpdateReferenceItemDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsUUID('4')
  skillDomainId?: string;

  /** Pour une qualification : le poste (rôle) concerné ; null = commune à tous les postes. */
  @IsOptional()
  @IsUUID('4')
  roleId?: string | null;
}

// ─── Jours fériés ────────────────────────────────────────────────────────────

export class CreateHolidayDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @Matches(DATE_ONLY, { message: 'Date attendue au format AAAA-MM-JJ' })
  date!: string;

  /** Vrai : même jour chaque année. Faux : cette date uniquement (fêtes religieuses). */
  @IsBoolean()
  isRecurring!: boolean;

  /** Entreprise concernée (jour férié propre) ; absent ou null = toutes les entreprises. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID('4')
  companyId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateHolidayDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Matches(DATE_ONLY, { message: 'Date attendue au format AAAA-MM-JJ' })
  date?: string;

  @IsOptional()
  @IsBoolean()
  isRecurring?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// ─── Plan d'horaire ──────────────────────────────────────────────────────────

/** Séance unique (startTime–endTime) ou double (matin startTime–endTime, après-midi). */
export class SessionDto {
  @Matches(TIME, { message: TIME_MESSAGE })
  startTime!: string;

  @Matches(TIME, { message: TIME_MESSAGE })
  endTime!: string;

  @IsBoolean()
  hasDoubleSession!: boolean;

  @ValidateIf((dto: SessionDto) => dto.hasDoubleSession)
  @Matches(TIME, { message: TIME_MESSAGE })
  afternoonStartTime?: string | null;

  @ValidateIf((dto: SessionDto) => dto.hasDoubleSession)
  @Matches(TIME, { message: TIME_MESSAGE })
  afternoonEndTime?: string | null;
}

export class DayOverrideDto extends SessionDto {
  @IsIn(WEEK_DAYS)
  day!: string;
}

export class WorkScheduleDto extends SessionDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  /** Entreprise concernée ; absent ou null = horaire général. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID('4')
  companyId?: string | null;

  @IsBoolean()
  isStandard!: boolean;

  /**
   * Horaire spécifique : permanent (ni dates ni priorité), pour les employés choisis
   * (employeeIds), à la place de l'horaire de leur entreprise.
   */
  @IsOptional()
  @IsBoolean()
  isSpecific?: boolean;

  /** Employés de l'horaire spécifique (un employé n'a qu'un horaire spécifique). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  employeeIds?: string[];

  /** Régime horaire (48 h, 40 h, temps partiel, personnalisé) ; null = non précisé. */
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsIn(WORK_REGIMES)
  regime?: string | null;

  @ValidateIf((dto: WorkScheduleDto) => !dto.isStandard && !dto.isSpecific)
  @Matches(DATE_ONLY, { message: 'Date attendue au format AAAA-MM-JJ' })
  startDate?: string | null;

  @ValidateIf((dto: WorkScheduleDto) => !dto.isStandard && !dto.isSpecific)
  @Matches(DATE_ONLY, { message: 'Date attendue au format AAAA-MM-JJ' })
  endDate?: string | null;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins un jour travaillé' })
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn(WEEK_DAYS, { each: true })
  workingDays!: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => DayOverrideDto)
  dayOverrides?: DayOverrideDto[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class SetScheduleActiveDto {
  @IsBoolean()
  isActive!: boolean;
}
