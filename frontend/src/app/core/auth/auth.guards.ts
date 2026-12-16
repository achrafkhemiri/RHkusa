import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = () => {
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

export const permissionGuard: CanActivateFn = (route) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const permission = route.data['permission'] as string;

  return auth.user()?.permissions.includes(permission) ? true : router.createUrlTree(['/']);
};

/** Opens the first page of "Gestion des demandes" that the user is allowed to see. */
export const requestsHomeGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const permissions = auth.user()?.permissions ?? [];

  if (permissions.includes('leave.read')) {
    return router.createUrlTree(['/requests/leaves']);
  }
  if (permissions.includes('certificate.read')) {
    return router.createUrlTree(['/requests/certificates']);
  }
  return router.createUrlTree(['/']);
};
