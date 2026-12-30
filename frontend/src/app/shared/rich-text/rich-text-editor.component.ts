import {
  afterNextRender,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  model,
  signal,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { plainTextToHtml, sanitizeRichText } from './rich-text';

interface ToolbarState {
  block: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strikeThrough: boolean;
  unorderedList: boolean;
  orderedList: boolean;
  align: 'left' | 'center' | 'right' | 'justify';
  inTable: boolean;
}

const EMPTY_STATE: ToolbarState = {
  block: 'p',
  bold: false,
  italic: false,
  underline: false,
  strikeThrough: false,
  unorderedList: false,
  orderedList: false,
  align: 'left',
  inTable: false,
};

export const BLOCK_FORMATS = [
  { value: 'p', label: 'Paragraphe' },
  { value: 'h1', label: 'Titre 1' },
  { value: 'h2', label: 'Titre 2' },
  { value: 'h3', label: 'Titre 3' },
  { value: 'h4', label: 'Titre 4' },
  { value: 'blockquote', label: 'Citation' },
  { value: 'pre', label: 'Texte à chasse fixe' },
];

export const FONT_FAMILIES = [
  { value: '', label: 'Police par défaut' },
  { value: 'Arial, sans-serif', label: 'Arial' },
  { value: 'Calibri, sans-serif', label: 'Calibri' },
  { value: 'Georgia, serif', label: 'Georgia' },
  { value: "'Times New Roman', serif", label: 'Times New Roman' },
  { value: 'Verdana, sans-serif', label: 'Verdana' },
  { value: "'Courier New', monospace", label: 'Courier New' },
];

export const FONT_SIZES = ['10px', '12px', '14px', '16px', '18px', '20px', '24px', '30px', '36px'];

/** Couleurs proposées (texte et surlignage) ; le sélecteur libre reste disponible. */
export const TEXT_COLORS = [
  '#0f172a',
  '#475569',
  '#b91c1c',
  '#c2410c',
  '#a16207',
  '#15803d',
  '#0e7490',
  '#1d4ed8',
  '#7e22ce',
  '#be185d',
];
export const HIGHLIGHT_COLORS = [
  '#fef08a',
  '#bbf7d0',
  '#bae6fd',
  '#fbcfe8',
  '#fed7aa',
  '#e9d5ff',
  '#e2e8f0',
];

const TABLE_SIZES = [
  [2, 2],
  [3, 3],
  [4, 3],
  [5, 4],
] as const;

/**
 * Éditeur de texte riche intégré (sans dépendance) : titres, paragraphes, listes, police,
 * taille, gras / italique / souligné, couleurs, surlignage, alignement, tableaux.
 * Le collage depuis Word, un PDF ou une page web garde la mise en forme, nettoyée.
 */
@Component({
  selector: 'app-rich-text-editor',
  styleUrls: ['./rich-content.scss', './rich-text-editor.component.scss'],
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="rte" [class.is-focused]="focused()">
      <div class="rte-toolbar" role="toolbar" [attr.aria-label]="'Mise en forme : ' + label()">
        <div class="rte-group">
          <button
            type="button"
            class="rte-button"
            title="Annuler (Ctrl+Z)"
            aria-label="Annuler"
            (mousedown)="$event.preventDefault()"
            (click)="exec('undo')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 14 4 9l5-5" />
              <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
            </svg>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Rétablir (Ctrl+Y)"
            aria-label="Rétablir"
            (mousedown)="$event.preventDefault()"
            (click)="exec('redo')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m15 14 5-5-5-5" />
              <path d="M20 9H9a5 5 0 0 0 0 10h3" />
            </svg>
          </button>
        </div>

        <div class="rte-group">
          <select
            class="rte-select rte-select-block"
            aria-label="Style du paragraphe"
            [value]="state().block"
            (change)="setBlock($any($event.target).value)"
          >
            @for (format of blockFormats; track format.value) {
              <option [value]="format.value">{{ format.label }}</option>
            }
          </select>
          <select class="rte-select" aria-label="Police" (change)="setFont($any($event.target))">
            @for (font of fontFamilies; track font.label) {
              <option [value]="font.value" [style.font-family]="font.value || null">
                {{ font.label }}
              </option>
            }
          </select>
          <select
            class="rte-select rte-select-size"
            aria-label="Taille du texte"
            (change)="setSize($any($event.target))"
          >
            <option value="">Taille</option>
            @for (size of fontSizes; track size) {
              <option [value]="size">{{ size.replace('px', '') }}</option>
            }
          </select>
        </div>

        <div class="rte-group">
          <button
            type="button"
            class="rte-button"
            title="Gras (Ctrl+B)"
            aria-label="Gras"
            [class.is-on]="state().bold"
            [attr.aria-pressed]="state().bold"
            (mousedown)="$event.preventDefault()"
            (click)="exec('bold')"
          >
            <b>G</b>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Italique (Ctrl+I)"
            aria-label="Italique"
            [class.is-on]="state().italic"
            [attr.aria-pressed]="state().italic"
            (mousedown)="$event.preventDefault()"
            (click)="exec('italic')"
          >
            <i>I</i>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Souligné (Ctrl+U)"
            aria-label="Souligné"
            [class.is-on]="state().underline"
            [attr.aria-pressed]="state().underline"
            (mousedown)="$event.preventDefault()"
            (click)="exec('underline')"
          >
            <u>S</u>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Barré"
            aria-label="Barré"
            [class.is-on]="state().strikeThrough"
            [attr.aria-pressed]="state().strikeThrough"
            (mousedown)="$event.preventDefault()"
            (click)="exec('strikeThrough')"
          >
            <s>ab</s>
          </button>
          <div class="rte-menu">
            <button
              type="button"
              class="rte-button rte-color"
              title="Couleur du texte"
              aria-label="Couleur du texte"
              [attr.aria-expanded]="menu() === 'color'"
              (mousedown)="$event.preventDefault()"
              (click)="toggleMenu('color')"
            >
              <span class="rte-color-letter">A</span
              ><span class="rte-color-bar" [style.background]="lastColor()"></span>
            </button>
            @if (menu() === 'color') {
              <div class="rte-popover" role="menu" aria-label="Couleur du texte">
                <div class="rte-swatches">
                  @for (color of textColors; track color) {
                    <button
                      type="button"
                      class="rte-swatch"
                      role="menuitem"
                      [style.background]="color"
                      [attr.aria-label]="'Couleur ' + color"
                      (mousedown)="$event.preventDefault()"
                      (click)="setColor(color)"
                    ></button>
                  }
                </div>
                <label class="rte-custom-color"
                  >Autre couleur
                  <input
                    type="color"
                    [value]="lastColor()"
                    (change)="setColor($any($event.target).value)"
                /></label>
                <button
                  type="button"
                  class="rte-link-button"
                  (mousedown)="$event.preventDefault()"
                  (click)="setColor('')"
                >
                  Couleur automatique
                </button>
              </div>
            }
          </div>
          <div class="rte-menu">
            <button
              type="button"
              class="rte-button rte-color"
              title="Surligner"
              aria-label="Surligner"
              [attr.aria-expanded]="menu() === 'highlight'"
              (mousedown)="$event.preventDefault()"
              (click)="toggleMenu('highlight')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m9 11-6 6v3h9l3-3" />
                <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
              </svg>
              <span class="rte-color-bar" [style.background]="lastHighlight()"></span>
            </button>
            @if (menu() === 'highlight') {
              <div class="rte-popover" role="menu" aria-label="Surlignage">
                <div class="rte-swatches">
                  @for (color of highlightColors; track color) {
                    <button
                      type="button"
                      class="rte-swatch"
                      role="menuitem"
                      [style.background]="color"
                      [attr.aria-label]="'Surlignage ' + color"
                      (mousedown)="$event.preventDefault()"
                      (click)="setHighlight(color)"
                    ></button>
                  }
                </div>
                <button
                  type="button"
                  class="rte-link-button"
                  (mousedown)="$event.preventDefault()"
                  (click)="setHighlight('')"
                >
                  Sans surlignage
                </button>
              </div>
            }
          </div>
        </div>

        <div class="rte-group">
          <button
            type="button"
            class="rte-button"
            title="Liste à puces"
            aria-label="Liste à puces"
            [class.is-on]="state().unorderedList"
            [attr.aria-pressed]="state().unorderedList"
            (mousedown)="$event.preventDefault()"
            (click)="exec('insertUnorderedList')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 6h11M9 12h11M9 18h11" />
              <circle cx="4.5" cy="6" r="1" />
              <circle cx="4.5" cy="12" r="1" />
              <circle cx="4.5" cy="18" r="1" />
            </svg>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Liste numérotée"
            aria-label="Liste numérotée"
            [class.is-on]="state().orderedList"
            [attr.aria-pressed]="state().orderedList"
            (mousedown)="$event.preventDefault()"
            (click)="exec('insertOrderedList')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M10 6h10M10 12h10M10 18h10M4 4.5h1.5V9M4 9h3M4 14.5c0-.8.7-1.5 1.5-1.5S7 13.6 7 14.4c0 1.1-3 2.1-3 4.1h3"
              />
            </svg>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Diminuer le retrait"
            aria-label="Diminuer le retrait"
            (mousedown)="$event.preventDefault()"
            (click)="exec('outdent')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 6H11M21 12h-8M21 18H11M7 8l-4 4 4 4" />
            </svg>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Augmenter le retrait"
            aria-label="Augmenter le retrait"
            (mousedown)="$event.preventDefault()"
            (click)="exec('indent')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M21 6H11M21 12h-8M21 18H11M3 8l4 4-4 4" />
            </svg>
          </button>
        </div>

        <div class="rte-group">
          @for (align of aligns; track align.value) {
            <button
              type="button"
              class="rte-button"
              [title]="align.label"
              [attr.aria-label]="align.label"
              [class.is-on]="state().align === align.value"
              [attr.aria-pressed]="state().align === align.value"
              (mousedown)="$event.preventDefault()"
              (click)="exec(align.command)"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="align.icon" /></svg>
            </button>
          }
        </div>

        <div class="rte-group">
          <div class="rte-menu">
            <button
              type="button"
              class="rte-button rte-wide"
              title="Tableau"
              aria-label="Tableau"
              [attr.aria-expanded]="menu() === 'table'"
              (mousedown)="$event.preventDefault()"
              (click)="toggleMenu('table')"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <path d="M3 10h18M3 15h18M9 4v16M15 4v16" />
              </svg>
              <span>Tableau</span>
            </button>
            @if (menu() === 'table') {
              <div class="rte-popover rte-table-menu" role="menu" aria-label="Tableau">
                <p class="rte-menu-title">Insérer un tableau</p>
                <div class="rte-table-sizes">
                  @for (size of tableSizes; track $index) {
                    <button
                      type="button"
                      role="menuitem"
                      (mousedown)="$event.preventDefault()"
                      (click)="insertTable(size[0], size[1])"
                    >
                      {{ size[0] }} × {{ size[1] }}
                    </button>
                  }
                </div>
                <p class="rte-menu-title">Tableau sélectionné</p>
                <div class="rte-table-actions">
                  <button
                    type="button"
                    role="menuitem"
                    [disabled]="!state().inTable"
                    (mousedown)="$event.preventDefault()"
                    (click)="tableAction('rowAfter')"
                  >
                    Ligne en dessous
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    [disabled]="!state().inTable"
                    (mousedown)="$event.preventDefault()"
                    (click)="tableAction('columnAfter')"
                  >
                    Colonne à droite
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    [disabled]="!state().inTable"
                    (mousedown)="$event.preventDefault()"
                    (click)="tableAction('header')"
                  >
                    Ligne d’en-tête
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    [disabled]="!state().inTable"
                    (mousedown)="$event.preventDefault()"
                    (click)="tableAction('deleteRow')"
                  >
                    Supprimer la ligne
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    [disabled]="!state().inTable"
                    (mousedown)="$event.preventDefault()"
                    (click)="tableAction('deleteColumn')"
                  >
                    Supprimer la colonne
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    class="is-danger"
                    [disabled]="!state().inTable"
                    (mousedown)="$event.preventDefault()"
                    (click)="tableAction('deleteTable')"
                  >
                    Supprimer le tableau
                  </button>
                </div>
              </div>
            }
          </div>
          <button
            type="button"
            class="rte-button"
            title="Ligne de séparation"
            aria-label="Ligne de séparation"
            (mousedown)="$event.preventDefault()"
            (click)="exec('insertHorizontalRule')"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h18" /></svg>
          </button>
          <button
            type="button"
            class="rte-button"
            title="Effacer la mise en forme"
            aria-label="Effacer la mise en forme"
            (mousedown)="$event.preventDefault()"
            (click)="clearFormatting()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7V5h12v2M10 5l-3 14M5 19h6M15 14l6 6M21 14l-6 6" />
            </svg>
          </button>
        </div>
      </div>

      <div
        #editable
        class="rte-surface rich-content"
        contenteditable="true"
        role="textbox"
        aria-multiline="true"
        [attr.aria-label]="label()"
        [attr.data-placeholder]="placeholder()"
        [class.is-empty]="empty()"
        [style.min-height]="minHeight()"
        [style.max-height]="maxHeight()"
        (input)="onInput()"
        (paste)="onPaste($event)"
        (drop)="onDrop($event)"
        (focus)="focused.set(true)"
        (blur)="focused.set(false)"
        (keydown)="onKeydown($event)"
        (keyup)="refreshState()"
        (mouseup)="refreshState()"
      ></div>
    </div>
  `,
})
export class RichTextEditorComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly editable = viewChild.required<ElementRef<HTMLDivElement>>('editable');

  readonly value = model('');
  readonly label = input('Contenu');
  readonly minHeight = input('18rem');
  readonly maxHeight = input<string | null>(null);
  readonly placeholder = input(
    'Rédigez le contenu, ou collez-le depuis Word, un PDF ou une page web…',
  );

  readonly state = signal<ToolbarState>(EMPTY_STATE);
  readonly menu = signal<'color' | 'highlight' | 'table' | null>(null);
  readonly focused = signal(false);
  readonly empty = signal(true);
  readonly lastColor = signal('#b91c1c');
  readonly lastHighlight = signal('#fef08a');

  readonly blockFormats = BLOCK_FORMATS;
  readonly fontFamilies = FONT_FAMILIES;
  readonly fontSizes = FONT_SIZES;
  readonly textColors = TEXT_COLORS;
  readonly highlightColors = HIGHLIGHT_COLORS;
  readonly tableSizes = TABLE_SIZES;
  readonly aligns = [
    {
      value: 'left',
      command: 'justifyLeft',
      label: 'Aligner à gauche',
      icon: 'M3 6h18M3 10h12M3 14h18M3 18h12',
    },
    {
      value: 'center',
      command: 'justifyCenter',
      label: 'Centrer',
      icon: 'M3 6h18M6 10h12M3 14h18M6 18h12',
    },
    {
      value: 'right',
      command: 'justifyRight',
      label: 'Aligner à droite',
      icon: 'M3 6h18M9 10h12M3 14h18M9 18h12',
    },
    {
      value: 'justify',
      command: 'justifyFull',
      label: 'Justifier',
      icon: 'M3 6h18M3 10h18M3 14h18M3 18h18',
    },
  ] as const;

  /** Dernière sélection dans l'éditeur : les listes déroulantes prennent le focus. */
  private savedRange: Range | null = null;
  /** HTML émis par l'éditeur lui-même (évite de réécrire le contenu en cours de frappe). */
  private emitted: string | null = null;

  constructor() {
    effect(() => {
      const value = this.value();
      if (value === this.emitted) return;
      const element = this.editable().nativeElement;
      element.innerHTML = sanitizeRichText(value);
      this.emitted = value;
      this.updateEmpty();
    });

    afterNextRender(() => {
      const onSelection = () => {
        const selection = document.getSelection();
        if (!selection?.rangeCount) return;
        const range = selection.getRangeAt(0);
        if (this.editable().nativeElement.contains(range.commonAncestorContainer)) {
          this.savedRange = range.cloneRange();
          this.refreshState();
        }
      };
      const onOutside = (event: MouseEvent) => {
        if (this.menu() && !(event.target as Element | null)?.closest?.('.rte-menu'))
          this.menu.set(null);
      };
      document.addEventListener('selectionchange', onSelection);
      document.addEventListener('mousedown', onOutside);
      this.destroyRef.onDestroy(() => {
        document.removeEventListener('selectionchange', onSelection);
        document.removeEventListener('mousedown', onOutside);
      });
    });
  }

  focus(): void {
    this.editable().nativeElement.focus();
  }

  toggleMenu(menu: 'color' | 'highlight' | 'table'): void {
    this.menu.update((current) => (current === menu ? null : menu));
  }

  /** Commande d'édition sur la sélection (restaurée si une liste l'a fait perdre). */
  exec(command: string, value?: string): void {
    this.restoreSelection();
    document.execCommand('styleWithCSS', false, 'true');
    document.execCommand(command, false, value);
    this.afterChange();
  }

  setBlock(block: string): void {
    this.exec('formatBlock', `<${block}>`);
  }

  setFont(select: HTMLSelectElement): void {
    const font = select.value;
    select.selectedIndex = 0;
    if (font) this.exec('fontName', font);
    else this.applySpanStyle('font-family', '');
  }

  setSize(select: HTMLSelectElement): void {
    const size = select.value;
    select.selectedIndex = 0;
    if (size) this.applySpanStyle('font-size', size);
  }

  setColor(color: string): void {
    if (color) this.lastColor.set(color);
    this.menu.set(null);
    if (color) this.exec('foreColor', color);
    else this.applySpanStyle('color', '');
  }

  setHighlight(color: string): void {
    if (color) this.lastHighlight.set(color);
    this.menu.set(null);
    this.exec('hiliteColor', color || 'transparent');
  }

  clearFormatting(): void {
    this.exec('removeFormat');
    this.exec('formatBlock', '<p>');
  }

  /**
   * Taille ou police précise : la commande « fontSize 7 » marque la sélection, puis chaque
   * marque devient un <span style="…">. Valeur vide : la propriété est retirée.
   */
  private applySpanStyle(property: 'font-size' | 'font-family' | 'color', value: string): void {
    this.restoreSelection();
    const root = this.editable().nativeElement;
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand('fontSize', false, '7');
    document.execCommand('styleWithCSS', false, 'true');
    for (const font of Array.from(root.querySelectorAll('font[size="7"]'))) {
      const span = document.createElement('span');
      if (value) span.style.setProperty(property, value);
      // Les tailles plus anciennes à l'intérieur cèdent la place à la nouvelle.
      for (const inner of Array.from(font.querySelectorAll<HTMLElement>('[style]'))) {
        inner.style.removeProperty(property);
      }
      span.append(...Array.from(font.childNodes));
      font.replaceWith(span);
      if (!span.getAttribute('style')) span.replaceWith(...Array.from(span.childNodes));
    }
    this.afterChange();
  }

  insertTable(rows: number, columns: number): void {
    this.menu.set(null);
    const cells = (tag: string) => `<tr>${`<${tag}><br></${tag}>`.repeat(columns)}</tr>`;
    const html = `<table><thead>${cells('th')}</thead><tbody>${cells('td').repeat(rows - 1)}</tbody></table><p><br></p>`;
    this.exec('insertHTML', html);
  }

  tableAction(
    action: 'rowAfter' | 'columnAfter' | 'header' | 'deleteRow' | 'deleteColumn' | 'deleteTable',
  ): void {
    this.menu.set(null);
    const cell = this.currentCell();
    const table = cell?.closest('table');
    if (!cell || !table) return;
    const row = cell.parentElement as HTMLTableRowElement;
    const column = cell.cellIndex;
    const rows = Array.from(table.rows);
    switch (action) {
      case 'rowAfter': {
        const copy = document.createElement('tr');
        for (let index = 0; index < row.cells.length; index++) {
          const td = document.createElement('td');
          td.innerHTML = '<br>';
          copy.appendChild(td);
        }
        // Sous l'en-tête : la nouvelle ligne va en tête du corps du tableau.
        if (row.parentElement?.tagName === 'THEAD') {
          const body = table.tBodies[0] ?? table.appendChild(document.createElement('tbody'));
          body.insertBefore(copy, body.firstChild);
        } else {
          row.after(copy);
        }
        break;
      }
      case 'columnAfter':
        for (const tableRow of rows) {
          const reference = tableRow.cells[Math.min(column, tableRow.cells.length - 1)];
          const added = document.createElement(reference?.tagName === 'TH' ? 'th' : 'td');
          added.innerHTML = '<br>';
          if (reference) reference.after(added);
          else tableRow.appendChild(added);
        }
        break;
      case 'header': {
        if (table.tHead) break;
        const head = table.createTHead();
        const first = table.tBodies[0]?.rows[0];
        if (!first) break;
        const headerRow = document.createElement('tr');
        for (const td of Array.from(first.cells)) {
          const th = document.createElement('th');
          th.append(...Array.from(td.childNodes));
          headerRow.appendChild(th);
        }
        first.remove();
        head.appendChild(headerRow);
        break;
      }
      case 'deleteRow':
        if (rows.length <= 1) table.remove();
        else row.remove();
        break;
      case 'deleteColumn':
        if (row.cells.length <= 1) {
          table.remove();
          break;
        }
        for (const tableRow of rows) tableRow.cells[column]?.remove();
        break;
      case 'deleteTable':
        table.remove();
        break;
    }
    this.afterChange();
  }

  onInput(): void {
    this.emit();
    this.refreshState();
  }

  /** Collage : la mise en forme de Word, d'un PDF ou du web est gardée, après nettoyage. */
  onPaste(event: ClipboardEvent): void {
    const data = event.clipboardData;
    if (!data) return;
    event.preventDefault();
    const html = data.getData('text/html');
    const text = data.getData('text/plain');
    const content = html ? sanitizeRichText(html) : plainTextToHtml(text);
    if (content) this.exec('insertHTML', content);
  }

  /** Les fichiers et images déposés ne sont pas acceptés (contenu texte seulement). */
  onDrop(event: DragEvent): void {
    if (event.dataTransfer?.files.length) event.preventDefault();
  }

  onKeydown(event: KeyboardEvent): void {
    // Tab dans un tableau : cellule suivante (précédente avec Maj) ; à la fin, nouvelle ligne.
    if (event.key !== 'Tab') return;
    const cell = this.currentCell();
    if (!cell) return;
    event.preventDefault();
    const table = cell.closest('table');
    if (!table) return;
    const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>('th, td'));
    const index = cells.indexOf(cell);
    let target = cells[index + (event.shiftKey ? -1 : 1)];
    if (!target && !event.shiftKey) {
      this.tableAction('rowAfter');
      target = Array.from(table.querySelectorAll<HTMLTableCellElement>('th, td'))[index + 1];
    }
    if (target) this.placeCaret(target);
  }

  refreshState(): void {
    const cell = this.currentCell();
    const block = (document.queryCommandValue('formatBlock') || 'p')
      .toLowerCase()
      .replace(/[<>]/g, '');
    const align = document.queryCommandState('justifyCenter')
      ? 'center'
      : document.queryCommandState('justifyRight')
        ? 'right'
        : document.queryCommandState('justifyFull')
          ? 'justify'
          : 'left';
    this.state.set({
      block: BLOCK_FORMATS.some((format) => format.value === block) ? block : 'p',
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      strikeThrough: document.queryCommandState('strikeThrough'),
      unorderedList: document.queryCommandState('insertUnorderedList'),
      orderedList: document.queryCommandState('insertOrderedList'),
      align,
      inTable: Boolean(cell),
    });
  }

  private currentCell(): HTMLTableCellElement | null {
    const node = this.savedRange?.startContainer ?? null;
    const element = node instanceof Element ? node : node?.parentElement;
    const cell = element?.closest('td, th') as HTMLTableCellElement | null;
    return cell && this.editable().nativeElement.contains(cell) ? cell : null;
  }

  private placeCaret(element: HTMLElement): void {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    this.savedRange = range.cloneRange();
  }

  private restoreSelection(): void {
    const element = this.editable().nativeElement;
    if (document.activeElement !== element) element.focus();
    const selection = document.getSelection();
    if (!selection) return;
    const current = selection.rangeCount ? selection.getRangeAt(0) : null;
    if (current && element.contains(current.commonAncestorContainer)) return;
    if (this.savedRange && element.contains(this.savedRange.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(this.savedRange);
      return;
    }
    // Aucune sélection : à la fin du contenu.
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  private afterChange(): void {
    this.emit();
    this.refreshState();
  }

  private emit(): void {
    const html = this.editable().nativeElement.innerHTML;
    this.emitted = html;
    this.value.set(html);
    this.updateEmpty();
  }

  private updateEmpty(): void {
    const element = this.editable().nativeElement;
    this.empty.set(!element.textContent?.trim() && !element.querySelector('table, hr, li'));
  }
}
