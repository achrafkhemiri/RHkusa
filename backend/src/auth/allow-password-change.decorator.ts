import { SetMetadata } from '@nestjs/common';

export const ALLOW_PASSWORD_CHANGE_PENDING = 'allow_password_change_pending';

/**
 * Route accessible même quand l'utilisateur doit encore changer son mot de passe initial
 * (lecture de son profil de session et changement du mot de passe).
 */
export const AllowPasswordChangePending = () =>
  SetMetadata(ALLOW_PASSWORD_CHANGE_PENDING, true);
