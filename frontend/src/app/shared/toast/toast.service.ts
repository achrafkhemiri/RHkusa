import { Injectable, signal } from '@angular/core';

/**
 * Nature de l'opération réussie : une création l'emporte sur les opérations qui la suivent,
 * une modification sur les suppressions qui l'accompagnent (photo retirée…).
 */
export type ToastKind = 'create' | 'update' | 'delete' | 'action';

export interface Toast {
  /** Identifiant stable de la notification. */
  id: number;
  /** Change à chaque nouvel enregistrement fusionné : relance la barre de progression. */
  version: number;
  kind: ToastKind;
  title: string;
  message: string;
  /** Animation de sortie en cours. */
  leaving: boolean;
}

export interface ToastInput {
  kind?: ToastKind;
  title?: string;
  message?: string;
}

/** Durée d'affichage avant disparition automatique. */
export const TOAST_DURATION_MS = 2_000;
/** Durée de l'animation de sortie. */
export const TOAST_EXIT_MS = 260;
/** Notifications visibles en même temps, au plus. */
export const TOAST_MAX = 4;

/** Message de confirmation par défaut, selon l'opération. */
export const TOAST_MESSAGES: Record<ToastKind, string> = {
  create: 'L’élément a été créé avec succès.',
  update: 'Les modifications ont été enregistrées.',
  delete: 'L’élément a été supprimé avec succès.',
  action: 'L’opération a été effectuée avec succès.',
};

export const TOAST_TITLES: Record<ToastKind, string> = {
  create: 'Création réussie',
  update: 'Modification réussie',
  delete: 'Suppression réussie',
  action: 'Opération réussie',
};

/**
 * Notifications flottantes (toasts) en haut à droite, après chaque création, modification ou
 * suppression réussie. Chacune disparaît seule au bout de 2 s, sans bloquer l'application.
 * La pile <app-toast-stack> est posée une fois dans app.html.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private sequence = 0;

  show(input: ToastInput = {}): void {
    const kind = input.kind ?? 'action';
    const last = this.toasts()
      .filter((toast) => !toast.leaving)
      .at(-1);
    // Plusieurs enregistrements d'un même formulaire (fiche puis contrat, photo…) : une
    // seule notification, qui garde le titre de la création.
    const merge =
      last &&
      ((last.kind === 'create' && kind !== 'create') ||
        (last.kind === 'update' && kind === 'delete'));
    if (merge) {
      this.patch(last.id, { version: ++this.sequence });
      this.schedule(last.id, TOAST_DURATION_MS, () => this.dismiss(last.id));
      return;
    }

    const toast: Toast = {
      id: ++this.sequence,
      version: this.sequence,
      kind,
      title: input.title ?? TOAST_TITLES[kind],
      message: input.message ?? TOAST_MESSAGES[kind],
      leaving: false,
    };
    this.toasts.update((list) => [...list, toast]);
    this.schedule(toast.id, TOAST_DURATION_MS, () => this.dismiss(toast.id));

    const visible = this.toasts().filter((item) => !item.leaving);
    for (const extra of visible.slice(0, Math.max(0, visible.length - TOAST_MAX))) {
      this.dismiss(extra.id);
    }
  }

  /** Lance l'animation de sortie, puis retire la notification. */
  dismiss(id: number): void {
    const toast = this.toasts().find((item) => item.id === id);
    if (!toast || toast.leaving) return;
    this.patch(id, { leaving: true });
    this.schedule(id, TOAST_EXIT_MS, () => this.remove(id));
  }

  /** Retire tout, sans animation. */
  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.toasts.set([]);
  }

  private remove(id: number): void {
    this.timers.delete(id);
    this.toasts.update((list) => list.filter((item) => item.id !== id));
  }

  private patch(id: number, changes: Partial<Toast>): void {
    this.toasts.update((list) =>
      list.map((item) => (item.id === id ? { ...item, ...changes } : item)),
    );
  }

  private schedule(id: number, delay: number, run: () => void): void {
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(run, delay));
  }
}
