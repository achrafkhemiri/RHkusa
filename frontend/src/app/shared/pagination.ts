import { Component, computed, input, linkedSignal, signal, Signal, untracked, WritableSignal } from '@angular/core';

/** Nombre de lignes par page proposé à l'utilisateur. */
export const PAGE_SIZE_OPTIONS = [5, 10, 15] as const;
/** Nombre de lignes par page à l'ouverture. */
export const DEFAULT_PAGE_SIZE = 10;

export interface Pager<T> {
  /** Lignes de la page affichée. */
  readonly items: Signal<T[]>;
  /** Page affichée (1 à pageCount), revient à 1 quand la liste change (filtre, recherche…). */
  readonly page: WritableSignal<number>;
  readonly current: Signal<number>;
  readonly pageCount: Signal<number>;
  readonly total: Signal<number>;
  /** Lignes par page (5, 10 ou 15), modifiable depuis la barre. */
  readonly size: WritableSignal<number>;
  /** Numéro de la première et de la dernière ligne affichées. */
  readonly from: Signal<number>;
  readonly to: Signal<number>;
  /**
   * Affiche la page qui contient la première ligne correspondante ; faux si la liste ne la
   * contient pas (notification : aller à l'élément concerné).
   */
  reveal(match: (item: T) => boolean): boolean;
}

/**
 * Découpe une liste en pages, côté écran :
 * `readonly rowsPager = pager(this.rows)` puis `@for (row of rowsPager.items(); …)`.
 */
export function pager<T>(source: () => T[], initialSize = DEFAULT_PAGE_SIZE): Pager<T> {
  const size = signal(initialSize);
  // Revient à la page 1 quand la liste ou le nombre de lignes par page change.
  const page = linkedSignal<[T[], number], number>({ source: () => [source(), size()], computation: () => 1 });
  const total = computed(() => source().length);
  const pageCount = computed(() => Math.max(1, Math.ceil(total() / size())));
  const current = computed(() => Math.min(Math.max(page(), 1), pageCount()));
  const items = computed(() => source().slice((current() - 1) * size(), current() * size()));
  const from = computed(() => (total() ? (current() - 1) * size() + 1 : 0));
  const to = computed(() => Math.min(current() * size(), total()));
  const reveal = (match: (item: T) => boolean): boolean => {
    const index = source().findIndex(match);
    if (index < 0) return false;
    untracked(() => {
      // Lecture d'abord : une liste qui vient de changer ne ramène plus à la page 1 ensuite.
      page();
      page.set(Math.floor(index / size()) + 1);
    });
    return true;
  };
  return { items, page, current, pageCount, total, size, from, to, reveal };
}

/** Barre de pagination sous un tableau ; masquée quand la liste tient dans la plus petite taille (5 lignes). */
@Component({
  selector: 'app-paginator',
  template: `
    @if (pager().total() > minSize) {
      <nav class="paginator" [attr.aria-label]="'Pages : ' + label()">
        <div class="paginator-info">
          <label class="paginator-size">
            Afficher
            <select [value]="pager().size()" (change)="setSize($event)" aria-label="Lignes par page">
              @for (option of sizes; track option) {
                <option [value]="option" [selected]="option === pager().size()">{{ option }}</option>
              }
            </select>
          </label>
          <span class="paginator-range">
            <strong>{{ pager().from() }}–{{ pager().to() }}</strong> sur <strong>{{ pager().total() }}</strong> {{ label() }}
          </span>
        </div>
        @if (pager().pageCount() > 1) {
        <div class="paginator-pages">
          <button type="button" (click)="go(pager().current() - 1)" [disabled]="pager().current() === 1" aria-label="Page précédente">‹</button>
          @for (item of pages(); track $index) {
            @if (item === null) {
              <span class="paginator-gap" aria-hidden="true">…</span>
            } @else {
              <button
                type="button"
                [class.is-active]="item === pager().current()"
                [attr.aria-current]="item === pager().current() ? 'page' : null"
                (click)="go(item)"
              >
                {{ item }}
              </button>
            }
          }
          <button type="button" (click)="go(pager().current() + 1)" [disabled]="pager().current() === pager().pageCount()" aria-label="Page suivante">›</button>
        </div>
        }
      </nav>
    }
  `,
  styles: `
    .paginator {
      align-items: center;
      border-top: 1px solid var(--border, #edf0f5);
      color: var(--text-3, #6b7891);
      display: flex;
      flex-wrap: wrap;
      font-size: 0.8rem;
      gap: 0.75rem;
      justify-content: space-between;
      padding: 0.8rem 1rem;
    }
    .paginator strong {
      color: var(--text, #1d2b49);
    }
    .paginator-info {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
    }
    .paginator-size {
      align-items: center;
      display: inline-flex;
      gap: 0.4rem;
    }
    .paginator-size select {
      background: var(--surface, #fff);
      border: 1px solid var(--border, #e1e6ef);
      border-radius: 0.5rem;
      color: var(--text, #1d2b49);
      cursor: pointer;
      font: inherit;
      font-weight: 600;
      min-height: 2rem;
      padding: 0 0.4rem;
    }
    .paginator-size select:focus {
      border-color: var(--accent, #4f46e5);
      outline: none;
    }
    .paginator-pages {
      align-items: center;
      display: flex;
      gap: 0.3rem;
    }
    .paginator-pages button {
      background: var(--surface, #fff);
      border: 1px solid var(--border, #e1e6ef);
      border-radius: 0.5rem;
      color: var(--text-2, #3b4862);
      cursor: pointer;
      font: inherit;
      font-weight: 600;
      min-height: 2rem;
      min-width: 2rem;
      padding: 0 0.5rem;
    }
    .paginator-pages button:hover:not(:disabled) {
      border-color: var(--accent-line, #b9c8f6);
      color: var(--accent-text, #3b4fd0);
    }
    .paginator-pages button.is-active {
      background: var(--accent, #4f46e5);
      border-color: var(--accent, #4f46e5);
      color: #fff;
    }
    .paginator-pages button:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }
    .paginator-gap {
      padding: 0 0.2rem;
    }
  `,
})
export class PaginatorComponent {
  readonly pager = input.required<Pager<unknown>>();
  /** Ce qui est compté, ex. « employés ». */
  readonly label = input('lignes');
  readonly sizes = PAGE_SIZE_OPTIONS;
  readonly minSize = Math.min(...PAGE_SIZE_OPTIONS);

  /** Pages à afficher : la première, la dernière et celles autour de la page courante. */
  readonly pages = computed<(number | null)[]>(() => {
    const count = this.pager().pageCount();
    const current = this.pager().current();
    const wanted = new Set([1, count, current - 1, current, current + 1]);
    const list: (number | null)[] = [];
    for (let page = 1; page <= count; page++) {
      if (!wanted.has(page)) continue;
      if (list.length && (list[list.length - 1] as number) < page - 1) list.push(null);
      list.push(page);
    }
    return list;
  });

  setSize(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (PAGE_SIZE_OPTIONS.some((option) => option === value)) this.pager().size.set(value);
  }

  go(page: number): void {
    const pager = this.pager();
    pager.page.set(Math.min(Math.max(page, 1), pager.pageCount()));
  }
}
