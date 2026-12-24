import { Injectable, signal } from '@angular/core';

/** Ton de la fenêtre : danger (suppression…), warning (action irréversible), primary (simple validation). */
export type ConfirmTone = 'danger' | 'warning' | 'primary';

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** Lignes de rappel affichées dans un encadré (ex. Fiche : E-12). */
  details?: { label: string; value: string }[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
}

export interface AskOptions extends ConfirmOptions {
  /** Libellé du champ de saisie (motif…). */
  inputLabel: string;
  placeholder?: string;
  /** Le champ doit être rempli pour confirmer. */
  required?: boolean;
  maxLength?: number;
}

export interface ConfirmRequest extends ConfirmOptions {
  input?: Omit<AskOptions, keyof ConfirmOptions>;
  resolve: (value: string | null) => void;
}

/**
 * Remplace window.confirm / window.prompt par une fenêtre modale de l'application.
 * Une seule fenêtre à la fois : la fenêtre <app-confirm-dialog> est posée une fois dans app.html.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmDialogService {
  readonly current = signal<ConfirmRequest | null>(null);

  /** Résout true si l'utilisateur confirme, false s'il annule (bouton, Échap ou clic à côté). */
  confirm(options: ConfirmOptions): Promise<boolean> {
    return this.open(options).then((value) => value !== null);
  }

  /** Résout le texte saisi (éventuellement vide), ou null si l'utilisateur annule. */
  ask(options: AskOptions): Promise<string | null> {
    const { inputLabel, placeholder, required, maxLength, ...rest } = options;
    return this.open(rest, { inputLabel, placeholder, required, maxLength });
  }

  /** Appelé par la fenêtre une fois la réponse connue. */
  settle(value: string | null): void {
    const request = this.current();
    if (!request) return;
    this.current.set(null);
    request.resolve(value);
  }

  private open(options: ConfirmOptions, input?: ConfirmRequest['input']): Promise<string | null> {
    // Une fenêtre déjà ouverte est considérée comme annulée.
    this.settle(null);
    return new Promise((resolve) => this.current.set({ ...options, input, resolve }));
  }
}
