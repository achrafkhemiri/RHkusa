import { DataScope } from '@prisma/client';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';

export class CreateRoleDto {
  // Code attribué automatiquement par le serveur (ROLE-001…).

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  permissionIds?: string[];

  /** Périmètre des données ; par défaut le département de l'employé. */
  @IsOptional()
  @IsEnum(DataScope)
  dataScope?: DataScope;
}
