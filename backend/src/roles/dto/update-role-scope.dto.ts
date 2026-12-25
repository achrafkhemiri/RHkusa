import { DataScope } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class UpdateRoleScopeDto {
  @IsEnum(DataScope)
  dataScope!: DataScope;
}
