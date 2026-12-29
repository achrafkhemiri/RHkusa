import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { TIME_PATTERN } from '../absence-time';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateAbsenceRequestDto {
  /** Jour de l'absence, AAAA-MM-JJ. */
  @Matches(DATE_PATTERN, { message: 'Date invalide (AAAA-MM-JJ).' })
  date!: string;

  @Matches(TIME_PATTERN, { message: 'Heure de début invalide (HH:mm).' })
  startTime!: string;

  @Matches(TIME_PATTERN, { message: 'Heure de fin invalide (HH:mm).' })
  endTime!: string;

  @IsString()
  @MinLength(3, { message: 'Précisez le motif de l’absence.' })
  @MaxLength(500)
  reason!: string;
}

export class AbsenceDayQueryDto {
  @Matches(DATE_PATTERN, { message: 'Date invalide (AAAA-MM-JJ).' })
  date!: string;
}

export enum AbsenceDecision {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

export class ReviewAbsenceRequestDto {
  @IsEnum(AbsenceDecision)
  decision!: AbsenceDecision;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reviewerNote?: string;

  /** Accord final : l'entreprise retient-elle l'absence sur le salaire ? */
  @IsOptional()
  @IsBoolean()
  salaryDeduction?: boolean;
}
