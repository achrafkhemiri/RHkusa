import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateSalarySettingDto {
  @IsUUID('4')
  employeeId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(2_000_000)
  monthlyGrossSalary!: number;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-01$/)
  effectiveFrom!: string;
}

export class CreatePayrollPeriodDto {
  @IsInt()
  @Min(2000)
  @Max(2100)
  year!: number;

  @IsInt()
  @Min(1)
  @Max(12)
  month!: number;
}

export enum PayrollLineType {
  EARNING = 'EARNING',
  DEDUCTION = 'DEDUCTION',
}

export class CreatePayrollItemDto {
  @IsEnum(PayrollLineType)
  type!: PayrollLineType;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  label!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(2_000_000)
  amount!: number;
}
