import { Component, effect, ElementRef, inject, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfirmDialogService } from './confirm-dialog.service';

/** Fenêtre modale de confirmation commune (suppression, validation, motif de refus…). */
@Component({
  selector: 'app-confirm-dialog',
  imports: [FormsModule],
  templateUrl: './confirm-dialog.component.html',
  styleUrls: ['../page.scss', './confirm-dialog.component.scss'],
})
export class ConfirmDialogComponent {
  readonly service = inject(ConfirmDialogService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');

  text = '';

  constructor() {
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (!element) return;
      const request = this.service.current();
      if (request && !element.open) {
        this.text = '';
        element.showModal();
        // Focus sur le champ s'il existe, sinon sur le bouton d'annulation (choix sûr par défaut).
        queueMicrotask(() => (this.field()?.nativeElement ?? element.querySelector<HTMLElement>('.confirm-cancel'))?.focus());
      } else if (!request && element.open) {
        element.close();
      }
    });
  }

  get blocked(): boolean {
    const request = this.service.current();
    return !!request?.input?.required && !this.text.trim();
  }

  confirm(): void {
    const request = this.service.current();
    if (!request || this.blocked) return;
    this.service.settle(request.input ? this.text.trim() : '');
  }

  cancel(): void {
    this.service.settle(null);
  }

  /** Échap ou fermeture native : vaut annulation. */
  onClose(): void {
    if (this.service.current()) this.cancel();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === this.dialog()?.nativeElement) this.cancel();
  }
}
