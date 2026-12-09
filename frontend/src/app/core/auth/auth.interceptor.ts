import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { API_URL } from '../api';
import { AuthService } from './auth.service';

const publicAuthEndpoints = [
  `${API_URL}/auth/login`,
  `${API_URL}/auth/refresh`,
  `${API_URL}/auth/logout`,
];

export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const isApiRequest = request.url.startsWith(API_URL);

  if (!isApiRequest) {
    return next(request);
  }

  const authenticatedRequest = addCredentials(request, auth.accessToken());

  return next(authenticatedRequest).pipe(
    catchError((error: unknown) => {
      const isPublicEndpoint = publicAuthEndpoints.includes(request.url);
      if (
        !(error instanceof HttpErrorResponse) ||
        error.status !== 401 ||
        isPublicEndpoint ||
        !auth.accessToken()
      ) {
        return throwError(() => error);
      }

      return auth
        .refresh()
        .pipe(switchMap(() => next(addCredentials(request, auth.accessToken()))));
    }),
  );
};

function addCredentials<T extends { clone: (options: object) => T }>(
  request: T,
  accessToken: string | null,
): T {
  return request.clone({
    withCredentials: true,
    setHeaders: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
  });
}
