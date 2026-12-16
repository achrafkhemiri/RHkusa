import { HttpErrorResponse } from '@angular/common/http';

/**
 * Message renvoyé par l'API (Nest : { message: string | string[] }) pour une erreur 4xx,
 * sinon le message par défaut.
 */
export function apiErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as { message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join(' · ') : body?.message;
    if (message && error.status >= 400 && error.status < 500) return message;
  }
  return fallback;
}
