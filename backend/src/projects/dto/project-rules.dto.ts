import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { TASK_ASSIGNER_ROLES } from '../task-assigners';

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

  /** Qui crée et assigne les tâches par défaut (SCRUM_MASTER, PRODUCT_OWNER, MEMBER). */
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(TASK_ASSIGNER_ROLES, { each: true })
  taskAssignerRoles?: string[];
}
