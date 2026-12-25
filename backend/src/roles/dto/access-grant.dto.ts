import { AccessGrantLevel, AccessUnitType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class UpdateAccessGrantDto {
  @IsOptional()
  @IsEnum(AccessGrantLevel)
  level?: AccessGrantLevel;

  /** Date de fin (AAAA-MM-JJ) ; null pour un accès sans limite. */
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(300)
  note?: string | null;
}

export class CreateAccessGrantDto extends UpdateAccessGrantDto {
  @IsUUID('4')
  userId!: string;

  @IsEnum(AccessUnitType)
  unitType!: AccessUnitType;

  @IsUUID('4')
  unitId!: string;
}
