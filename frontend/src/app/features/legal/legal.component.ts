import { Component, OnInit, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin, Observable } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  LegalApiService,
  LegalDeadline,
  LegalDeadlineStatus,
  LegalRecord,
  LegalRecordStatus,
  LegalRecordType,
} from '../../core/legal/legal-api.service';

import { PaginatorComponent, pager } from '../../shared/pagination';
import { FocusTargetDirective, revealFocus } from '../../shared/focus-target';
import { previewCode } from '../../shared/sequential-code';

@Component({
  selector: 'app-legal',
  imports: [PaginatorComponent, FocusTargetDirective, ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">ADMINISTRATION</p>
        <h1>Juridique</h1>
        <p>Contrats, dossiers, documents PDF et échéances.</p>
      </div>
      <button class="secondary" type="button" (click)="load()">Actualiser</button>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }
    @if (success()) {
      <p class="notice success" role="status">{{ success() }}</p>
    }
    <p class="notice disclaimer">
      Les échéances ouvertes sont notifiées dans l’application aux responsables RH lorsqu’elles
      approchent (7 jours) ou sont dépassées. Les documents PDF sont stockés sur le serveur et
      accessibles uniquement aux utilisateurs autorisés.
    </p>

    @if (loading()) {
      <p class="empty-state">Chargement des dossiers juridiques...</p>
    } @else {
      @if (isManager()) {
        <section class="panel">
          <h2>Créer un dossier ou contrat</h2>
          <form class="form-grid" [formGroup]="recordForm" (ngSubmit)="saveRecord()">
            <label for="record-type">Type</label>
            <select id="record-type" formControlName="type">
              <option value="CONTRACT">Contrat</option>
              <option value="DOSSIER">Dossier</option>
            </select>
            <label for="record-reference">Référence <small class="auto-code-hint">(automatique)</small></label>
            <input id="record-reference" class="auto-code" [value]="nextRecordReference()" readonly title="Attribuée automatiquement à l’enregistrement" />
            <label for="record-title">Titre</label>
            <input id="record-title" formControlName="title" maxlength="180" />
            <label for="record-counterparty">Partie concernée (facultatif)</label>
            <input id="record-counterparty" formControlName="counterparty" maxlength="160" />
            <label for="record-description">Description (facultative)</label>
            <textarea id="record-description" formControlName="description" rows="3"></textarea>
            <label for="record-start-date">Date de début (facultative)</label>
            <input id="record-start-date" type="date" formControlName="startDate" />
            <label for="record-end-date">Date de fin (facultative)</label>
            <input id="record-end-date" type="date" formControlName="endDate" />
            <div class="form-actions">
              <button type="submit" [disabled]="recordForm.invalid || saving()">
                Créer le dossier
              </button>
            </div>
          </form>
        </section>

        <section class="panel">
          <h2>Ajouter une échéance</h2>
          <form class="form-grid" [formGroup]="deadlineForm" (ngSubmit)="saveDeadline()">
            <label for="deadline-record">Dossier lié (facultatif)</label>
            <select id="deadline-record" formControlName="recordId">
              <option value="">Aucun dossier lié</option>
              @for (record of records(); track record.id) {
                <option [value]="record.id">{{ record.reference }} — {{ record.title }}</option>
              }
            </select>
            <label for="deadline-title">Titre</label>
            <input id="deadline-title" formControlName="title" maxlength="180" />
            <label for="deadline-description">Description (facultative)</label>
            <textarea id="deadline-description" formControlName="description" rows="2"></textarea>
            <label for="deadline-date">Date d’échéance</label>
            <input id="deadline-date" type="date" formControlName="dueDate" />
            <div class="form-actions">
              <button type="submit" [disabled]="deadlineForm.invalid || saving()">
                Ajouter l’échéance
              </button>
            </div>
          </form>
        </section>
      }

      <section class="panel">
        <h2>Échéances</h2>
        @if (deadlines().length === 0) {
          <p class="empty-state">Aucune échéance enregistrée.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Échéance</th>
                  <th>Date</th>
                  <th>Dossier</th>
                  <th>Statut</th>
                  <th>Notification</th>
                  @if (isManager()) {
                    <th>Action</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (deadline of deadlinesPager.items(); track deadline.id) {
                  <tr [appFocusTarget]="deadline.id">
                    <td>
                      <strong>{{ deadline.title }}</strong>
                      @if (deadline.description) {
                        <span class="subline">{{ deadline.description }}</span>
                      }
                    </td>
                    <td>{{ displayDate(deadline.dueDate) }}</td>
                    <td>
                      @if (deadline.record) {
                        {{ deadline.record.reference }} — {{ deadline.record.title }}
                      } @else {
                        —
                      }
                    </td>
                    <td>{{ deadlineStatusLabel(deadline.status) }}</td>
                    <td>
                      @if (deadline.status === 'OPEN' && deadline.alertSentAt) {
                        Envoyée
                      } @else if (deadline.status === 'OPEN') {
                        En attente
                      } @else {
                        —
                      }
                    </td>
                    @if (isManager()) {
                      <td class="actions">
                        @if (deadline.status === 'OPEN') {
                          <span class="action-icons">
                            <button class="action-icon" type="button" (click)="beginDeadlineEdit(deadline)" [disabled]="saving()" aria-label="Modifier l’échéance" title="Modifier">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                            </button>
                            <button class="action-icon is-success" type="button" (click)="updateDeadlineStatus(deadline, 'COMPLETED')" [disabled]="saving()" aria-label="Marquer l’échéance comme terminée" title="Terminer">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></svg>
                            </button>
                            <button class="action-icon is-danger" type="button" (click)="updateDeadlineStatus(deadline, 'CANCELLED')" [disabled]="saving()" aria-label="Annuler l’échéance" title="Annuler l’échéance">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg>
                            </button>
                          </span>
                        }
                      </td>
                    }
                  </tr>
                  @if (editingDeadlineId() === deadline.id) {
                    <tr>
                      <td colspan="6">
                        <form
                          class="inline-edit-grid"
                          [formGroup]="deadlineEditForm"
                          (ngSubmit)="saveDeadlineEdit(deadline)"
                        >
                          <input
                            aria-label="Titre de l’échéance"
                            formControlName="title"
                            maxlength="180"
                          />
                          <textarea
                            aria-label="Description de l’échéance"
                            formControlName="description"
                            rows="2"
                          ></textarea>
                          <input
                            aria-label="Date d’échéance"
                            type="date"
                            formControlName="dueDate"
                          />
                          <button type="submit" [disabled]="deadlineEditForm.invalid || saving()">
                            Enregistrer
                          </button>
                          <button
                            class="secondary"
                            type="button"
                            (click)="editingDeadlineId.set(null)"
                          >
                            Annuler
                          </button>
                        </form>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="deadlinesPager" label="échéances" />
        }
      </section>

      <section class="panel">
        <h2>Contrats et dossiers</h2>
        @if (records().length === 0) {
          <p class="empty-state">Aucun dossier juridique.</p>
        } @else {
          <div class="record-list">
            @for (record of records(); track record.id) {
              <article class="record-card">
                <div class="record-heading">
                  <div>
                    <span class="type-chip">{{ recordTypeLabel(record.type) }}</span>
                    <h3>{{ record.title }}</h3>
                    <p class="record-meta">
                      {{ record.reference }}
                      @if (record.counterparty) {
                        · {{ record.counterparty }}
                      }
                      · {{ recordStatusLabel(record.status) }}
                    </p>
                  </div>
                  @if (isManager()) {
                    <div class="actions action-icons">
                      <button class="action-icon" type="button" (click)="beginRecordEdit(record)" [disabled]="saving()" [attr.aria-label]="'Modifier ' + record.title" title="Modifier">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                      </button>
                      @if (record.status !== 'ACTIVE') {
                        <button class="action-icon is-success" type="button" (click)="updateRecordStatus(record, 'ACTIVE')" [disabled]="saving()" [attr.aria-label]="'Réactiver ' + record.title" title="Réactiver">
                          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg>
                        </button>
                      }
                      @if (record.status === 'ACTIVE') {
                        <button class="action-icon" type="button" (click)="updateRecordStatus(record, 'CLOSED')" [disabled]="saving()" [attr.aria-label]="'Clôturer ' + record.title" title="Clôturer">
                          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
                        </button>
                        <button class="action-icon" type="button" (click)="updateRecordStatus(record, 'ARCHIVED')" [disabled]="saving()" [attr.aria-label]="'Archiver ' + record.title" title="Archiver">
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v4H3zM5 8v12h14V8M10 12h4" /></svg>
                        </button>
                      }
                    </div>
                  }
                </div>
                @if (editingRecordId() === record.id) {
                  <form
                    class="record-editor"
                    [formGroup]="recordEditForm"
                    (ngSubmit)="saveRecordEdit(record)"
                  >
                    <label>
                      Titre
                      <input formControlName="title" maxlength="180" />
                    </label>
                    <label>
                      Partie concernée
                      <input formControlName="counterparty" maxlength="160" />
                    </label>
                    <label>
                      Description
                      <textarea formControlName="description" rows="3"></textarea>
                    </label>
                    <label>
                      Date de début
                      <input type="date" formControlName="startDate" />
                    </label>
                    <label>
                      Date de fin
                      <input type="date" formControlName="endDate" />
                    </label>
                    <div class="actions">
                      <button type="submit" [disabled]="recordEditForm.invalid || saving()">
                        Enregistrer
                      </button>
                      <button class="secondary" type="button" (click)="editingRecordId.set(null)">
                        Annuler
                      </button>
                    </div>
                  </form>
                }
                @if (record.description) {
                  <p>{{ record.description }}</p>
                }
                @if (record.startDate || record.endDate) {
                  <p class="record-meta">
                    Période :
                    {{ record.startDate ? displayDate(record.startDate) : '—' }} –
                    {{ record.endDate ? displayDate(record.endDate) : '—' }}
                  </p>
                }
                <div class="document-area">
                  <h4>Documents PDF ({{ record.documents.length }})</h4>
                  @if (record.documents.length > 0) {
                    <ul>
                      @for (document of record.documents; track document.id) {
                        <li>
                          <button
                            class="link-button"
                            type="button"
                            (click)="downloadDocument(record, document.id, document.originalName)"
                          >
                            {{ document.originalName }}
                          </button>
                          <small>{{ formatBytes(document.sizeBytes) }}</small>
                        </li>
                      }
                    </ul>
                  } @else {
                    <p class="helper-text">Aucun document associé.</p>
                  }
                  @if (isManager()) {
                    <label class="upload-control">
                      Ajouter un PDF
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        (change)="uploadDocument(record, $event)"
                        [disabled]="saving()"
                      />
                    </label>
                    <small class="helper-text">PDF uniquement, taille maximale 10 Mo.</small>
                  }
                </div>
              </article>
            }
          </div>
        }
      </section>
    }
  `,
  styles: `
    .page-heading {
      align-items: center;
      display: flex;
      justify-content: space-between;
      margin-bottom: 1.5rem;
    }
    .page-heading h1 {
      color: var(--text);
      font-size: 2rem;
      margin: 0.35rem 0;
    }
    .page-heading p:last-child,
    .helper-text,
    .empty-state,
    .record-meta {
      color: var(--text-3);
    }
    .eyebrow {
      color: var(--text-3);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
    .panel,
    .record-card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 0.9rem;
      margin-bottom: 1.25rem;
      padding: 1.25rem;
    }
    .panel h2 {
      margin-top: 0;
    }
    .form-grid {
      align-items: center;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(160px, 220px) minmax(240px, 1fr);
      max-width: 950px;
    }
    label {
      color: var(--text-2);
      font-size: 0.85rem;
    }
    input,
    select,
    textarea {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 0.45rem;
      color: var(--text);
      font: inherit;
      min-height: 2.45rem;
      padding: 0.55rem 0.65rem;
      width: 100%;
    }
    textarea {
      resize: vertical;
    }
    button {
      background: var(--accent);
      border: 1px solid var(--accent);
      border-radius: 0.45rem;
      color: #fff;
      cursor: pointer;
      font: inherit;
      padding: 0.5rem 0.7rem;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }
    .secondary {
      background: var(--surface);
      border-color: var(--line);
      color: var(--text-2);
    }
    .danger {
      background: var(--surface);
      border-color: var(--danger-line);
      color: var(--danger-text);
    }
    .form-actions {
      grid-column: 2;
    }
    .table-wrap {
      overflow-x: auto;
    }
    table {
      border-collapse: collapse;
      min-width: 760px;
      width: 100%;
    }
    th,
    td {
      border-bottom: 1px solid var(--divider);
      padding: 0.7rem 0.55rem;
      text-align: left;
      vertical-align: top;
    }
    th {
      color: var(--text-2);
      font-size: 0.8rem;
    }
    td {
      color: var(--text);
      font-size: 0.86rem;
    }
    .subline {
      color: var(--text-3);
      display: block;
      margin-top: 0.3rem;
    }
    .actions,
    .record-heading {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
      justify-content: space-between;
    }
    .inline-edit-grid,
    .record-editor {
      display: grid;
      gap: 0.6rem;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    }
    .record-editor {
      border-bottom: 1px solid var(--divider);
      margin: 0.9rem 0;
      padding-bottom: 0.9rem;
    }
    .record-editor label {
      display: grid;
      gap: 0.35rem;
    }
    .record-editor .actions {
      align-self: end;
      justify-content: flex-start;
    }
    .record-card h3 {
      margin: 0.45rem 0 0.25rem;
    }
    .record-meta {
      margin: 0.25rem 0;
    }
    .type-chip {
      background: var(--accent-soft);
      border-radius: 999px;
      color: var(--accent-text);
      font-size: 0.75rem;
      padding: 0.25rem 0.55rem;
    }
    .document-area {
      border-top: 1px solid var(--divider);
      margin-top: 1rem;
      padding-top: 0.75rem;
    }
    .document-area h4 {
      margin: 0 0 0.5rem;
    }
    .document-area ul {
      list-style: none;
      margin: 0.25rem 0 0.8rem;
      padding: 0;
    }
    .document-area li {
      align-items: center;
      border-bottom: 1px solid var(--divider);
      display: flex;
      gap: 0.6rem;
      justify-content: space-between;
      padding: 0.45rem 0;
    }
    .link-button {
      background: none;
      border: 0;
      color: var(--accent-text);
      padding: 0;
      text-align: left;
      text-decoration: underline;
    }
    .upload-control {
      align-items: center;
      background: var(--surface-2);
      border: 1px dashed var(--line-strong);
      border-radius: 0.5rem;
      cursor: pointer;
      display: flex;
      gap: 0.7rem;
      margin: 0.65rem 0 0.35rem;
      max-width: 460px;
      padding: 0.55rem 0.7rem;
    }
    .upload-control input {
      border: 0;
      min-height: auto;
      padding: 0;
    }
    .disclaimer {
      background: var(--accent-soft);
      border: 1px solid var(--accent-line);
      border-radius: 0.65rem;
      color: var(--accent-text);
      line-height: 1.55;
      margin-bottom: 1rem;
      padding: 0.8rem 1rem;
    }
    @media (max-width: 650px) {
      .form-grid {
        grid-template-columns: 1fr;
      }
      .form-actions {
        grid-column: 1;
      }
      .panel,
      .record-card {
        padding: 0.9rem;
      }
    }
  `,
})
export class LegalComponent implements OnInit {
  /** Pagination du tableau (échéances). */
  readonly deadlinesPager = pager(() => this.deadlines());
  private readonly api = inject(LegalApiService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('legal.manage');

  readonly records = signal<LegalRecord[]>([]);
  readonly deadlines = signal<LegalDeadline[]>([]);
  readonly editingRecordId = signal<string | null>(null);
  readonly editingDeadlineId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly recordForm = new FormGroup({
    type: new FormControl<LegalRecordType>('CONTRACT', { nonNullable: true }),
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(180)],
    }),
    counterparty: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(160)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(4000)],
    }),
    startDate: new FormControl('', { nonNullable: true }),
    endDate: new FormControl('', { nonNullable: true }),
  });

  readonly deadlineForm = new FormGroup({
    recordId: new FormControl('', { nonNullable: true }),
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(180)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(2000)],
    }),
    dueDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  readonly recordEditForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(180)],
    }),
    counterparty: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(160)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(4000)],
    }),
    startDate: new FormControl('', { nonNullable: true }),
    endDate: new FormControl('', { nonNullable: true }),
  });

  readonly deadlineEditForm = new FormGroup({
    title: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(180)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(2000)],
    }),
    dueDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  constructor() {
    // Clic sur une alerte d'échéance : l'échéance, sur la bonne page du tableau.
    revealFocus((id) => this.deadlinesPager.reveal((deadline) => deadline.id === id));
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({ records: this.api.records(), deadlines: this.api.deadlines() }).subscribe({
      next: (result) => {
        this.records.set(result.records);
        this.deadlines.set(result.deadlines);
      },
      error: () => {
        this.error.set('Impossible de charger les dossiers et échéances juridiques.');
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }

  /** Aperçu de la référence attribuée automatiquement (JUR-0001…). */
  nextRecordReference(): string {
    return previewCode('legalRecord', this.records().map((record) => record.reference));
  }

  saveRecord(): void {
    if (this.recordForm.invalid || this.saving()) {
      this.recordForm.markAllAsTouched();
      return;
    }
    const value = this.recordForm.getRawValue();
    this.run(
      this.api.createRecord({
        ...value,
        title: value.title.trim(),
        counterparty: value.counterparty.trim(),
        description: value.description.trim(),
        startDate: value.startDate || undefined,
        endDate: value.endDate || undefined,
      }),
      'Le dossier n’a pas pu être créé. Vérifiez ses dates.',
      (record) => {
        this.recordForm.reset({
          type: 'CONTRACT',
          title: '',
          counterparty: '',
          description: '',
          startDate: '',
          endDate: '',
        });
        this.success.set(`Le dossier ${record.reference} a été créé.`);
        this.load();
      },
    );
  }

  saveDeadline(): void {
    if (this.deadlineForm.invalid || this.saving()) {
      this.deadlineForm.markAllAsTouched();
      return;
    }
    const value = this.deadlineForm.getRawValue();
    this.run(
      this.api.createDeadline({
        recordId: value.recordId || undefined,
        title: value.title.trim(),
        description: value.description.trim(),
        dueDate: value.dueDate,
      }),
      'L’échéance n’a pas pu être créée. Vérifiez la date et le dossier lié.',
      () => {
        this.deadlineForm.reset({ recordId: '', title: '', description: '', dueDate: '' });
        this.success.set('L’échéance a été créée.');
        this.load();
      },
    );
  }

  updateDeadlineStatus(deadline: LegalDeadline, status: LegalDeadlineStatus): void {
    this.run(
      this.api.updateDeadline(deadline.id, { status }),
      'Le statut de l’échéance n’a pas pu être modifié.',
      () => {
        this.success.set(`Échéance mise à jour : ${this.deadlineStatusLabel(status)}.`);
        this.load();
      },
    );
  }

  beginDeadlineEdit(deadline: LegalDeadline): void {
    this.editingDeadlineId.set(deadline.id);
    this.deadlineEditForm.setValue({
      title: deadline.title,
      description: deadline.description ?? '',
      dueDate: this.dateInputValue(deadline.dueDate),
    });
  }

  saveDeadlineEdit(deadline: LegalDeadline): void {
    if (this.deadlineEditForm.invalid || this.saving()) return;
    const value = this.deadlineEditForm.getRawValue();
    this.run(
      this.api.updateDeadline(deadline.id, {
        title: value.title.trim(),
        description: value.description.trim() || null,
        dueDate: value.dueDate,
      }),
      'L’échéance n’a pas pu être modifiée.',
      () => {
        this.editingDeadlineId.set(null);
        this.success.set('L’échéance a été modifiée.');
        this.load();
      },
    );
  }

  beginRecordEdit(record: LegalRecord): void {
    this.editingRecordId.set(record.id);
    this.recordEditForm.setValue({
      title: record.title,
      counterparty: record.counterparty ?? '',
      description: record.description ?? '',
      startDate: record.startDate ? this.dateInputValue(record.startDate) : '',
      endDate: record.endDate ? this.dateInputValue(record.endDate) : '',
    });
  }

  saveRecordEdit(record: LegalRecord): void {
    if (this.recordEditForm.invalid || this.saving()) return;
    const value = this.recordEditForm.getRawValue();
    this.run(
      this.api.updateRecord(record.id, {
        title: value.title.trim(),
        counterparty: value.counterparty.trim() || null,
        description: value.description.trim() || null,
        startDate: value.startDate || null,
        endDate: value.endDate || null,
      }),
      'Le dossier n’a pas pu être modifié. Vérifiez la période saisie.',
      () => {
        this.editingRecordId.set(null);
        this.success.set('Le dossier a été modifié.');
        this.load();
      },
    );
  }

  updateRecordStatus(record: LegalRecord, status: LegalRecordStatus): void {
    this.run(
      this.api.updateRecord(record.id, { status }),
      'Le statut du dossier n’a pas pu être modifié.',
      () => {
        this.success.set(`Dossier mis à jour : ${this.recordStatusLabel(status)}.`);
        this.load();
      },
    );
  }

  uploadDocument(record: LegalRecord, event: Event): void {
    if (!(event.target instanceof HTMLInputElement)) return;
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.type !== 'application/pdf' || !file.name.toLowerCase().endsWith('.pdf')) {
      this.error.set('Sélectionnez un fichier PDF.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      this.error.set('Le fichier dépasse la taille maximale de 10 Mo.');
      return;
    }
    this.run(
      this.api.uploadDocument(record.id, file),
      'Le document PDF n’a pas pu être ajouté.',
      () => {
        this.success.set('Le document PDF a été ajouté.');
        this.load();
      },
    );
  }

  downloadDocument(record: LegalRecord, documentId: string, originalName: string): void {
    this.api.downloadDocument(record.id, documentId).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = originalName;
        anchor.click();
        URL.revokeObjectURL(url);
      },
      error: () => this.error.set('Le document n’a pas pu être téléchargé.'),
    });
  }

  recordTypeLabel(type: LegalRecordType): string {
    return type === 'CONTRACT' ? 'Contrat' : 'Dossier';
  }

  recordStatusLabel(status: LegalRecordStatus): string {
    if (status === 'ACTIVE') return 'Actif';
    if (status === 'CLOSED') return 'Clôturé';
    return 'Archivé';
  }

  deadlineStatusLabel(status: LegalDeadlineStatus): string {
    if (status === 'OPEN') return 'Ouverte';
    if (status === 'COMPLETED') return 'Terminée';
    return 'Annulée';
  }

  displayDate(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(value));
  }

  formatBytes(value: number): string {
    return `${(value / 1024 / 1024).toFixed(2)} Mo`;
  }

  private dateInputValue(value: string): string {
    return new Date(value).toISOString().slice(0, 10);
  }

  private run<T>(
    request: Observable<T>,
    errorMessage: string,
    onSuccess: (value: T) => void,
  ): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: onSuccess,
      error: () => {
        this.error.set(errorMessage);
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }
}
