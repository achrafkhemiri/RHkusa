import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateCertificateTemplateDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_-]*$/)
  code!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsString()
  @MinLength(20)
  @MaxLength(12000)
  body!: string;
}

export class UpdateCertificateTemplateDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(12000)
  body?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class GenerateCertificateDto {
  @IsUUID('4')
  templateId!: string;

  @IsUUID('4')
  employeeId!: string;
}

export class CreateCertificateRequestDto {
  /** Type d'attestation demandé (modèle actif : travail, stage…). */
  @IsUUID('4')
  templateId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export enum CertificateDecision {
  APPROVE = 'APPROVE',
  REJECT = 'REJECT',
}

export class ReviewCertificateRequestDto {
  @IsEnum(CertificateDecision)
  decision!: CertificateDecision;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reviewerNote?: string;
}
