import { ChangeDetectionStrategy, Component, ElementRef, inject, OnDestroy, signal, viewChild } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

/**
 * Aperçu d'un PDF déjà généré, avant son téléchargement.
 * Le bouton « Télécharger » enregistre exactement le fichier affiché : aucune nouvelle génération
 * (et donc aucun nouveau numéro d'ordre) n'est faite.
 */
@Component({
  selector: 'app-pdf-preview-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .pdf-dialog { height: min(92dvh, 60rem); max-width: min(62rem, calc(100vw - 2rem)); padding: 0; width: 100%; }
    .pdf-card { display: grid; gap: 0.85rem; grid-template-rows: auto 1fr auto; height: 100%; padding: 1.1rem 1.25rem; }
    .pdf-header { align-items: center; display: flex; gap: 0.75rem; justify-content: space-between; }
    .pdf-header h2 { color: var(--text); font-size: 1.05rem; font-weight: 720; margin: 0; }
    .pdf-header p { color: var(--text-3); font-size: 0.8rem; margin: 0.15rem 0 0; }
    .pdf-frame { background: var(--surface-2); border: 1px solid var(--line); border-radius: 0.75rem; height: 100%; min-height: 20rem; width: 100%; }
    .pdf-actions { align-items: center; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 0.65rem; justify-content: flex-end; padding-top: 0.9rem; }
    .pdf-button { align-items: center; border: 1px solid transparent; border-radius: 0.72rem; cursor: pointer; display: inline-flex; font: inherit; font-size: 0.85rem; font-weight: 680; gap: 0.5rem; justify-content: center; min-height: 2.6rem; padding: 0.55rem 1.15rem; transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease; }
    .pdf-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .pdf-button-secondary { background: var(--surface); border-color: var(--line); color: var(--text-2); }
    .pdf-button-secondary:hover { background: var(--surface-2); border-color: var(--accent-line); color: var(--text); }
    .pdf-button-primary { background: var(--accent); box-shadow: 0 5px 14px color-mix(in srgb, var(--accent) 18%, transparent); color: #fff; }
    .pdf-button-primary:hover { box-shadow: 0 8px 18px color-mix(in srgb, var(--accent) 26%, transparent); transform: translateY(-1px); }
    .pdf-button svg { height: 1.05rem; width: 1.05rem; }
    .pdf-close { align-items: center; background: transparent; border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text-2); cursor: pointer; display: flex; height: 2.1rem; justify-content: center; width: 2.1rem; }
    .pdf-close:hover { background: var(--accent-soft); color: var(--accent-text); }
    svg { fill: none; height: 1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1rem; }
  `,
  template: `
    <dialog #dialog class="app-dialog pdf-dialog" aria-labelledby="pdf-preview-title" (close)="release()">
      <div class="dialog-card pdf-card">
        <header class="pdf-header">
          <div>
            <h2 id="pdf-preview-title">Aperçu — {{ title() }}</h2>
            <p>Vérifiez le document avant de le télécharger.</p>
          </div>
          <button class="pdf-close" type="button" (click)="close()" aria-label="Fermer l’aperçu" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        @if (safeUrl(); as url) {
          <iframe class="pdf-frame" [src]="url" [title]="'Aperçu du PDF ' + title()"></iframe>
        }
        <footer class="pdf-actions">
          <button class="pdf-button pdf-button-secondary" type="button" (click)="close()">Fermer</button>
          <button class="pdf-button pdf-button-primary" type="button" (click)="download()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 17v3h14v-3" /></svg>
            Télécharger le PDF
          </button>
        </footer>
      </div>
    </dialog>
  `,
})
export class PdfPreviewDialogComponent implements OnDestroy {
  private readonly sanitizer = inject(DomSanitizer);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly title = signal('');
  readonly safeUrl = signal<SafeResourceUrl | null>(null);
  private objectUrl: string | null = null;
  private fileName = 'document.pdf';

  open(pdf: Blob, fileName: string, title: string): void {
    this.release();
    this.objectUrl = URL.createObjectURL(pdf);
    this.fileName = fileName;
    this.title.set(title);
    this.safeUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl));
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
  }

  download(): void {
    if (!this.objectUrl) return;
    const link = document.createElement('a');
    link.href = this.objectUrl;
    link.download = this.fileName;
    link.click();
  }

  close(): void {
    this.dialog().nativeElement.close();
  }

  /** Libère le fichier en mémoire une fois l'aperçu fermé. */
  release(): void {
    this.safeUrl.set(null);
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  ngOnDestroy(): void {
    this.release();
  }
}
