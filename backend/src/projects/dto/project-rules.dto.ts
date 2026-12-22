import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';

export class ProjectRulesDto {
  /** Absent = règle générale. */
  @IsOptional()
  @IsUUID('4')
  companyId?: string;

  @IsInt()
  @Min(1)
  @Max(20)
  maxScrumMasters!: number;

  @IsInt()
  @Min(1)
  @Max(20)
  maxProductOwners!: number;

  @IsBoolean()
  allowMultipleRoles!: boolean;
}
