import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  MaxLength,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  MinLength,
} from 'class-validator';

export enum LeaveDecision {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

export class CreateLeaveTypeDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsBoolean()
  isPaid!: boolean;

  @IsBoolean()
  tracksBalance!: boolean;
}

export class UpdateLeaveTypeDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isPaid?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateLeaveRequestDto {
  @IsUUID('4')
  leaveTypeId!: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class ReviewLeaveRequestDto {
  @IsEnum(LeaveDecision)
  decision!: LeaveDecision;

  @IsOptional()
  @IsString()
  reviewerNote?: string;
}

export class SetLeaveBalanceDto {
  @IsUUID('4')
  employeeId!: string;

  @IsUUID('4')
  leaveTypeId!: string;

  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @IsInt()
  @Min(0)
  @Max(366)
  entitledDays!: number;
}
