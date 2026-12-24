import { CalendarAudience, CalendarEventType } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Événement du calendrier des congés : livraison, réunion, fermeture… */
export class CalendarEventDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  title!: string;

  @IsEnum(CalendarEventType)
  type!: CalendarEventType;

  @IsDateString()
  @Matches(DATE_ONLY)
  startDate!: string;

  @IsDateString()
  @Matches(DATE_ONLY)
  endDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  /** Public visé (tout le personnel par défaut). */
  @IsOptional()
  @IsEnum(CalendarAudience)
  audience?: CalendarAudience;

  /** Branches, départements, équipes ou employés visés, selon audience. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('all', { each: true })
  targetIds?: string[];

  /** Prévenir les personnes concernées par une notification (création seulement). */
  @IsOptional()
  @IsBoolean()
  notify?: boolean;
}
