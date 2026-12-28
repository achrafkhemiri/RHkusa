import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { switchMap } from 'rxjs';
import { CertificateRequest, CertificatesApiService } from '../../core/certificates/certificates-api.service';
import { apiErrorMessage } from '../../core/http-error';

const MAX_SIZE = 10 * 1024 * 1024;

/**
 * Accord final d'une demande d'attestation :
 * 1. le valideur télécharge l'attestation avant signature ;
 * 2. il la signe, la dépose (glisser-déposer ou choix du fichier), puis approuve.
 * L'employé reçoit alors l'attestation signée.
 */
@Component({
  selector: 'app-certificate-sign-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .sign-dialog { max-width: min(68rem, calc(100vw - 2rem)); padding: 0; width: 100%; }
    .sign-card { display: grid; gap: 1rem; max-height: calc(100dvh - 2rem); overflow-y: auto; padding: 1.3rem 1.4rem; }
    .sign-header { align-items: flex-start; border-bottom: 1px solid var(--line); display: flex; gap: 0.9rem; padding-bottom: 0.95rem; }
    .sign-header > div { flex: 1; }
    .sign-header h2 { color: var(--text); font-size: 1.1rem; font-weight: 720; margin: 0; }
    .sign-header p { color: var(--text-3); font-size: 0.83rem; margin: 0.25rem 0 0; }
    .close { align-items: center; background: transparent; border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text-2); cursor: pointer; display: flex; height: 2.1rem; justify-content: center; width: 2.1rem; }
    .close:hover { background: var(--accent-soft); color: var(--accent-text); }
    .blocks { display: grid; gap: 1rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    @media (max-width: 860px) { .blocks { grid-template-columns: 1fr; } }
    .block { background: var(--surface-2); border: 1px solid var(--line); border-radius: 0.9rem; display: grid; gap: 0.75rem; grid-template-rows: auto 1fr auto; padding: 0.9rem; }
    .block-title { align-items: center; display: flex; gap: 0.6rem; }
    .block-title span { align-items: center; background: var(--accent); border-radius: 999px; color: #fff; display: inline-flex; flex: none; font-size: 0.78rem; font-weight: 750; height: 1.6rem; justify-content: center; width: 1.6rem; }
    .block-title.done span { background: var(--success-text); }
    .block-title strong { color: var(--text); display: block; font-size: 0.92rem; }
    .block-title small { color: var(--text-3); display: block; font-size: 0.78rem; }
    .frame { background: var(--surface); border: 1px solid var(--line); border-radius: 0.65rem; height: 26rem; width: 100%; }
    .placeholder { align-items: center; color: var(--text-3); display: flex; font-size: 0.85rem; height: 26rem; justify-content: center; text-align: center; }
    .drop { align-items: center; background: var(--surface); border: 2px dashed var(--accent-line); border-radius: 0.75rem; color: var(--text-2); cursor: pointer; display: flex; flex-direction: column; gap: 0.45rem; height: 26rem; justify-content: center; padding: 1rem; text-align: center; transition: background 140ms ease, border-color 140ms ease; }
    .drop:hover, .drop:focus-visible, .drop.is-over { background: var(--accent-soft); border-color: var(--accent); outline: none; }
    .drop strong { color: var(--text); font-size: 0.95rem; }
    .drop small { color: var(--text-3); font-size: 0.78rem; }
    .drop-icon { align-items: center; background: var(--accent-soft); border-radius: 999px; color: var(--accent-text); display: flex; height: 3.2rem; justify-content: center; width: 3.2rem; }
    .drop-icon svg { height: 1.5rem; width: 1.5rem; }
    .file-row { align-items: center; display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: space-between; }
    .file-name { color: var(--text-2); font-size: 0.82rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .notice-error { background: var(--danger-soft); border: 1px solid var(--danger-line); border-radius: 0.65rem; color: var(--danger-text); font-size: 0.85rem; margin: 0; padding: 0.6rem 0.8rem; }
    .sign-actions { align-items: center; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 0.65rem; justify-content: flex-end; padding-top: 0.95rem; }
    .sign-actions small { color: var(--text-3); font-size: 0.8rem; margin-right: auto; }
    .btn { align-items: center; border: 1px solid transparent; border-radius: 0.72rem; cursor: pointer; display: inline-flex; font: inherit; font-size: 0.85rem; font-weight: 680; gap: 0.5rem; justify-content: center; min-height: 2.5rem; padding: 0.5rem 1.05rem; transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease; }
    .btn:disabled { cursor: not-allowed; opacity: 0.55; }
    .btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .btn-secondary { background: var(--surface); border-color: var(--line); color: var(--text-2); }
    .btn-secondary:hover:not(:disabled) { background: var(--surface-2); border-color: var(--accent-line); color: var(--text); }
    .btn-primary { background: var(--accent); box-shadow: 0 5px 14px color-mix(in srgb, var(--accent) 18%, transparent); color: #fff; }
    .btn-primary:hover:not(:disabled) { box-shadow: 0 8px 18px color-mix(in srgb, var(--accent) 26%, transparent); transform: translateY(-1px); }
    .btn-success { background: var(--success-text); color: #fff; }
    .btn-success:hover:not(:disabled) { transform: translateY(-1px); }
    .btn-link { background: transparent; border: 0; color: var(--accent-text); cursor: pointer; font: inherit; font-size: 0.82rem; font-weight: 650; padding: 0.25rem 0.4rem; }
    .btn-link.danger { color: var(--danger-text); }
    svg { fill: none; height: 1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1rem; }
    input[type='file'] { display: none; }
  `,
  template: `
    <dialog #dialog class="app-dialog sign-dialog" aria-labelledby="sign-title" (close)="reset()">
      <div class="dialog-card sign-card">
        <header class="sign-header">
          <div>
            <h2 id="sign-title">Approuver et signer l’attestation</h2>
            @if (request(); as current) {
              <p>{{ current.template.name }} · {{ current.employee.firstName }} {{ current.employee.lastName }} ({{ current.employee.employeeNumber }})</p>
            }
          </div>
          <button class="close" type="button" (click)="close()" aria-label="Fermer" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        <div class="blocks">
          <section class="block" aria-labelledby="sign-step-1">
            <div class="block-title">
              <span>1</span>
              <div><strong id="sign-step-1">Attestation sans signature</strong><small>Téléchargez-la pour la signer.</small></div>
            </div>
            @if (draftUrl(); as url) {
              <iframe class="frame" [src]="url" title="Attestation avant signature"></iframe>
            } @else {
              <div class="placeholder">{{ draftError() || 'Préparation de l’attestation…' }}</div>
            }
            <div class="file-row">
              <span></span>
              <button class="btn btn-primary" type="button" (click)="downloadDraft()" [disabled]="!draftBlob()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 17v3h14v-3" /></svg>
                Télécharger
              </button>
            </div>
          </section>

          <section class="block" aria-labelledby="sign-step-2">
            <div class="block-title" [class.done]="!!signedFile()">
              <span>2</span>
              <div><strong id="sign-step-2">Attestation signée</strong><small>Déposez ici le PDF signé.</small></div>
            </div>
            @if (signedUrl(); as url) {
              <iframe class="frame" [src]="url" title="Attestation signée"></iframe>
            } @else {
              <div
                class="drop"
                role="button"
                tabindex="0"
                [class.is-over]="dragOver()"
                (click)="fileInput.click()"
                (keydown.enter)="fileInput.click()"
                (keydown.space)="$event.preventDefault(); fileInput.click()"
                (dragover)="$event.preventDefault(); dragOver.set(true)"
                (dragleave)="dragOver.set(false)"
                (drop)="onDrop($event)"
              >
                <span class="drop-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-5 5 5-5 5 5M5 16v4h14v-4" /></svg></span>
                <strong>Glissez-déposez l’attestation signée</strong>
                <small>ou cliquez pour choisir un fichier · PDF, 10 Mo maximum</small>
              </div>
            }
            <input #fileInput type="file" accept="application/pdf,.pdf" (change)="onPick($event)" />
            <div class="file-row">
              @if (signedFile(); as file) {
                <span class="file-name" [title]="file.name">{{ file.name }}</span>
                <span>
                  <button class="btn-link" type="button" (click)="fileInput.click()">Remplacer</button>
                  <button class="btn-link danger" type="button" (click)="clearSigned()">Retirer</button>
                </span>
              } @else {
                <span class="file-name">Aucun fichier déposé</span>
              }
            </div>
          </section>
        </div>

        @if (error()) {
          <p class="notice-error" role="alert">{{ error() }}</p>
        }

        <footer class="sign-actions">
          <small>L’employé recevra l’attestation signée dès votre accord.</small>
          <button class="btn btn-secondary" type="button" (click)="close()" [disabled]="saving()">Annuler</button>
          <button class="btn btn-success" type="button" (click)="approve()" [disabled]="!signedFile() || saving()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
            {{ saving() ? 'Approbation…' : 'Approuver' }}
          </button>
        </footer>
      </div>
    </dialog>
  `,
})
export class CertificateSignDialogComponent implements OnDestroy {
  private readonly api = inject(CertificatesApiService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** Demande approuvée (attestation signée remise à l'employé). */
  readonly approved = output<CertificateRequest>();

  readonly request = signal<CertificateRequest | null>(null);
  readonly draftBlob = signal<Blob | null>(null);
  readonly draftUrl = signal<SafeResourceUrl | null>(null);
  readonly draftError = signal('');
  readonly signedFile = signal<File | null>(null);
  readonly signedUrl = signal<SafeResourceUrl | null>(null);
  readonly dragOver = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  private draftObjectUrl: string | null = null;
  private signedObjectUrl: string | null = null;

  open(request: CertificateRequest): void {
    this.reset();
    this.request.set(request);
    this.dialog().nativeElement.showModal();
    this.api.requestDraftPdf(request.id).subscribe({
      next: (pdf) => {
        if (this.request()?.id !== request.id) return;
        this.draftBlob.set(pdf);
        this.draftObjectUrl = URL.createObjectURL(pdf);
        this.draftUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.draftObjectUrl));
      },
      error: () => this.draftError.set('L’attestation n’a pas pu être préparée. Vérifiez le modèle et la fiche employé.'),
    });
  }

  close(): void {
    if (this.saving()) return;
    this.dialog().nativeElement.close();
  }

  downloadDraft(): void {
    const request = this.request();
    if (!this.draftObjectUrl || !request) return;
    const link = document.createElement('a');
    link.href = this.draftObjectUrl;
    link.download = `${request.template.code.toLowerCase()}-${request.employee.employeeNumber}-a-signer.pdf`;
    link.click();
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) this.useFile(file);
  }

  onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.useFile(file);
  }

  clearSigned(): void {
    this.signedFile.set(null);
    this.signedUrl.set(null);
    if (this.signedObjectUrl) URL.revokeObjectURL(this.signedObjectUrl);
    this.signedObjectUrl = null;
  }

  approve(): void {
    const request = this.request();
    const file = this.signedFile();
    if (!request || !file || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.api
      .uploadSignedPdf(request.id, file)
      .pipe(switchMap(() => this.api.decideRequest(request.id, 'APPROVE')))
      .subscribe({
        next: (updated) => {
          this.saving.set(false);
          this.dialog().nativeElement.close();
          this.approved.emit(updated);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error, 'L’approbation n’a pas pu être enregistrée.'));
        },
      });
  }

  /** Remise à zéro à la fermeture : libère les fichiers en mémoire. */
  reset(): void {
    this.clearSigned();
    if (this.draftObjectUrl) URL.revokeObjectURL(this.draftObjectUrl);
    this.draftObjectUrl = null;
    this.draftBlob.set(null);
    this.draftUrl.set(null);
    this.draftError.set('');
    this.request.set(null);
    this.error.set('');
    this.dragOver.set(false);
  }

  ngOnDestroy(): void {
    this.reset();
  }

  private useFile(file: File): void {
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      this.error.set('Déposez l’attestation signée au format PDF.');
      return;
    }
    if (file.size > MAX_SIZE) {
      this.error.set('Le fichier dépasse 10 Mo.');
      return;
    }
    this.error.set('');
    this.clearSigned();
    this.signedFile.set(file);
    this.signedObjectUrl = URL.createObjectURL(file);
    this.signedUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.signedObjectUrl));
  }
}
