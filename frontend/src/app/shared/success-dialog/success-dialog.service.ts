import { Injectable, signal } from '@angular/core';

/**
 * Nature de l'opération réussie : une création l'emporte sur les opérations qui la suivent,
 * une modification sur les suppressions qui l'accompagnent (photo retirée…).
 */
export type SuccessKind = 'create' | 'update' | 'delete' | 'action';

export interface SuccessNotice {
  /** Change à chaque affichage : relance le compte à rebours. */
  id: number;
  kind: SuccessKind;
  title: string;
  message: string;
}

/** Durée d'affichage avant fermeture automatique. */
export const SUCCESS_DIALOG_DURATION_MS = 2_000;

export const DEFAULT_SUCCESS_MESSAGE = 'L’opération a été effectuée avec succès.';

/**
 * Fenêtre « Opération réussie » affichée après chaque création, modification ou suppression.
 * Elle se ferme seule au bout de 2 s. La fenêtre <app-success-dialog> est posée une fois
 * dans app.html.
 */
@Injectable({ providedIn: 'root' })
export class SuccessDialogService {
  readonly current = signal<SuccessNotice | null>(null);
  private timer?: ReturnType<typeof setTimeout>;
  private sequence = 0;

  show(notice: { kind?: SuccessKind; title?: string; message?: string } = {}): void {
    const kind = notice.kind ?? 'action';
    const open = this.current();
    // Plusieurs enregistrements d'un même formulaire (fiche puis contrat, photo…) : une
    // seule fenêtre, qui garde le titre de la création.
    const keep =
      (open?.kind === 'create' && kind !== 'create') ||
      (open?.kind === 'update' && kind === 'delete');
    this.current.set({
      id: ++this.sequence,
      kind: keep ? open.kind : kind,
      title: keep ? open.title : (notice.title ?? 'Opération réussie'),
      message: keep ? open.message : (notice.message ?? DEFAULT_SUCCESS_MESSAGE),
    });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.close(), SUCCESS_DIALOG_DURATION_MS);
  }

  close(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.current.set(null);
  }
}
