import { DataScope } from '@prisma/client';
import { IsEnum, IsOptional, ValidateIf } from 'class-validator';

/** Périmètre propre à une personne pour un rôle ; null = celui du rôle. */
export class UpdateMemberScopeDto {
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsEnum(DataScope)
  dataScope?: DataScope | null;
}
