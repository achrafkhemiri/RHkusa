import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from './auth.service';

export const guestGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.accessToken()) {
    return router.createUrlTree(['/']);
  }

  return auth.refresh().pipe(
    map(() => router.createUrlTree(['/'])),
    catchError(() => of(true)),
  );
};
