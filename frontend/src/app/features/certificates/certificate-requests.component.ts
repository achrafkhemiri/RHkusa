import { DatePipe } from '@angular/common';
import { CertificateSignDialogComponent } from './certificate-sign-dialog.component';
import { PdfPreviewDialogComponent } from '../../shared/pdf-preview/pdf-preview-dialog.component';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { Component, ElementRef, OnInit, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { catchError, forkJoin, map, of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  CertificateRequest,
  CertificateRequestStatus,
  CertificateRequestType,
  CertificatesApiService,
} from '../../core/certificates/certificates-api.service';
import { apiErrorMessage } from '../../core/http-error';
import { CertificatesComponent } from './certificates.component';

const STATUS_LABELS: Record<CertificateRequestStatus, string> = {
  PENDING: 'En attente',
  APPROVED: 'Approuvée',
  REJECTED: 'Refusée',
  CANCELLED: 'Annulée',
};

/**
 * « Demandes d'attestation » : l'employé choisit un type (travail, stage…), la demande
 * suit le circuit de validation (RH / admin…), puis il télécharge son attestation.
 * Les RH gardent en dessous la gestion des modèles et la génération directe.
 */
import { PaginatorComponent, pager } from '../../shared/pagination';
import { FocusTargetDirective, revealFocus } from '../../shared/focus-target';

@Component({
  selector: 'app-certificate-requests',
  imports: [CertificateSignDialogComponent, PdfPreviewDialogComponent, PaginatorComponent, FocusTargetDirective, DatePipe, FormsModule, CertificatesComponent],
  styleUrls: ['../../shared/page.scss'],
  styles: `
    .request-block { margin-bottom: 1.4rem; }
    .block-heading { align-items: center; display: flex; gap: 1rem; justify-content: space-between; margin-bottom: 0.8rem; }
    .block-heading h2 { color: var(--text); font-size: 1.05rem; margin: 0; }
    .block-heading p { color: var(--text-3); font-size: 0.82rem; margin: 0.15rem 0 0; }
    .count { background: var(--accent-soft); border-radius: 999px; color: var(--accent-text); font-size: 0.78rem; font-weight: 700; padding: 0.2rem 0.65rem; }
    .approve-box { background: var(--warning-soft); border-color: var(--warning-line); }
    table { border-collapse: collapse; width: 100%; }
    th { color: var(--text-3); font-size: 0.72rem; letter-spacing: 0.04em; padding: 0.55rem 0.6rem; text-align: left; text-transform: uppercase; }
    td { border-top: 1px solid var(--accent-line); color: var(--text); font-size: 0.86rem; padding: 0.65rem 0.6rem; vertical-align: top; }
    td small { color: var(--text-3); display: block; font-size: 0.76rem; margin-top: 0.2rem; }
    .pill { border-radius: 999px; display: inline-block; font-size: 0.75rem; font-weight: 700; padding: 0.2rem 0.6rem; }
    .pill-PENDING { background: var(--warning-soft); color: var(--warning-text); }
    .pill-APPROVED { background: var(--success-soft); color: var(--success-text); }
    .pill-REJECTED { background: var(--danger-soft); color: var(--danger-text); }
    .pill-CANCELLED { background: var(--surface-3); color: var(--text-3); }
    .filters { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .filters button { background: var(--surface); border: 1px solid var(--accent-line); border-radius: 999px; color: var(--text-2); cursor: pointer; font: inherit; font-size: 0.8rem; font-weight: 620; padding: 0.3rem 0.75rem; }
    .filters button.is-active { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
    .request-dialog { max-width: 34rem; width: calc(100% - 2rem); }
    .request-card { display: grid; gap: 1.1rem; padding: 1.4rem 1.5rem; }
    .request-header { align-items: flex-start; border-bottom: 1px solid var(--accent-line); display: flex; gap: 0.9rem; padding-bottom: 1rem; }
    .request-header > div { flex: 1; }
    .request-header h2 { color: var(--text); font-size: 1.1rem; margin: 0; }
    .request-header p { color: var(--text-3); font-size: 0.83rem; margin: 0.25rem 0 0; }
    .request-icon { align-items: center; background: var(--accent-soft); border-radius: 0.75rem; color: var(--accent-text); display: inline-flex; flex: none; height: 2.6rem; justify-content: center; width: 2.6rem; }
    .request-icon svg, .type-info svg { fill: none; height: 1.3rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.3rem; }
    .request-body { display: grid; gap: 1rem; }
    .form-field { display: grid; gap: 0.4rem; position: relative; }
    .form-label { color: var(--text-2); font-size: 0.84rem; font-weight: 650; }
    .form-label em { color: var(--warning-text); font-style: normal; }
    .form-label small { color: var(--text-4); font-weight: 500; }
    .form-field select, .form-field textarea {
      background: var(--surface); border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text); font: inherit; font-size: 0.9rem;
      padding: 0.6rem 0.75rem; transition: border-color 0.15s, box-shadow 0.15s; width: 100%;
    }
    .form-field select { appearance: auto; cursor: pointer; }
    .form-field textarea { min-height: 5.5rem; resize: vertical; }
    .form-field select:focus, .form-field textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 15%, transparent); outline: none; }
    .counter { color: var(--text-4); font-size: 0.72rem; justify-self: end; }
    .type-info { align-items: flex-start; background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; color: var(--accent-text); display: flex; gap: 0.6rem; padding: 0.7rem 0.85rem; }
    .type-info p { color: var(--text-2); font-size: 0.83rem; line-height: 1.45; margin: 0; }
    .tag { background: var(--warning-soft); border-radius: 999px; color: var(--warning-text); display: inline-block; font-size: 0.72rem; font-weight: 700; margin-top: 0.4rem; padding: 0.15rem 0.55rem; }
    .steps { color: var(--text-3); display: flex; font-size: 0.78rem; gap: 0.5rem; justify-content: space-between; list-style: none; margin: 0; padding: 0; }
    .steps li { align-items: center; display: flex; gap: 0.4rem; }
    .steps span { align-items: center; background: var(--surface-3); border-radius: 50%; color: var(--text-2); display: inline-flex; font-size: 0.7rem; font-weight: 700; height: 1.35rem; justify-content: center; width: 1.35rem; }
    .request-footer { border-top: 1px solid var(--accent-line); display: flex; gap: 0.6rem; justify-content: flex-end; padding-top: 1rem; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .small { font-size: 0.78rem; padding: 0.35rem 0.7rem; }
    .templates-area { border-top: 1px dashed var(--accent-line); margin-top: 2rem; padding-top: 1.5rem; }
  `,
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Gestion des demandes</p>
        <h1>Demandes d’attestation</h1>
        <p>Choisissez le type d’attestation (travail, stage…) : la demande est envoyée pour validation (RH / administrateur), puis l’attestation est téléchargeable.</p>
      </div>
      @if (hasEmployee()) {
        <div class="heading-actions">
          <button class="button button-primary" type="button" (click)="openDialog()" [disabled]="types().length === 0">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Demander une attestation
          </button>
        </div>
      }
    </section>

    @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }
    @if (success()) { <div class="notice notice-success" role="status">{{ success() }}</div> }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement des demandes…</div>
    } @else {
      @if (!isManager() && toApprove().length > 0) {
        <section class="content-card request-block approve-box">
          <div class="block-heading">
            <div><h2>Demandes à valider</h2><p>Demandes de votre équipe ou de votre département qui attendent votre décision.</p></div>
            <span class="count">{{ toApprove().length }}</span>
          </div>
          <div class="table-scroll">
            <table>
              <thead><tr><th>Employé</th><th>Type</th><th>Motif</th><th>Demandée le</th><th>Action</th></tr></thead>
              <tbody>
                @for (request of toApprovePager.items(); track request.id) {
                  <tr [appFocusTarget]="request.id">
                    <td>{{ employeeName(request) }}</td>
                    <td>{{ request.template.name }}</td>
                    <td>{{ request.reason || '—' }}</td>
                    <td>{{ request.createdAt | date: 'dd/MM/yyyy' }}</td>
                    <td><div class="actions">
                      <button class="action-icon is-success" type="button" [disabled]="saving()" (click)="decide(request, 'APPROVE')" [attr.aria-label]="'Approuver la demande de ' + employeeName(request)" title="Approuver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                      <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="decide(request, 'REJECT')" [attr.aria-label]="'Refuser la demande de ' + employeeName(request)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
                    </div></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="toApprovePager" label="demandes" />
        </section>
      }

      @if (isManager()) {
        <section class="content-card request-block">
          <div class="block-heading">
            <div><h2>Toutes les demandes</h2><p>Approuvez ou refusez les demandes à l’étape qui vous revient (Configuration › Workflows).</p></div>
            <div class="filters" role="group" aria-label="Filtrer par statut">
              @for (filter of filters; track filter.value) {
                <button type="button" [class.is-active]="statusFilter() === filter.value" (click)="statusFilter.set(filter.value)">
                  {{ filter.label }} ({{ countFor(filter.value) }})
                </button>
              }
            </div>
          </div>
          <div class="table-scroll">
            <table>
              <thead><tr><th>Employé</th><th>Type</th><th>Motif</th><th>Demandée le</th><th>Statut</th><th>Action</th></tr></thead>
              <tbody>
                @for (request of allRequestsPager.items(); track request.id) {
                  <tr [appFocusTarget]="request.id">
                    <td>{{ employeeName(request) }}<small>{{ request.employee.employeeNumber }}</small></td>
                    <td>{{ request.template.name }}</td>
                    <td>{{ request.reason || '—' }}</td>
                    <td>{{ request.createdAt | date: 'dd/MM/yyyy' }}</td>
                    <td>
                      <span class="pill" [class]="'pill pill-' + request.status">{{ statusLabel(request.status) }}</span>
                      @if (request.status === 'PENDING' && request.currentStepLabel) { <small>Étape : {{ request.currentStepLabel }}</small> }
                      @if (request.reviewerNote) { <small>« {{ request.reviewerNote }} »</small> }
                    </td>
                    <td><div class="actions">
                      @if (request.canDecide) {
                        <button class="action-icon is-success" type="button" [disabled]="saving()" (click)="decide(request, 'APPROVE')" [attr.aria-label]="'Approuver la demande de ' + employeeName(request)" title="Approuver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                        <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="decide(request, 'REJECT')" [attr.aria-label]="'Refuser la demande de ' + employeeName(request)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
                      } @else if (request.status === 'APPROVED') {
                        <button class="action-icon" type="button" (click)="preview(request)" [attr.aria-label]="'Aperçu de ' + request.template.name" title="Aperçu du PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg></button>
                        <button class="action-icon" type="button" (click)="download(request)" [attr.aria-label]="'Télécharger ' + request.template.name" title="Télécharger le PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg></button>
                      }
                    </div></td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="empty-state">Aucune demande dans cette catégorie.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="allRequestsPager" label="demandes" />
        </section>
      }

      @if (hasEmployee()) {
        <section class="content-card request-block">
          <div class="block-heading">
            <div><h2>Mes demandes</h2><p>Suivez vos demandes et téléchargez vos attestations approuvées.</p></div>
            <span class="count">{{ mine().length }}</span>
          </div>
          <div class="table-scroll">
            <table>
              <thead><tr><th>Type</th><th>Motif</th><th>Demandée le</th><th>Statut</th><th>Action</th></tr></thead>
              <tbody>
                @for (request of minePager.items(); track request.id) {
                  <tr [appFocusTarget]="request.id">
                    <td>{{ request.template.name }}</td>
                    <td>{{ request.reason || '—' }}</td>
                    <td>{{ request.createdAt | date: 'dd/MM/yyyy' }}</td>
                    <td>
                      <span [class]="'pill pill-' + request.status">{{ statusLabel(request.status) }}</span>
                      @if (request.status === 'PENDING' && request.currentStepLabel) { <small>En attente : {{ request.currentStepLabel }}</small> }
                      @if (request.reviewerNote) { <small>« {{ request.reviewerNote }} »</small> }
                    </td>
                    <td><div class="actions">
                      @if (request.status === 'APPROVED') {
                        <button class="action-icon" type="button" (click)="preview(request)" [attr.aria-label]="'Aperçu de ' + request.template.name" title="Aperçu du PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg></button>
                        <button class="action-icon" type="button" (click)="download(request)" [attr.aria-label]="'Télécharger ' + request.template.name" title="Télécharger le PDF"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg></button>
                      } @else if (request.status === 'PENDING') {
                        <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="cancel(request)" [attr.aria-label]="'Annuler la demande ' + request.template.name" title="Annuler la demande"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg></button>
                      }
                    </div></td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="empty-state">Vous n’avez fait aucune demande d’attestation.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="minePager" label="demandes" />
        </section>
      } @else if (!isManager()) {
        <div class="notice notice-error" role="status">
          Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas demander d’attestation. Connectez-vous avec le compte de l’employé.
        </div>
      }
    }

    @if (canUseTemplates()) {
      <div class="templates-area">
        <app-certificates />
      </div>
    }

    <dialog #requestDialog class="app-dialog request-dialog" aria-labelledby="certificate-request-title" (close)="dialogError.set('')">
      <form class="dialog-card request-card" (ngSubmit)="submit()">
        <header class="request-header">
          <span class="request-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7z" /><path d="M14 3v5h5M10 13h6M10 17h4" /></svg>
          </span>
          <div>
            <h2 id="certificate-request-title">Demander une attestation</h2>
            <p>Votre demande est validée par les RH avant la mise à disposition du PDF.</p>
          </div>
          <button class="icon-button" type="button" (click)="closeDialog()" aria-label="Fermer la fenêtre" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        @if (dialogError()) { <div class="notice notice-error" role="alert">{{ dialogError() }}</div> }

        <div class="request-body">
          <label class="form-field" for="certificate-type">
            <span class="form-label">Type d’attestation <em>*</em></span>
            <select id="certificate-type" name="templateId" required [ngModel]="templateId()" (ngModelChange)="templateId.set($event)">
              @for (type of types(); track type.id) {
                <option [value]="type.id">{{ type.name }}</option>
              }
            </select>
          </label>

          @if (selectedType(); as type) {
            <div class="type-info">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></svg>
              <div>
                <p>{{ type.description || 'Attestation délivrée par le service des ressources humaines.' }}</p>
                @if (type.usesReason) { <span class="tag">Le motif figure sur l’attestation</span> }
              </div>
            </div>
          }

          <label class="form-field" for="certificate-reason">
            <span class="form-label">
              Motif
              @if (reasonRequired()) { <em>*</em> } @else { <small>(facultatif)</small> }
            </span>
            <textarea id="certificate-reason" name="reason" rows="3" maxlength="500" [required]="reasonRequired()"
              [ngModel]="reason()" (ngModelChange)="reason.set($event)" [placeholder]="reasonPlaceholder()"></textarea>
            <span class="counter">{{ reason().length }} / 500</span>
          </label>

          <ol class="steps" aria-label="Étapes de la demande">
            <li><span>1</span>Envoi de la demande</li>
            <li><span>2</span>Validation RH</li>
            <li><span>3</span>PDF téléchargeable</li>
          </ol>
        </div>

        <footer class="request-footer">
          <button class="button button-secondary" type="button" (click)="closeDialog()">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="!canSubmit()">{{ saving() ? 'Envoi…' : 'Envoyer la demande' }}</button>
        </footer>
      </form>
    </dialog>
    <app-pdf-preview-dialog #pdfPreview />
    <app-certificate-sign-dialog (approved)="onSigned()" />
  `,
})
export class CertificateRequestsComponent implements OnInit {
  /** Pagination du tableau (demandes). */
  readonly toApprovePager = pager(() => this.toApprove());
  /** Pagination du tableau (demandes). */
  readonly allRequestsPager = pager(() => this.filteredAll());
  /** Pagination du tableau (demandes). */
  readonly minePager = pager(() => this.mine());
  private readonly api = inject(CertificatesApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('requestDialog');
  private readonly pdfPreview = viewChild.required(PdfPreviewDialogComponent);
  private readonly signDialog = viewChild.required(CertificateSignDialogComponent);

  /** Vue RH : toutes les demandes (lecture seule ou gestion) ; décider reste lié à l'étape du circuit. */
  readonly isManager = () => this.auth.hasPermission('certificate.read');
  /** Modèles et génération directe (RH). */
  readonly canUseTemplates = () => this.auth.hasPermission('certificate.read');

  readonly filters: { value: CertificateRequestStatus | 'ALL'; label: string }[] = [
    { value: 'PENDING', label: 'En attente' },
    { value: 'APPROVED', label: 'Approuvées' },
    { value: 'REJECTED', label: 'Refusées' },
    { value: 'CANCELLED', label: 'Annulées' },
    { value: 'ALL', label: 'Toutes' },
  ];

  readonly types = signal<CertificateRequestType[]>([]);
  readonly mine = signal<CertificateRequest[]>([]);
  readonly all = signal<CertificateRequest[]>([]);
  readonly toApprove = signal<CertificateRequest[]>([]);
  readonly hasEmployee = signal(true);
  readonly statusFilter = signal<CertificateRequestStatus | 'ALL'>('PENDING');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly filteredAll = computed(() => {
    const filter = this.statusFilter();
    return this.all().filter((request) => filter === 'ALL' || request.status === filter);
  });

  readonly templateId = signal('');
  readonly reason = signal('');
  readonly selectedType = computed(() => this.types().find((type) => type.id === this.templateId()) ?? null);
  /** Motif obligatoire quand il est imprimé sur l'attestation (formation, compte bancaire…). */
  readonly reasonRequired = computed(() => Boolean(this.selectedType()?.usesReason));
  readonly canSubmit = computed(
    () => Boolean(this.templateId()) && !this.saving() && (!this.reasonRequired() || this.reason().trim().length > 0),
  );
  readonly reasonPlaceholder = computed(() => {
    const code = this.selectedType()?.code ?? '';
    if (code.includes('TRAINING')) return 'Intitulé de la formation suivie, ex. « Gestion de projet Agile – mars 2026 »';
    if (code.includes('DOMICILIATION')) return 'Banque et numéro de compte (RIB), ex. « BIAT – 08 123 0001234567890 12 »';
    if (code.includes('INTERNSHIP')) return 'Objet du stage, ex. « Développement d’une application web »';
    return 'Ex. dossier de visa, demande de prêt, inscription…';
  });
  private openedFromLink = false;

  constructor() {
    // Clic sur une notification : la demande concernée, sur la bonne page du tableau, avec
    // le filtre « Toutes » si le filtre en cours la cache.
    revealFocus((id) => {
      const isRequest = (request: CertificateRequest) => request.id === id;
      if (this.toApprovePager.reveal(isRequest)) return;
      if (this.all().some(isRequest)) {
        if (!this.filteredAll().some(isRequest)) untracked(() => this.statusFilter.set('ALL'));
        this.allRequestsPager.reveal(isRequest);
        return;
      }
      this.minePager.reveal(isRequest);
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({
      types: this.api.requestTypes(),
      // 403 : compte sans fiche employé (administrateur…).
      mine: this.api.myRequests().pipe(
        map((requests) => ({ ok: true, requests })),
        catchError(() => of({ ok: false, requests: [] as CertificateRequest[] })),
      ),
      all: this.isManager() ? this.api.allRequests() : of([] as CertificateRequest[]),
      toApprove: this.isManager() ? of([] as CertificateRequest[]) : this.api.requestsToApprove(),
    }).subscribe({
      next: ({ types, mine, all, toApprove }) => {
        this.types.set(types);
        this.mine.set(mine.requests);
        this.hasEmployee.set(mine.ok);
        this.all.set(all);
        this.toApprove.set(toApprove);
        this.loading.set(false);
        // Arrivée depuis « Demander une attestation » du tableau de bord.
        if (mine.ok && this.route.snapshot.queryParamMap.has('nouvelle') && !this.openedFromLink) {
          this.openedFromLink = true;
          setTimeout(() => this.openDialog());
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les demandes d’attestation.'));
      },
    });
  }

  statusLabel(status: CertificateRequestStatus): string {
    return STATUS_LABELS[status];
  }

  countFor(filter: CertificateRequestStatus | 'ALL'): number {
    return filter === 'ALL' ? this.all().length : this.all().filter((request) => request.status === filter).length;
  }

  employeeName(request: CertificateRequest): string {
    return `${request.employee.firstName} ${request.employee.lastName}`;
  }

  openDialog(): void {
    this.templateId.set(this.types()[0]?.id ?? '');
    this.reason.set('');
    this.dialogError.set('');
    this.dialog()?.nativeElement.showModal();
  }

  closeDialog(): void {
    this.dialog()?.nativeElement.close();
  }

  submit(): void {
    if (!this.canSubmit()) return;
    this.saving.set(true);
    this.dialogError.set('');
    this.api.createRequest({ templateId: this.templateId(), reason: this.reason().trim() || undefined }).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeDialog();
        this.flash('Votre demande a été envoyée pour validation.');
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(apiErrorMessage(error, 'La demande n’a pas pu être envoyée.'));
      },
    });
  }

  async decide(request: CertificateRequest, decision: 'APPROVE' | 'REJECT'): Promise<void> {
    // Accord final : l'attestation est signée puis déposée avant l'approbation.
    if (decision === 'APPROVE' && request.isFinalStep) {
      this.signDialog().open(request);
      return;
    }
    let note: string | undefined;
    if (decision === 'REJECT') {
      const answer = await this.confirmDialog.ask({
        title: 'Refuser cette demande ?',
        details: [
          { label: 'Employé', value: this.employeeName(request) },
          { label: 'Attestation', value: request.template.name },
        ],
        inputLabel: 'Motif du refus',
        placeholder: 'ex. Informations manquantes…',
        confirmLabel: 'Refuser',
      });
      if (answer === null) return;
      note = answer.trim() || undefined;
    }
    this.saving.set(true);
    this.api.decideRequest(request.id, decision, note).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.flash(
          updated.status === 'APPROVED'
            ? 'Demande approuvée : l’employé peut télécharger son attestation.'
            : updated.status === 'REJECTED'
              ? 'Demande refusée.'
              : 'Étape validée : la demande passe à l’étape suivante.',
        );
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La décision n’a pas pu être enregistrée.'));
      },
    });
  }

  onSigned(): void {
    this.flash('Demande approuvée : l’employé peut télécharger son attestation signée.');
    this.load();
  }

  async cancel(request: CertificateRequest): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Annuler cette demande ?',
      message: 'Pour obtenir cette attestation, il faudra faire une nouvelle demande.',
      details: [{ label: 'Attestation', value: request.template.name }],
      confirmLabel: 'Annuler la demande',
      cancelLabel: 'Garder ma demande',
    });
    if (!confirmed) return;
    this.saving.set(true);
    this.api.cancelRequest(request.id).subscribe({
      next: () => {
        this.saving.set(false);
        this.flash('Demande annulée.');
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La demande n’a pas pu être annulée.'));
      },
    });
  }

  preview(request: CertificateRequest): void {
    this.api.requestPdf(request.id).subscribe({
      next: (pdf) => this.pdfPreview().open(pdf, this.pdfFileName(request), request.template.name),
      error: () => this.error.set('Le PDF n’a pas pu être généré. Vérifiez le modèle et la fiche employé.'),
    });
  }

  download(request: CertificateRequest): void {
    this.api.requestPdf(request.id).subscribe({
      next: (pdf) => {
        const url = URL.createObjectURL(pdf);
        const link = document.createElement('a');
        link.href = url;
        link.download = this.pdfFileName(request);
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      },
      error: () => this.error.set('Le PDF n’a pas pu être généré. Vérifiez le modèle et la fiche employé.'),
    });
  }

  private pdfFileName(request: CertificateRequest): string {
    return `${request.template.code.toLowerCase()}-${request.employee.employeeNumber}.pdf`;
  }

  private flash(message: string): void {
    this.error.set('');
    this.success.set(message);
    setTimeout(() => this.success.set(''), 4000);
  }
}
