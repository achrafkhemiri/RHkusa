import { Type } from 'class-transformer';
import { AccountCategory, FinancialMovementType } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

const ACCOUNT_CODE = /^[A-Z0-9][A-Z0-9._-]{0,19}$/;

export class CreateAccountDto {
  @IsString()
  @Matches(ACCOUNT_CODE)
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsEnum(AccountCategory)
  category!: AccountCategory;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateAccountDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateJournalDto {
  @IsString()
  @Matches(ACCOUNT_CODE)
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

export class UpdateJournalDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateJournalLineDto {
  @IsUUID('4')
  accountId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(2_000_000)
  debit?: number;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(2_000_000)
  credit?: number;
}

export class CreateJournalEntryDto {
  @IsUUID('4')
  journalId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  reference!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  description!: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  entryDate!: string;

  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateJournalLineDto)
  lines!: CreateJournalLineDto[];
}

export class CreateFinancialMovementDto {
  @IsEnum(FinancialMovementType)
  type!: FinancialMovementType;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  reference!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  counterparty?: string;

  @IsDateString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  transactionDate!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(2_000_000)
  amount!: number;

  @IsUUID('4')
  journalId!: string;

  @IsUUID('4')
  debitAccountId!: string;

  @IsUUID('4')
  creditAccountId!: string;
}
