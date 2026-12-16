import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  /** Nom d'utilisateur ou adresse e-mail. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(254)
  identifier?: string;

  /** Ancien champ, toujours accepté : e-mail ou nom d'utilisateur. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(254)
  email?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}
