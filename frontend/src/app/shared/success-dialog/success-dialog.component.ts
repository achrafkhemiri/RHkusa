import { Component, effect, ElementRef, inject, viewChild } from '@angular/core';
import { AppLogoComponent } from '../app-logo/app-logo.component';
import { SUCCESS_DIALOG_DURATION_MS, SuccessDialogService } from './success-dialog.service';

/** Fenêtre de confirmation de succès, avec le logo ; fermeture automatique au bout de 2 s. */
@Component({
  selector: 'app-success-dialog',
  imports: [AppLogoComponent],
  templateUrl: './success-dialog.component.html',
  styleUrl: './success-dialog.component.scss',
})
export class SuccessDialogComponent {
  readonly service = inject(SuccessDialogService);
  readonly duration = `${SUCCESS_DIALOG_DURATION_MS}ms`;
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (!element) return;
      const notice = this.service.current();
      if (notice && !element.open) {
        element.showModal();
        queueMicrotask(() => element.querySelector<HTMLElement>('.success-close')?.focus());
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
