import { Component, ElementRef, effect, input, output, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';

/** Responsable actuel qui serait remplacé ou retiré. */
export interface OriginRoleHolder {
  id: string;
  name: string;
  /** Poste qu'il occupe, ex. « chef du département « Finance » ». */
  title: string;
}

/**
 * Alerte affichée avant de remplacer ou de retirer un directeur ou un chef qui n'a pas de
 * rôle d'origine : il perdrait toutes ses permissions en quittant le poste. On propose
 * d'ouvrir sa fiche (l'annuaire la met en surbrillance) pour lui attribuer un rôle
 * d'origine, ou de le désactiver, puis de recommencer.
 */
@Component({
  selector: 'app-origin-role-alert',
  imports: [RouterLink],
  styleUrls: ['../page.scss', '../confirm-dialog/confirm-dialog.component.scss'],
  styles: `
    .origin-link {
      color: var(--accent-text);
      font-size: 0.86rem;
      font-weight: 650;
    }
  `,
  template: `
    <dialog
      #dialog
      class="app-dialog confirm-dialog"
      aria-labelledby="origin-role-title"
      aria-describedby="origin-role-message"
      (close)="closed.emit()"
      (click)="onBackdropClick($event)"
    >
      @if (holder(); as current) {
        <div class="dialog-card confirm-card tone-warning">
          <div class="confirm-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path
                d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
              />
            </svg>
          </div>
          <h2 id="origin-role-title">Rôle d’origine manquant</h2>
          <p id="origin-role-message" class="confirm-message">
            {{ current.name }}, {{ current.title }}, n’a pas de rôle d’origine. S’il quitte ce
            poste, il n’aura plus aucune permission. Réglez d’abord sa fiche en lui attribuant un
            rôle d’origine, puis vous pourrez le changer.
          </p>
          <p class="confirm-message">
            Sinon, désactivez l’employé (statut « Inactif » sur sa fiche) : il n’aura plus d’accès
            et pourra alors être remplacé.
          </p>
          <a
            class="origin-link"
            routerLink="/employees"
            [queryParams]="{ focus: current.id }"
            (click)="close()"
          >
            Ouvrir la fiche de {{ current.name }} →
          </a>
          <footer class="dialog-footer">
            <button class="button button-primary confirm-cancel" type="button" (click)="close()">
              Compris
            </button>
          </footer>
        </div>
      }
    </dialog>
  `,
})
export class OriginRoleAlertComponent {
  readonly holder = input<OriginRoleHolder | null>(null);
  readonly closed = output<void>();
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (!element) return;
      if (this.holder() && !element.open) {
        element.showModal();
      } else if (!this.holder() && element.open) {
        element.close();
      }
    });
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === this.dialog()?.nativeElement) this.close();
  }
}

/**
 * Employé actif dont le compte n'a aucun rôle (les rôles de responsabilité ne sont jamais
 * attribués au compte). Un employé désactivé n'a plus de droits : il peut être remplacé.
 */
export function lacksOriginRole(
  employee: { status?: string; user?: { roles?: unknown[] } | null } | null | undefined,
): boolean {
  return (
    employee?.status === 'ACTIVE' &&
    Boolean(employee.user) &&
    (employee.user?.roles ?? []).length === 0
  );
}
