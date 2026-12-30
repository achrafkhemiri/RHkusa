import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  effect,
  inject,
  OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { apiErrorMessage } from '../../core/http-error';
import { JobSheetsApiService, MyJobSheet } from '../../core/job-sheets/job-sheets-api.service';
import { FocusTargetDirective, FocusTargetService } from '../../shared/focus-target';
import { foldText, printSheet, richTextPlain } from '../../shared/rich-text/rich-text';
import { RichTextViewComponent } from '../../shared/rich-text/rich-text-view.component';

interface SheetEntry {
  sheet: MyJobSheet;
  /** Texte brut replié (sans accents, minuscules), pour la recherche. */
  text: string;
}

/**
 * Mes fiches fonctionnelles (lecture seule) : celles que les RH m'ont attribuées, avec la
 * recherche dans leur contenu et, si la fiche le permet, l'impression ou le PDF.
 */
@Component({
  selector: 'app-my-job-sheets',
  imports: [DatePipe, FocusTargetDirective, RichTextViewComponent],
  styleUrls: ['../../shared/page.scss', './my-job-sheets.component.scss'],
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Mon espace</p>
        <h1>Fiches fonctionnelles</h1>
        <p>
          Votre fiche de poste, vos missions, les règles et procédures à suivre. Elles sont tenues à
          jour par les ressources humaines.
        </p>
      </div>
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }

    @if (loading()) {
      <div class="loading-card" role="status">
        <span class="loading-dot"></span> Chargement de vos fiches…
      </div>
    } @else if (!entries().length) {
      <div class="content-card empty-state">Aucune fiche ne vous est attribuée pour l’instant.</div>
    } @else {
      <div class="reader-layout" [class.has-selection]="selected()">
        <aside class="content-card sheet-index" aria-label="Mes fiches">
          <label class="index-search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="search"
              placeholder="Rechercher dans mes fiches…"
              aria-label="Rechercher dans mes fiches"
              [value]="query()"
              (input)="setQuery($any($event.target).value)"
            />
          </label>
          @for (group of groups(); track group.name) {
            <p class="index-category">{{ group.name }}</p>
            <ul class="index-list">
              @for (entry of group.entries; track entry.sheet.id) {
                <li [appFocusTarget]="entry.sheet.id">
                  <button
                    type="button"
                    class="index-item"
                    [class.is-active]="selected()?.id === entry.sheet.id"
                    [attr.aria-current]="selected()?.id === entry.sheet.id ? 'true' : null"
                    (click)="select(entry.sheet.id)"
                  >
                    <strong>{{ entry.sheet.title }}</strong>
                    <small>
                      @if (query() && hits(entry) > 0) {
                        {{ hits(entry) }} résultat{{ hits(entry) > 1 ? 's' : '' }}
                      } @else {
                        Mise à jour le {{ entry.sheet.updatedAt | date: 'dd/MM/yyyy' }}
                      }
                    </small>
                  </button>
                </li>
              }
            </ul>
          } @empty {
            <p class="empty-state">Aucune fiche ne contient « {{ query() }} ».</p>
          }
        </aside>

        @if (selected(); as sheet) {
          <article
            class="content-card sheet-reader"
            [class.is-protected]="!sheet.allowDownload"
            aria-labelledby="sheet-reader-title"
          >
            <header class="reader-heading">
              <button
                type="button"
                class="button button-secondary reader-back"
                (click)="selectedId.set(null)"
              >
                ← Mes fiches
              </button>
              <div class="reader-title">
                <p class="reader-kicker">{{ sheet.category.name }} · {{ sheet.code }}</p>
                <h2 id="sheet-reader-title">{{ sheet.title }}</h2>
                @if (sheet.summary) {
                  <p class="reader-summary">{{ sheet.summary }}</p>
                }
                <p class="reader-meta">
                  Version {{ sheet.version }} · mise à jour le
                  {{ sheet.updatedAt | date: 'dd/MM/yyyy' }} · attribuée le
                  {{ sheet.assignedAt | date: 'dd/MM/yyyy' }}
                </p>
              </div>
              @if (sheet.allowDownload) {
                <button type="button" class="button button-primary" (click)="print(sheet)">
                  Imprimer / PDF
                </button>
              }
            </header>

            <div class="reader-search" role="search">
              <input
                type="search"
                placeholder="Rechercher dans cette fiche…"
                aria-label="Rechercher dans cette fiche"
                [value]="query()"
                (input)="setQuery($any($event.target).value)"
                (keydown.enter)="nextMatch($any($event).shiftKey ? -1 : 1)"
              />
              @if (query()) {
                <span class="match-count" aria-live="polite">{{
                  matchCount() ? matchIndex() + 1 + ' / ' + matchCount() : 'Aucun résultat'
                }}</span>
                <button
                  type="button"
                  class="action-icon"
                  aria-label="Résultat précédent"
                  [disabled]="!matchCount()"
                  (click)="nextMatch(-1)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
                </button>
                <button
                  type="button"
                  class="action-icon"
                  aria-label="Résultat suivant"
                  [disabled]="!matchCount()"
                  (click)="nextMatch(1)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </button>
              }
            </div>

            <app-rich-text-view [html]="sheet.contentHtml" [query]="query()" />
            <p class="print-blocked">L’impression de cette fiche n’est pas autorisée.</p>
          </article>
        } @else {
          <div class="content-card reader-placeholder">Choisissez une fiche pour la lire.</div>
        }
      </div>
    }
  `,
})
export class MyJobSheetsComponent implements OnInit {
  private readonly api = inject(JobSheetsApiService);
  private readonly focus = inject(FocusTargetService);
  private readonly view = viewChild(RichTextViewComponent);

  readonly loading = signal(true);
  readonly error = signal('');
  readonly entries = signal<SheetEntry[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly query = signal('');
  readonly matchIndex = signal(0);

  private readonly needle = computed(() => foldText(this.query().trim()));

  readonly visible = computed(() => {
    const needle = this.needle();
    return this.entries().filter(
      (entry) =>
        !needle || entry.text.includes(needle) || foldText(entry.sheet.title).includes(needle),
    );
  });

  readonly groups = computed(() => {
    const groups = new Map<string, SheetEntry[]>();
    for (const entry of this.visible()) {
      const name = entry.sheet.category.name;
      groups.set(name, [...(groups.get(name) ?? []), entry]);
    }
    return [...groups].map(([name, entries]) => ({ name, entries }));
  });

  readonly selected = computed(
    () => this.entries().find((entry) => entry.sheet.id === this.selectedId())?.sheet ?? null,
  );
  readonly matchCount = computed(() => this.view()?.matchCount() ?? 0);

  constructor() {
    // Une notification (?focus=) ouvre la fiche concernée.
    effect(() => {
      const id = this.focus.id();
      const entries = this.entries();
      if (id && entries.some((entry) => entry.sheet.id === id))
        untracked(() => this.selectedId.set(id));
    });
    // Nouvelle recherche ou nouvelle fiche : première occurrence.
    effect(() => {
      this.matchCount();
      this.selectedId();
      untracked(() => {
        this.matchIndex.set(0);
        if (this.matchCount()) setTimeout(() => this.view()?.showMatch(0));
      });
    });
  }

  ngOnInit(): void {
    this.api.mine().subscribe({
      next: (sheets) => {
        this.entries.set(
          sheets.map((sheet) => ({ sheet, text: foldText(richTextPlain(sheet.contentHtml)) })),
        );
        this.loading.set(false);
        // Sur grand écran, la première fiche s'ouvre directement.
        if (
          !this.selectedId() &&
          sheets.length &&
          window.matchMedia('(min-width: 900px)').matches
        ) {
          this.selectedId.set(sheets[0].id);
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Vos fiches n’ont pas pu être chargées.'));
      },
    });
  }

  select(id: string): void {
    this.selectedId.set(id);
  }

  setQuery(value: string): void {
    this.query.set(value);
    // La fiche ouverte ne contient plus la recherche : la première qui la contient s'ouvre.
    const visible = this.visible();
    if (
      value.trim() &&
      visible.length &&
      !visible.some((entry) => entry.sheet.id === this.selectedId())
    ) {
      this.selectedId.set(visible[0].sheet.id);
    }
  }

  /** Nombre d'occurrences dans une fiche (liste de gauche). */
  hits(entry: SheetEntry): number {
    const needle = this.needle();
    if (!needle) return 0;
    let count = 0;
    for (
      let index = entry.text.indexOf(needle);
      index >= 0;
      index = entry.text.indexOf(needle, index + needle.length)
    ) {
      count++;
    }
    return count;
  }

  nextMatch(step: 1 | -1): void {
    const count = this.matchCount();
    if (!count) return;
    const index = (this.matchIndex() + step + count) % count;
    this.matchIndex.set(index);
    this.view()?.showMatch(index);
  }

  print(sheet: MyJobSheet): void {
    if (sheet.allowDownload) printSheet(sheet);
  }
}
