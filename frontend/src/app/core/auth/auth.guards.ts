import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from './auth.service';

/** Garantit une session ouverte (rafraîchit le jeton si besoin), sans autre contrainte. */
export const sessionGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.accessToken()) {
    return true;
  }

  return auth.refresh().pipe(
    map(() => true),
    catchError(() => of(router.createUrlTree(['/login']))),
  );
};

/**
 * Session ouverte ET mot de passe personnalisé : tant que l'utilisateur porte
 * encore le mot de passe par défaut, il est renvoyé vers le profil pour le changer.
 */
export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const check = () =>
    auth.user()?.mustChangePassword ? router.createUrlTree(['/profile']) : true;

  if (auth.accessToken()) {
    return check();
  }

  return auth.refresh().pipe(
    map(() => check()),
    catchError(() => of(router.createUrlTree(['/login']))),
  );
};

export const permissionGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const permission = route.data['permission'] as string;

  return auth.user()?.permissions.includes(permission) ? true : router.createUrlTree(['/']);
};
