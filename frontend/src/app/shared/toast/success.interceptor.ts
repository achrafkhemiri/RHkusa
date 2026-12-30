import { HttpContextToken, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { tap } from 'rxjs';
import { API_URL } from '../../core/api';
import { ToastInput, ToastService } from './toast.service';

/** À poser sur une requête qui ne doit pas afficher de notification de succès. */
export const SKIP_SUCCESS_TOAST = new HttpContextToken<boolean>(() => false);

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Requêtes techniques, sans création ni modification visible par l'utilisateur. */
const SILENT_PATHS = [/^\/auth\/(login|refresh|logout)$/, /^\/notifications(\/|$)/];

type SuccessText = Required<Pick<ToastInput, 'kind' | 'title'>> & Pick<ToastInput, 'message'>;

/** Titre et message de la notification selon l'opération, d'après la méthode et l'adresse. */
export function successTextFor(method: string, url: string): SuccessText {
  const path = url.slice(API_URL.length).split(/[?#]/)[0];
  const last = path.split('/').filter(Boolean).pop() ?? '';
  if (method === 'DELETE') return deleteTextFor(path, last);
  const byAction: Record<string, SuccessText> = {
    decision: {
      kind: 'action',
      title: 'Décision enregistrée',
      message: 'La décision a été enregistrée et transmise.',
    },
    cancel: {
      kind: 'action',
      title: 'Annulation enregistrée',
      message: 'L’annulation a bien été prise en compte.',
    },
    archive: { kind: 'action', title: 'Archivage effectué', message: 'L’élément a été archivé.' },
    restore: {
      kind: 'action',
      title: 'Restauration effectuée',
      message: 'L’élément a été restauré.',
    },
    calculate: {
      kind: 'action',
      title: 'Calcul effectué',
      message: 'Le calcul a été effectué avec succès.',
    },
    validate: {
      kind: 'action',
      title: 'Validation effectuée',
      message: 'La validation a bien été enregistrée.',
    },
    post: { kind: 'action', title: 'Écriture validée', message: 'L’écriture a été validée.' },
    'reset-password': {
      kind: 'action',
      title: 'Mot de passe réinitialisé',
      message: 'Le nouveau mot de passe est actif.',
    },
    'change-password': {
      kind: 'update',
      title: 'Mot de passe modifié',
      message: 'Votre nouveau mot de passe est enregistré.',
    },
    reset: {
      kind: 'update',
      title: 'Configuration rétablie',
      message: 'Les valeurs par défaut ont été rétablies.',
    },
    'expiry-reminders': {
      kind: 'action',
      title: 'Rappel envoyé',
      message: 'Le rappel a été envoyé.',
    },
    'self-enroll': {
      kind: 'create',
      title: 'Inscription effectuée',
      message: 'L’inscription a été enregistrée.',
    },
    enrollments: {
      kind: 'create',
      title: 'Inscription effectuée',
      message: 'L’inscription a été enregistrée.',
    },
    duplicate: {
      kind: 'create',
      title: 'Copie créée',
      message: 'Une copie en brouillon a été créée.',
    },
    'enroll-audience': {
      kind: 'create',
      title: 'Inscription effectuée',
      message: 'Les inscriptions ont été enregistrées.',
    },
    generate: {
      kind: 'create',
      title: 'Document généré',
      message: 'Le document a été généré avec succès.',
    },
    logo: { kind: 'update', title: 'Logo enregistré', message: 'Le nouveau logo est enregistré.' },
    photo: {
      kind: 'update',
      title: 'Photo enregistrée',
      message: 'La nouvelle photo est enregistrée.',
    },
    documents: {
      kind: 'create',
      title: 'Document ajouté',
      message: 'Le document a été ajouté avec succès.',
    },
    'follow-up': {
      kind: 'update',
      title: 'Suivi enregistré',
      message: 'Le suivi a été mis à jour.',
    },
  };
  return (
    byAction[last] ??
    (method === 'POST'
      ? { kind: 'create', title: 'Création réussie' }
      : { kind: 'update', title: 'Modification réussie' })
  );
}

/** Titre et message après une suppression. */
function deleteTextFor(path: string, last: string): SuccessText {
  const byAction: Record<string, SuccessText> = {
    photo: { kind: 'delete', title: 'Photo retirée', message: 'La photo a été retirée.' },
    logo: { kind: 'delete', title: 'Logo retiré', message: 'Le logo a été retiré.' },
  };
  if (/^\/configuration\/project-rules\//.test(path)) {
    return {
      kind: 'delete',
      title: 'Configuration rétablie',
      message: 'La configuration par défaut s’applique de nouveau.',
    };
  }
  return byAction[last] ?? { kind: 'delete', title: 'Suppression réussie' };
}

/**
 * Après chaque création, modification ou suppression réussie (POST, PUT, PATCH, DELETE vers
 * l'API), affiche une notification flottante en haut à droite. Les échecs n'affichent rien.
 */
export const successInterceptor: HttpInterceptorFn = (request, next) => {
  const path = request.url.startsWith(API_URL)
    ? request.url.slice(API_URL.length).split(/[?#]/)[0]
    : null;
  if (
    path === null ||
    !MUTATIONS.has(request.method) ||
    request.context.get(SKIP_SUCCESS_TOAST) ||
    SILENT_PATHS.some((pattern) => pattern.test(path))
  ) {
    return next(request);
  }
  const toasts = inject(ToastService);
  return next(request).pipe(
    tap((event) => {
      if (event instanceof HttpResponse && event.ok) {
        toasts.show(successTextFor(request.method, request.url));
      }
    }),
  );
};
