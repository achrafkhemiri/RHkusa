import { Component, effect, ElementRef, inject, viewChild } from '@angular/core';
import { TOAST_DURATION_MS, TOAST_EXIT_MS, ToastService } from './toast.service';

/**
 * Pile de notifications flottantes, en haut à droite. Elle est affichée dans la couche
 * supérieure du navigateur (popover) pour rester visible au-dessus des fenêtres ouvertes,
 * sans fond ni blocage : le reste de l'application reste utilisable.
 */
@Component({
  selector: 'app-toast-stack',
  templateUrl: './toast-stack.component.html',
  styleUrl: './toast-stack.component.scss',
})
export class ToastStackComponent {
  readonly service = inject(ToastService);
  readonly duration = `${TOAST_DURATION_MS}ms`;
  readonly exit = `${TOAST_EXIT_MS}ms`;
  private readonly stack = viewChild<ElementRef<HTMLElement>>('stack');
  private shownCount = 0;

  constructor() {
    effect(() => {
      const element = this.stack()?.nativeElement;
      const toasts = this.service.toasts();
      if (!element || typeof element.showPopover !== 'function') return;
      const open = element.matches(':popover-open');
      if (!toasts.length) {
        if (open) element.hidePopover();
        this.shownCount = 0;
        return;
      }
      // Une nouvelle notification repasse au premier plan, au-dessus d'une fenêtre
      // ouverte entre-temps.
      if (open && toasts.length > this.shownCount) element.hidePopover();
      if (!element.matches(':popover-open')) element.showPopover();
      this.shownCount = toasts.length;
    });
  }
}
