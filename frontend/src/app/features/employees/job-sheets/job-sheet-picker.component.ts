import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, model, signal } from '@angular/core';
import {
  JobSheet,
  rankActiveSheets,
  SheetTarget,
  suggestionReasons,
} from '../../../core/job-sheets/job-sheets-api.service';
import { foldText } from '../../../shared/rich-text/rich-text';

/**
 * Choix de fiches fonctionnelles actives (plusieurs) : les fiches suggérées d'après le poste,
 * le département ou la fonction d'abord, puis les autres par catégorie.
 */
@Component({
  selector: 'app-job-sheet-picker',
  styleUrl: './job-sheet-picker.component.scss',
  template: `
    <div class="picker">
      <div class="picker-bar">
        <input
          type="search"
          class="picker-search"
          placeholder="Rechercher une fiche…"
          aria-label="Rechercher une fiche"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
        />
        <span class="picker-count" aria-live="polite"
          >{{ selected().length }} sélectionnée{{ selected().length > 1 ? 's' : '' }}</span
        >
        @if (suggested().length) {
          <button
            type="button"
            class="picker-link"
            (click)="selectSuggestions()"
            [disabled]="allSuggestedSelected()"
          >
            Sélectionner les suggestions
          </button>
        }
        @if (selected().length) {
          <button type="button" class="picker-link" (click)="selected.set([])">
            Tout désélectionner
          </button>
        }
      </div>

      @if (!available().length) {
        <p class="picker-empty">
          Aucune fiche active. Créez-en dans Configuration › Fiches fonctionnelles.
        </p>
      } @else {
        @if (suggested().length) {
          <p class="picker-group">Suggérées pour ce profil</p>
          <ul class="picker-list">
            @for (sheet of suggested(); track sheet.id) {
              <ng-container *ngTemplateOutlet="row; context: { $implicit: sheet }" />
            }
          </ul>
        }
        @for (group of others(); track group.name) {
          <p class="picker-group">{{ group.name }}</p>
          <ul class="picker-list">
            @for (sheet of group.sheets; track sheet.id) {
              <ng-container *ngTemplateOutlet="row; context: { $implicit: sheet }" />
            }
          </ul>
        }
        @if (!suggested().length && !others().length) {
          <p class="picker-empty">Aucune fiche ne correspond à « {{ query() }} ».</p>
        }
      }
    </div>

    <ng-template #row let-sheet>
      <li>
        <label class="picker-item" [class.is-checked]="isSelected(sheet.id)">
          <input type="checkbox" [checked]="isSelected(sheet.id)" (change)="toggle(sheet.id)" />
          <span class="picker-text">
            <strong>{{ sheet.title }}</strong>
            <small
              >{{ sheet.code }} · {{ sheet.category.name }}
              @if (sheet.summary) {
                · {{ sheet.summary }}
              }
            </small>
          </span>
          @for (reason of reasons(sheet); track reason) {
            <span class="picker-reason">{{ reason }}</span>
          }
        </label>
      </li>
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
})
export class JobSheetPickerComponent {
  readonly sheets = input<readonly JobSheet[]>([]);
  readonly target = input<SheetTarget>({});
  /** Fiches déjà attribuées : non proposées. */
  readonly exclude = input<readonly string[]>([]);
  readonly selected = model<string[]>([]);

  readonly query = signal('');

  readonly available = computed(() => {
    const excluded = this.exclude();
    return rankActiveSheets(this.sheets(), this.target()).filter(
      (sheet) => !excluded.includes(sheet.id),
    );
  });

  private readonly matching = computed(() => {
    const needle = foldText(this.query().trim());
    return this.available().filter(
      (sheet) =>
        !needle ||
        foldText(
          `${sheet.title} ${sheet.code} ${sheet.category.name} ${sheet.summary ?? ''}`,
        ).includes(needle),
    );
  });

  readonly suggested = computed(() =>
    this.matching().filter((sheet) => this.reasons(sheet).length),
  );

  readonly others = computed(() => {
    const groups = new Map<string, JobSheet[]>();
    for (const sheet of this.matching()) {
      if (this.reasons(sheet).length) continue;
      groups.set(sheet.category.name, [...(groups.get(sheet.category.name) ?? []), sheet]);
    }
    return [...groups]
      .sort(([a], [b]) => a.localeCompare(b, 'fr'))
      .map(([name, sheets]) => ({ name, sheets }));
  });

  readonly allSuggestedSelected = computed(() =>
    this.suggested().every((sheet) => this.selected().includes(sheet.id)),
  );

  reasons(sheet: JobSheet): string[] {
    return suggestionReasons(sheet, this.target()).map((reason) => `Même ${reason}`);
  }

  isSelected(id: string): boolean {
    return this.selected().includes(id);
  }

  toggle(id: string): void {
    this.selected.update((ids) =>
      ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id],
    );
  }

  selectSuggestions(): void {
    this.selected.update((ids) => [
      ...new Set([...ids, ...this.suggested().map((sheet) => sheet.id)]),
    ]);
  }
}
