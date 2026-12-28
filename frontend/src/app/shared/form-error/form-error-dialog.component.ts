import { Component, effect, ElementRef, inject, viewChild } from '@angular/core';
import { FormErrorService } from './form-error.service';

/** Fenêtre d'erreur de validation ; sa fermeture amène sur le champ à corriger. */
@Component({
  selector: 'app-form-error-dialog',
  templateUrl: './form-error-dialog.component.html',
  styleUrl: './form-error-dialog.component.scss',
})
export class FormErrorDialogComponent {
  readonly service = inject(FormErrorService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (!element) return;
      const notice = this.service.current();
      if (notice && !element.open) {
        element.showModal();
        queueMicrotask(() => element.querySelector<HTMLElement>('.form-error-close')?.focus());
      } else if (!notice && element.open) {
        element.close();
      }
    });
  }

  close(): void {
    this.service.close();
  }

  /** Échap ou fermeture native. */
  onClose(): void {
    if (this.service.current()) this.close();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === this.dialog()?.nativeElement) this.close();
  }
}
