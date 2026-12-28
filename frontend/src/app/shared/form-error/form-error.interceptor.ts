import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { API_URL } from '../../core/api';
import { apiErrorMessage } from '../../core/http-error';
import { FormErrorService } from './form-error.service';

/** À poser sur une requête dont l'échec ne doit pas ouvrir la fenêtre d'erreur. */
export const SKIP_FORM_ERROR_DIALOG = new HttpContextToken<boolean>(() => false);

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH']);
/** Refus de validation : données invalides, valeur déjà utilisée, règle métier. */
const VALIDATION_STATUSES = new Set([400, 409, 422]);
const SILENT_PATHS = [/^\/auth\/(login|refresh|logout)$/, /^\/notifications(\/|$)/];

/** Enregistrement refusé par le serveur depuis un formulaire : fenêtre d'erreur, puis le champ concerné. */
export const formErrorInterceptor: HttpInterceptorFn = (request, next) => {
  const path = request.url.startsWith(API_URL)
    ? request.url.slice(API_URL.length).split(/[?#]/)[0]
    : null;
  if (
    path === null ||
    !MUTATIONS.has(request.method) ||
    request.context.get(SKIP_FORM_ERROR_DIALOG) ||
    SILENT_PATHS.some((pattern) => pattern.test(path))
  ) {
    return next(request);
  }
  const formErrors = inject(FormErrorService);
  return next(request).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse && VALIDATION_STATUSES.has(error.status)) {
        formErrors.reportServerError(
          apiErrorMessage(error, 'Les informations saisies ne sont pas valides.'),
        );
      }
      return throwError(() => error);
    }),
  );
};
