import {
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { USERNAME_MAX_LENGTH, USERNAME_PATTERN } from '../../common/username';

/** Identifiants de connexion et nom affiché du compte connecté (super administrateur). */
export class UpdateAccountDto {
  /** Nom d'utilisateur de connexion : minuscules, chiffres, « . », « _ » ou « - ». */
  @IsOptional()
  @IsString()
  @MinLength(3, {
    message: 'Le nom d’utilisateur doit contenir au moins 3 caractères',
  })
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      'Nom d’utilisateur invalide : lettres minuscules, chiffres, et « . », « _ » ou « - » entre deux caractères',
  })
  username?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Adresse e-mail invalide' })
  @MaxLength(254)
  email?: string;

  /** Nom affiché d'un compte sans fiche employé (vide pour le retirer). */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastName?: string;

  /** Exigé pour changer le nom d'utilisateur ou l'adresse e-mail. */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  currentPassword?: string;
}
