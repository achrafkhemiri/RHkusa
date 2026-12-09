import {
  IsDateString,
  IsDefined,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class CreateCompanyDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone?: string;
}

export class CreateBranchDto {
  @IsUUID('4')
  companyId!: string;

  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  address?: string;
}

export class CreateDepartmentDto {
  @IsUUID('4')
  companyId!: string;

  @IsOptional()
  @IsUUID('4')
  branchId?: string;

  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  name!: string;
}

export class CreateTeamDto {
  @IsUUID('4')
  departmentId!: string;

  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  name!: string;
}

export class CreatePositionDto {
  @IsUUID('4')
  departmentId!: string;

  @IsOptional()
  @IsUUID('4')
  teamId?: string;

  @IsOptional()
  @IsUUID('4')
  parentPositionId?: string;

  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  title!: string;
}

export class UpdateCompanyDto {
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone?: string;
}

export class UpdateBranchDto {
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  address?: string;
}

export class UpdateDepartmentDto {
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;
}

export class UpdateTeamDto {
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;
}

export class UpdatePositionDto {
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  title?: string;
}

export class CreateEmployeeDto {
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]*$/)
  employeeNumber!: string;

  @IsString()
  @MinLength(1)
  firstName!: string;

  @IsString()
  @MinLength(1)
  lastName!: string;

  @IsOptional()
  @IsDateString()
  hiredAt?: string;

  @IsOptional()
  @IsUUID('4')
  userId?: string;

  @IsOptional()
  @IsUUID('4')
  positionId?: string;
}

export class UpdateEmployeePositionDto {
  @IsDefined()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsUUID('4')
  positionId!: string | null;
}
