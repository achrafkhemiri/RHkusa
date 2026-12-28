import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import {
  APP_NOTICE_SELECTOR,
  fieldLabel,
  fieldMessage,
  guessField,
  invalidFields,
  revealField,
  visibleAlert,
  visibleFields,
} from './form-fields';

export interface FormErrorNotice {
  id: number;
  title: string;
  message: string;
  /** Libellé du champ à corriger, s'il est connu. */
  fieldLabel: string | null;
}

/** Durée pendant laquelle un clic ou un envoi désigne le formulaire en cours. */
const CONTEXT_MS = 15_000;
/** Délai laissé au formulaire pour afficher son message et marquer ses champs. */
const SETTLE_MS = 150;

/**
 * Fenêtre « erreur de validation » commune à tous les formulaires. Elle s'ouvre :
 * - à l'envoi d'un formulaire qui contient des champs invalides ;
 * - quand le serveur refuse un enregistrement (400, 409, 422 : valeur déjà utilisée…) ;
 * - sur demande d'une page (contrôle d'unicité d'une étape).
 * À sa fermeture, la page défile jusqu'au champ concerné, qui est mis en surbrillance.
 */
@Injectable({ providedIn: 'root' })
export class FormErrorService {
  readonly current = signal<FormErrorNotice | null>(null);
  private readonly document = inject(DOCUMENT);
  private field: HTMLElement | null = null;
  private context: { root: Element; at: number } | null = null;
  private sequence = 0;

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    // Formulaire ou fenêtre où l'utilisateur vient d'agir (bouton « Enregistrer », « Suivant »…).
    this.document.addEventListener('click', (event) => this.remember(event.target), true);
    // Après les gestionnaires du formulaire (ils marquent les champs invalides).
    this.document.addEventListener('submit', (event) => this.onSubmit(event));
  }

  /**
   * Premier champ invalide visible du formulaire en cours : ouvre la fenêtre et renvoie vrai ;
   * faux s'il n'y en a pas.
   */
  reportInvalid(
    options: {
      root?: Element | null;
      title?: string;
      message?: string;
      /** Ne retenir que ces champs (ceux affichés au moment de l'envoi). */
      among?: ReadonlySet<Element>;
    } = {},
  ): boolean {
    const root = options.root ?? this.contextRoot();
    if (!root) return false;
    const among = options.among;
    const fields = invalidFields(root).filter((field) => !among || among.has(field));
    if (!fields.length) return false;
    const field = fields[0];
    const label = fieldLabel(field);
    const detail =
      options.message ?? (fieldMessage(field) || 'Ce champ est obligatoire ou invalide.');
    const others = fields.length - 1;
    this.open({
      title: options.title ?? 'Champ à corriger',
      message: others
        ? `${detail} ${others === 1 ? 'Un autre champ est' : `${others} autres champs sont`} aussi à corriger.`
        : detail,
      field,
      label,
    });
    return true;
  }

  /** Enregistrement refusé par le serveur : message du formulaire (sinon celui du serveur) et champ concerné. */
  reportServerError(fallback: string): void {
    const root = this.contextRoot();
    // Action hors formulaire (bouton d'un tableau…) : la page affiche déjà son message.
    if (!root) return;
    setTimeout(() => {
      if (!root.isConnected) return;
      const message = visibleAlert(root) || fallback;
      const field = invalidFields(root)[0] ?? guessField(root, message);
      this.open({
        title: 'Enregistrement impossible',
        message,
        field,
        label: field ? fieldLabel(field) : null,
      });
    }, SETTLE_MS);
  }

  /** Ferme la fenêtre puis amène l'utilisateur sur le champ à corriger. */
  close(): void {
    const field = this.field;
    this.field = null;
    this.current.set(null);
    // Après la fermeture : la fenêtre native rend le focus à l'élément d'avant.
    if (field?.isConnected) setTimeout(() => revealField(field), 0);
  }

  private open(notice: {
    title: string;
    message: string;
    field: HTMLElement | null;
    label: string | null;
  }): void {
    this.field = notice.field;
    this.current.set({
      id: ++this.sequence,
      title: notice.title,
      message: notice.message,
      fieldLabel: notice.field ? notice.label : null,
    });
  }

  private remember(target: EventTarget | null): void {
    if (!(target instanceof Element) || target.closest(APP_NOTICE_SELECTOR)) return;
    const root = target.closest('form') ?? target.closest('dialog[open]');
    if (root) this.context = { root, at: Date.now() };
  }

  private onSubmit(event: Event): void {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.closest(APP_NOTICE_SELECTOR)) return;
    this.context = { root: form, at: Date.now() };
    // Champs affichés au moment de l'envoi : un assistant par étapes peut afficher l'étape
    // suivante entre-temps, et ses champs encore vides ne doivent pas être signalés.
    const among = new Set(visibleFields(form));
    // Laisse l'affichage marquer les champs touchés avant de les chercher.
    setTimeout(() => {
      if (form.isConnected && !this.current()) this.reportInvalid({ root: form, among });
    }, 50);
  }

  /** Formulaire où l'utilisateur vient d'agir, sinon la fenêtre ouverte au premier plan. */
  private contextRoot(): Element | null {
    const context = this.context;
    if (context && Date.now() - context.at < CONTEXT_MS && context.root.isConnected)
      return context.root;
    const dialogs = Array.from(this.document.querySelectorAll('dialog[open]')).filter(
      (dialog) => !dialog.matches(APP_NOTICE_SELECTOR),
    );
    return dialogs.at(-1) ?? null;
  }
}
