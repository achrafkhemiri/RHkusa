import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsString,
  MaxLength,
} from 'class-validator';

/** Permissions en plus d'une personne pour un rôle (codes du catalogue) ; [] : aucune. */
export class UpdateMemberPermissionsDto {
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(300)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  permissionCodes!: string[];
}
