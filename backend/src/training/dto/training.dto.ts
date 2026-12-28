import {
  CourseAudienceScope,
  CourseEnrollmentStatus,
  CourseType,
  CourseVisibility,
  ExternalTrainingStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** Heure locale « HH:mm ». */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A YouTube video id is 11 characters. */
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_PLAYLIST_ID = /^[A-Za-z0-9_-]{10,64}$/;
const URL_OPTIONS = { require_protocol: true, protocols: ['http', 'https'] };

export class CategoryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CourseAudienceDto {
  @IsEnum(CourseAudienceScope)
  scope!: CourseAudienceScope;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsOptional()
  @IsUUID('4')
  branchId?: string;

  @IsOptional()
  @IsUUID('4')
  departmentId?: string;

  @IsOptional()
  @IsUUID('4')
  teamId?: string;

  @IsOptional()
  @IsUUID('4')
  userId?: string;
}

export class CourseSessionDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string | null;

  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  location?: string | null;

  @IsOptional()
  @IsBoolean()
  isOnline?: boolean;

  @IsOptional()
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  meetingLink?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  capacity?: number | null;
}

/** Whole course, as sent by the form; audiences and sessions replace the stored ones. */
export class CourseDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title!: string;

  // Code attribué automatiquement à la création (FOR-0001…), puis inchangé.

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @IsEnum(CourseType)
  courseType!: CourseType;

  @IsOptional()
  @Matches(YOUTUBE_VIDEO_ID)
  youtubeVideoId?: string | null;

  @IsOptional()
  @Matches(YOUTUBE_PLAYLIST_ID)
  playlistId?: string | null;

  @IsBoolean()
  isMandatory!: boolean;

  @IsBoolean()
  isPublished!: boolean;

  /** Vrai : l'employé s'inscrit seul depuis le catalogue ; faux : il fait une demande validée. */
  @IsOptional()
  @IsBoolean()
  selfEnrollment?: boolean;

  @IsEnum(CourseVisibility)
  visibility!: CourseVisibility;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  availableFrom?: string | null;

  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  availableUntil?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  seats?: number | null;

  @IsOptional()
  @IsUUID('4')
  categoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  provider?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  instructorName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  location?: string | null;

  @IsOptional()
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  meetingLink?: string | null;

  @IsOptional()
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  materialUrl?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2000)
  durationHours?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(59)
  durationMinutes?: number | null;

  /** Tarification : faux = gratuit (le budget est effacé). */
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean | null;

  /** Budget in TND, up to three decimals. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  budget?: number | null;

  /** Date de la formation (AAAA-MM-JJ), facultative. */
  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  scheduledDate?: string | null;

  /** Heure de la formation (HH:mm), facultative. */
  @IsOptional()
  @Matches(TIME_OF_DAY)
  scheduledTime?: string | null;

  /** Présence obligatoire : employés prévenus, formation ajoutée à leur calendrier. */
  @IsOptional()
  @IsBoolean()
  attendanceRequired?: boolean;

  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CourseAudienceDto)
  audiences!: CourseAudienceDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CourseSessionDto)
  sessions!: CourseSessionDto[];
}

/** Motifs d'archivage proposés (comme les « raisons d'archivage » de kusa-erp). */
export const ARCHIVE_REASONS = [
  'Formation obsolète',
  'Remplacée par une autre formation',
  'Prestataire ou formateur indisponible',
  'Budget non reconduit',
  'Participation insuffisante',
  'Autre',
] as const;

export class ArchiveCourseDto {
  @IsIn(ARCHIVE_REASONS)
  reason!: (typeof ARCHIVE_REASONS)[number];

  /** Obligatoire quand le motif est « Autre » (vérifié par le service). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class RestoreCourseDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class ListCoursesQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  archived?: boolean;
}

export class EnrollUsersDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID('4', { each: true })
  userIds!: string[];
}

export class EnrollmentScopeQueryDto {
  /** `mine` (default) or `all`, which needs training.manage. */
  @IsOptional()
  @IsIn(['mine', 'all'])
  scope?: 'mine' | 'all';
}

export class UpdateEnrollmentStatusDto {
  @IsEnum(CourseEnrollmentStatus)
  status!: CourseEnrollmentStatus;
}

export class UpdateProgressDto {
  @IsInt()
  @Min(0)
  @Max(100)
  watchedPercent!: number;
}

export class CreateCourseRequestDto {
  @IsOptional()
  @IsUUID('4')
  courseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  justification?: string;

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(160)
  customCourseTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  customCourseDescription?: string;

  /** Hors catalogue : organisme ou plateforme de formation. */
  @IsOptional()
  @IsString()
  @MaxLength(160)
  provider?: string;

  /** Hors catalogue : lien vers la formation. */
  @IsOptional()
  @IsUrl(URL_OPTIONS)
  @MaxLength(500)
  providerUrl?: string;

  /** Hors catalogue : montant estimé en TND ; absent ou 0 = gratuite. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  requestedAmount?: number;

  /** Hors catalogue : date souhaitée (AAAA-MM-JJ). */
  @IsOptional()
  @IsDateString()
  @Matches(DATE_ONLY)
  preferredDate?: string;

  /** Hors catalogue : heure souhaitée (HH:mm), avec la date. */
  @IsOptional()
  @Matches(TIME_OF_DAY)
  preferredTime?: string;

  /** Hors catalogue : lieu ou lien de réunion. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  preferredPlace?: string;
}

export class RequestScopeQueryDto {
  /** `mine` (default) or `pending`, which needs training.manage. */
  @IsOptional()
  @IsIn(['mine', 'pending'])
  scope?: 'mine' | 'pending';
}

export class FollowUpDto {
  @IsEnum(ExternalTrainingStatus)
  status!: ExternalTrainingStatus;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class DecideCourseRequestDto {
  @IsIn(['APPROVE', 'REJECT'])
  action!: 'APPROVE' | 'REJECT';

  /** Motif ; à l'approbation finale d'une demande hors catalogue : informations d'accès pour l'employé. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;

  /** Approbation finale hors catalogue : la formation achetée est-elle payante ? */
  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  /** Montant payé en TND, exigé si isPaid. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  paidAmount?: number;
}
