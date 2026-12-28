import { HttpContextToken, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { API_URL } from '../../core/api';
import { SuccessDialogService, SuccessKind } from './success-dialog.service';

/** À poser sur une requête qui ne doit pas afficher la fenêtre de succès. */
export const SKIP_SUCCESS_DIALOG = new HttpContextToken<boolean>(() => false);

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Requêtes techniques, sans création ni modification visible par l'utilisateur. */
const SILENT_PATHS = [/^\/auth\/(login|refresh|logout)$/, /^\/notifications(\/|$)/];

interface SuccessText {
  kind: SuccessKind;
  title: string;
}

/** Titre de la fenêtre selon l'opération, d'après la méthode et la fin de l'adresse. */
export function successTextFor(method: string, url: string): SuccessText {
  const path = url.slice(API_URL.length).split(/[?#]/)[0];
  const last = path.split('/').filter(Boolean).pop() ?? '';
  if (method === 'DELETE') return deleteTextFor(path, last);
  const byAction: Record<string, SuccessText> = {
    decision: { kind: 'action', title: 'Décision enregistrée' },
    cancel: { kind: 'action', title: 'Annulation enregistrée' },
    archive: { kind: 'action', title: 'Archivage effectué' },
    restore: { kind: 'action', title: 'Restauration effectuée' },
    calculate: { kind: 'action', title: 'Calcul effectué' },
    validate: { kind: 'action', title: 'Validation effectuée' },
    post: { kind: 'action', title: 'Écriture validée' },
    'reset-password': { kind: 'action', title: 'Mot de passe réinitialisé' },
    'change-password': { kind: 'update', title: 'Mot de passe modifié' },
    reset: { kind: 'update', title: 'Configuration rétablie' },
    'expiry-reminders': { kind: 'action', title: 'Rappel envoyé' },
    'self-enroll': { kind: 'create', title: 'Inscription effectuée' },
    enrollments: { kind: 'create', title: 'Inscription effectuée' },
    'enroll-audience': { kind: 'create', title: 'Inscription effectuée' },
    generate: { kind: 'create', title: 'Document généré' },
    logo: { kind: 'update', title: 'Logo enregistré' },
    photo: { kind: 'update', title: 'Photo enregistrée' },
    documents: { kind: 'create', title: 'Document ajouté' },
    'follow-up': { kind: 'update', title: 'Suivi enregistré' },
  };
  return (
    byAction[last] ??
    (method === 'POST'
      ? { kind: 'create', title: 'Création réussie' }
      : { kind: 'update', title: 'Modification réussie' })
  );
}

/** Titre après une suppression. */
function deleteTextFor(path: string, last: string): SuccessText {
  const byAction: Record<string, string> = {
    photo: 'Photo retirée',
    logo: 'Logo retiré',
  };
  if (/^\/configuration\/project-rules\//.test(path)) {
    return { kind: 'delete', title: 'Configuration rétablie' };
  }
  return { kind: 'delete', title: byAction[last] ?? 'Suppression réussie' };
}

/**
 * Après chaque création, modification ou suppression réussie (POST, PUT, PATCH, DELETE vers
 * l'API), ouvre la fenêtre « Opération réussie ». Les échecs n'ouvrent rien.
 */
export const successInterceptor: HttpInterceptorFn = (request, next) => {
  const path = request.url.startsWith(API_URL)
    ? request.url.slice(API_URL.length).split(/[?#]/)[0]
    : null;
  if (
    path === null ||
    !MUTATIONS.has(request.method) ||
    request.context.get(SKIP_SUCCESS_DIALOG) ||
    SILENT_PATHS.some((pattern) => pattern.test(path))
  ) {
    return next(request);
  }
  const dialog = inject(SuccessDialogService);
  return next(request).pipe(
    tap((event) => {
      if (event instanceof HttpResponse && event.ok) {
        dialog.show(successTextFor(request.method, request.url));
      }
    }),
  );
};
