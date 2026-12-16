import {
  ArrayUnique,
  IsArray,
  IsEmail,
  IsOptional,
  Matches,
  MaxLength,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { USERNAME_MAX_LENGTH, USERNAME_PATTERN } from '../../common/username';

export class CreateUserDto {
  @IsEmail()
  email!: string;

  /** Facultatif : généré à partir de l'e-mail s'il n'est pas fourni. */
  @IsOptional()
  @IsString()
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(USERNAME_PATTERN, {
    message:
      'username may only contain lowercase letters, digits and the separators . _ -',
  })
  username?: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  password!: string;

  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  roleIds!: string[];
}
