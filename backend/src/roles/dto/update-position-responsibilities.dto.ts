import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/** Responsabilités (missions) et droits d'un poste. */
export class UpdatePositionResponsibilitiesDto {
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? (value as unknown[]).map((item: unknown) =>
          typeof item === 'string' ? item.trim().replace(/\s+/g, ' ') : item,
        )
      : value,
  )
  @IsArray()
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(300, { each: true })
  responsibilities!: string[];

  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  permissionIds!: string[];
}
