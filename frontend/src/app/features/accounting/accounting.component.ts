import { Component, OnInit, inject, signal } from '@angular/core';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin, Observable } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  Account,
  AccountCategory,
  AccountingApiService,
  FinancialMovement,
  FinancialMovementType,
  Journal,
  JournalEntry,
} from '../../core/accounting/accounting-api.service';

import { PaginatorComponent, pager } from '../../shared/pagination';
import { ACCOUNT_CLASS_BASE, nextAccountCode, previewCode } from '../../shared/sequential-code';

@Component({
  selector: 'app-accounting',
  imports: [PaginatorComponent, ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">FINANCE</p>
        <h1>Comptabilité</h1>
        <p>Plan de comptes, journaux, écritures, dépenses et recettes.</p>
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
      Comptabilité interne en TND. Les comptes initiaux sont personnalisables et ne constituent pas
      une certification du plan comptable tunisien. Aucun impôt ou calcul de TVA n’est automatisé.
    </p>

    @if (loading()) {
      <p class="empty-state">Chargement des données comptables...</p>
    } @else {
      <section class="panel">
        <div class="section-title">
          <div>
            <h2>Plan comptable</h2>
            <p class="helper-text">
              Les comptes utilisés dans des écritures sont conservés; désactivez-les pour empêcher
              leur réutilisation.
            </p>
          </div>
        </div>
        @if (isManager()) {
          <form class="form-grid" [formGroup]="accountForm" (ngSubmit)="saveAccount()">
            <label for="account-code">Code <small class="auto-code-hint">(automatique)</small></label>
            <input id="account-code" class="auto-code" [value]="nextAccountCode()" readonly title="Attribué automatiquement à l’enregistrement" />
            <label for="account-name">Nom du compte</label>
            <input id="account-name" formControlName="name" maxlength="120" />
            <label for="account-category">Catégorie</label>
            <select id="account-category" formControlName="category">
              @for (category of categories; track category.value) {
                <option [value]="category.value">{{ category.label }}</option>
              }
            </select>
            <label for="account-description">Description (facultative)</label>
            <input id="account-description" formControlName="description" maxlength="500" />
            <div class="form-actions">
              <button type="submit" [disabled]="accountForm.invalid || saving()">
                Ajouter le compte
              </button>
            </div>
          </form>
        }
        @if (accounts().length === 0) {
          <p class="empty-state">Aucun compte comptable.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Compte</th>
                  <th>Catégorie</th>
                  <th>État</th>
                  @if (isManager()) {
                    <th>Action</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (account of accountsPager.items(); track account.id) {
                  <tr>
                    <td>{{ account.code }}</td>
                    <td>
                      @if (editingAccountId() === account.id) {
                        <form
                          class="inline-editor"
                          [formGroup]="accountEditForm"
                          (ngSubmit)="saveAccountEdit(account)"
                        >
                          <input
                            aria-label="Nom du compte"
                            formControlName="name"
                            maxlength="120"
                          />
                          <input
                            aria-label="Description du compte"
                            formControlName="description"
                            maxlength="500"
                          />
                          <button type="submit" [disabled]="accountEditForm.invalid || saving()">
                            Enregistrer
                          </button>
                          <button
                            class="secondary"
                            type="button"
                            (click)="editingAccountId.set(null)"
                          >
                            Annuler
                          </button>
                        </form>
                      } @else {
                        {{ account.name }}
                      }
                    </td>
                    <td>{{ categoryLabel(account.category) }}</td>
                    <td>{{ account.isActive ? 'Actif' : 'Inactif' }}</td>
                    @if (isManager()) {
                      <td>
                        <div class="action-icons">
                          @if (editingAccountId() !== account.id) {
                            <button class="action-icon" type="button" (click)="beginAccountEdit(account)" [disabled]="saving()" [attr.aria-label]="'Modifier ' + account.name" title="Modifier">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                            </button>
                          }
                          <button class="action-icon" [class.is-success]="!account.isActive" type="button" (click)="toggleAccount(account)" [disabled]="saving()" [attr.aria-label]="(account.isActive ? 'Désactiver ' : 'Réactiver ') + account.name" [title]="account.isActive ? 'Désactiver' : 'Réactiver'">
                            @if (account.isActive) {
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></svg>
                            } @else {
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg>
                            }
                          </button>
                        </div>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="accountsPager" label="comptes" />
        }
      </section>

      <section class="panel">
        <h2>Journaux</h2>
        @if (isManager()) {
          <form class="form-grid compact" [formGroup]="journalForm" (ngSubmit)="saveJournal()">
            <label for="journal-code">Code du journal <small class="auto-code-hint">(automatique)</small></label>
            <input id="journal-code" class="auto-code" [value]="nextJournalCode()" readonly title="Attribué automatiquement à l’enregistrement" />
            <label for="journal-name">Nom du journal</label>
            <input id="journal-name" formControlName="name" maxlength="120" />
            <label for="journal-description">Description</label>
            <input id="journal-description" formControlName="description" maxlength="500" />
            <div class="form-actions">
              <button type="submit" [disabled]="journalForm.invalid || saving()">
                Ajouter le journal
              </button>
            </div>
          </form>
        }
        @if (journals().length === 0) {
          <p class="empty-state">Aucun journal.</p>
        } @else {
          <div class="journal-list">
            @for (journal of journals(); track journal.id) {
              <div class="managed-row">
                @if (editingJournalId() === journal.id) {
                  <form
                    class="inline-editor"
                    [formGroup]="journalEditForm"
                    (ngSubmit)="saveJournalEdit(journal)"
                  >
                    <input aria-label="Nom du journal" formControlName="name" maxlength="120" />
                    <input
                      aria-label="Description du journal"
                      formControlName="description"
                      maxlength="500"
                    />
                    <button type="submit" [disabled]="journalEditForm.invalid || saving()">
                      Enregistrer
                    </button>
                    <button class="secondary" type="button" (click)="editingJournalId.set(null)">
                      Annuler
                    </button>
                  </form>
                } @else {
                  <span
                    ><strong>{{ journal.code }} — {{ journal.name }}</strong></span
                  >
                }
                <span class="helper-text">{{ journal.isActive ? 'Actif' : 'Inactif' }}</span>
                @if (isManager()) {
                  <span class="action-icons">
                    @if (editingJournalId() !== journal.id) {
                      <button class="action-icon" type="button" (click)="beginJournalEdit(journal)" [disabled]="saving()" [attr.aria-label]="'Modifier ' + journal.name" title="Modifier">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                      </button>
                    }
                    <button class="action-icon" [class.is-success]="!journal.isActive" type="button" (click)="toggleJournal(journal)" [disabled]="saving()" [attr.aria-label]="(journal.isActive ? 'Désactiver ' : 'Réactiver ') + journal.name" [title]="journal.isActive ? 'Désactiver' : 'Réactiver'">
                      @if (journal.isActive) {
                        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></svg>
                      } @else {
                        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg>
                      }
                    </button>
                  </span>
                }
              </div>
            }
          </div>
        }
      </section>

      @if (isManager()) {
        <section class="panel">
          <h2>Dépense ou recette</h2>
          <p class="helper-text">
            L’enregistrement crée une écriture équilibrée en brouillon. Vous devrez la vérifier et
            la valider dans la section des écritures.
          </p>
          <form class="form-grid" [formGroup]="movementForm" (ngSubmit)="saveMovement()">
            <label for="movement-type">Type</label>
            <select id="movement-type" formControlName="type">
              <option value="EXPENSE">Dépense</option>
              <option value="REVENUE">Recette</option>
            </select>
            <label for="movement-reference">Référence <small class="auto-code-hint">(automatique)</small></label>
            <input id="movement-reference" class="auto-code" [value]="nextMovementReference()" readonly title="Attribué automatiquement à l’enregistrement" />
            <label for="movement-description">Description</label>
            <input id="movement-description" formControlName="description" maxlength="500" />
            <label for="movement-counterparty">Tiers (facultatif)</label>
            <input id="movement-counterparty" formControlName="counterparty" maxlength="160" />
            <label for="movement-date">Date</label>
            <input id="movement-date" type="date" formControlName="transactionDate" />
            <label for="movement-amount">Montant (TND)</label>
            <input
              id="movement-amount"
              type="number"
              min="0.001"
              step="0.001"
              formControlName="amount"
            />
            <label for="movement-journal">Journal</label>
            <select id="movement-journal" formControlName="journalId">
              <option value="">Choisir un journal</option>
              @for (journal of activeJournals(); track journal.id) {
                <option [value]="journal.id">{{ journal.code }} — {{ journal.name }}</option>
              }
            </select>
            <label for="movement-debit">Compte débité</label>
            <select id="movement-debit" formControlName="debitAccountId">
              <option value="">Choisir un compte</option>
              @for (account of activeAccounts(); track account.id) {
                <option [value]="account.id">
                  {{ account.code }} — {{ account.name }} ({{ categoryLabel(account.category) }})
                </option>
              }
            </select>
            <label for="movement-credit">Compte crédité</label>
            <select id="movement-credit" formControlName="creditAccountId">
              <option value="">Choisir un compte</option>
              @for (account of activeAccounts(); track account.id) {
                <option [value]="account.id">
                  {{ account.code }} — {{ account.name }} ({{ categoryLabel(account.category) }})
                </option>
              }
            </select>
            <div class="form-actions">
              <button type="submit" [disabled]="movementForm.invalid || saving()">
                Enregistrer en brouillon
              </button>
            </div>
          </form>
        </section>

        <section class="panel">
          <h2>Écriture manuelle</h2>
          <p class="helper-text">
            Cette saisie rapide crée deux lignes du même montant : un débit et un crédit.
          </p>
          <form class="form-grid" [formGroup]="entryForm" (ngSubmit)="saveEntry()">
            <label for="entry-journal">Journal</label>
            <select id="entry-journal" formControlName="journalId">
              <option value="">Choisir un journal</option>
              @for (journal of activeJournals(); track journal.id) {
                <option [value]="journal.id">{{ journal.code }} — {{ journal.name }}</option>
              }
            </select>
            <label for="entry-reference">Référence <small class="auto-code-hint">(automatique)</small></label>
            <input id="entry-reference" class="auto-code" [value]="nextEntryReference()" readonly title="Attribué automatiquement à l’enregistrement" />
            <label for="entry-description">Description</label>
            <input id="entry-description" formControlName="description" maxlength="500" />
            <label for="entry-date">Date</label>
            <input id="entry-date" type="date" formControlName="entryDate" />
            <label for="entry-debit-account">Compte débité</label>
            <select id="entry-debit-account" formControlName="debitAccountId">
              <option value="">Choisir un compte</option>
              @for (account of activeAccounts(); track account.id) {
                <option [value]="account.id">{{ account.code }} — {{ account.name }}</option>
              }
            </select>
            <label for="entry-credit-account">Compte crédité</label>
            <select id="entry-credit-account" formControlName="creditAccountId">
              <option value="">Choisir un compte</option>
              @for (account of activeAccounts(); track account.id) {
                <option [value]="account.id">{{ account.code }} — {{ account.name }}</option>
              }
            </select>
            <label for="entry-amount">Montant débit/crédit (TND)</label>
            <input
              id="entry-amount"
              type="number"
              min="0.001"
              step="0.001"
              formControlName="amount"
            />
            <div class="form-actions">
              <button type="submit" [disabled]="entryForm.invalid || saving()">
                Créer l’écriture
              </button>
            </div>
          </form>
        </section>
      }

      <section class="panel">
        <h2>Écritures comptables</h2>
        @if (entries().length === 0) {
          <p class="empty-state">Aucune écriture.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Journal</th>
                  <th>Référence</th>
                  <th>Description</th>
                  <th>Débit</th>
                  <th>Crédit</th>
                  <th>Statut</th>
                  <th>Lignes</th>
                  @if (isManager()) {
                    <th>Actions</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (entry of entriesPager.items(); track entry.id) {
                  <tr>
                    <td>{{ displayDate(entry.entryDate) }}</td>
                    <td>{{ entry.journal.code }}</td>
                    <td>{{ entry.reference }}</td>
                    <td>{{ entry.description }}</td>
                    <td>{{ formatMoney(entry.debitTotal) }}</td>
                    <td>{{ formatMoney(entry.creditTotal) }}</td>
                    <td>{{ entry.status === 'POSTED' ? 'Validée' : 'Brouillon' }}</td>
                    <td>
                      <details>
                        <summary>{{ entry.lines.length }} ligne(s)</summary>
                        @for (line of entry.lines; track line.id) {
                          <span class="line-detail">
                            {{ line.account.code }} {{ line.account.name }} · D
                            {{ formatMoney(line.debit) }} / C {{ formatMoney(line.credit) }}
                          </span>
                        }
                      </details>
                    </td>
                    @if (isManager()) {
                      <td class="actions">
                        @if (entry.status === 'DRAFT') {
                          <span class="action-icons">
                            <button class="action-icon is-success" type="button" (click)="postEntry(entry)" [disabled]="saving()" aria-label="Valider l’écriture" title="Valider">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></svg>
                            </button>
                            <button class="action-icon is-danger" type="button" (click)="deleteEntry(entry)" [disabled]="saving()" aria-label="Supprimer l’écriture" title="Supprimer">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                            </button>
                          </span>
                        } @else {
                          <small>{{ entry.postedBy?.email ?? '' }}</small>
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="entriesPager" label="écritures" />
          <p class="helper-text">Les 100 écritures les plus récentes sont affichées.</p>
        }
      </section>

      <section class="panel">
        <h2>Dépenses et recettes enregistrées</h2>
        @if (movements().length === 0) {
          <p class="empty-state">Aucun mouvement financier.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Référence</th>
                  <th>Description</th>
                  <th>Tiers</th>
                  <th>Montant</th>
                  <th>Journal</th>
                  <th>Écriture</th>
                </tr>
              </thead>
              <tbody>
                @for (movement of movementsPager.items(); track movement.id) {
                  <tr>
                    <td>{{ displayDate(movement.transactionDate) }}</td>
                    <td>{{ movement.type === 'EXPENSE' ? 'Dépense' : 'Recette' }}</td>
                    <td>{{ movement.reference }}</td>
                    <td>{{ movement.description }}</td>
                    <td>{{ movement.counterparty || '—' }}</td>
                    <td>{{ formatMoney(movement.amount) }}</td>
                    <td>{{ movement.journal.code }}</td>
                    <td>
                      {{ movement.journalEntry.status === 'POSTED' ? 'Validée' : 'Brouillon' }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="movementsPager" label="mouvements" />
        }
      </section>
    }
  `,
  styles: `
    .page-heading,
    .section-title {
      align-items: center;
      display: flex;
      gap: 1rem;
      justify-content: space-between;
    }
    .page-heading {
      margin-bottom: 1.5rem;
    }
    .page-heading h1 {
      color: var(--text);
      font-size: 2rem;
      margin: 0.35rem 0;
    }
    .page-heading p:last-child,
    .helper-text,
    .empty-state {
      color: var(--text-3);
    }
    .eyebrow {
      color: var(--text-3);
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
    .panel {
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
    .form-grid.compact {
      max-width: 780px;
    }
    label {
      color: var(--text-2);
      font-size: 0.85rem;
    }
    input,
    select {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 0.45rem;
      color: var(--text);
      font: inherit;
      min-height: 2.45rem;
      padding: 0.55rem 0.65rem;
      width: 100%;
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
    .journal-list {
      display: grid;
    }
    .managed-row {
      align-items: center;
      border-top: 1px solid var(--divider);
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem;
      justify-content: space-between;
      padding: 0.65rem 0;
    }
    .inline-editor {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      min-width: 280px;
    }
    .inline-editor input {
      max-width: 220px;
    }
    .table-wrap {
      overflow-x: auto;
    }
    table {
      border-collapse: collapse;
      min-width: 820px;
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
    .actions {
      white-space: nowrap;
    }
    details summary {
      cursor: pointer;
    }
    .line-detail {
      display: block;
      font-size: 0.75rem;
      margin-top: 0.35rem;
    }
    .disclaimer {
      background: var(--warning-soft);
      border: 1px solid var(--warning-line);
      border-radius: 0.65rem;
      color: var(--warning-text);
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
      .section-title {
        align-items: flex-start;
      }
      .panel {
        padding: 0.9rem;
      }
    }
  `,
})
export class AccountingComponent implements OnInit {
  /** Pagination du tableau (comptes). */
  readonly accountsPager = pager(() => this.accounts());
  /** Pagination du tableau (écritures). */
  readonly entriesPager = pager(() => this.entries());
  /** Pagination du tableau (mouvements). */
  readonly movementsPager = pager(() => this.movements());
  private readonly api = inject(AccountingApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('accounting.manage');

  readonly accounts = signal<Account[]>([]);
  readonly journals = signal<Journal[]>([]);
  readonly entries = signal<JournalEntry[]>([]);
  readonly movements = signal<FinancialMovement[]>([]);
  readonly editingAccountId = signal<string | null>(null);
  readonly editingJournalId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly categories: Array<{ value: AccountCategory; label: string }> = [
    { value: 'ASSET', label: 'Actif' },
    { value: 'LIABILITY', label: 'Passif' },
    { value: 'EQUITY', label: 'Capitaux propres' },
    { value: 'REVENUE', label: 'Produit' },
    { value: 'EXPENSE', label: 'Charge' },
  ];

  readonly accountForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    }),
    category: new FormControl<AccountCategory>('EXPENSE', { nonNullable: true }),
    description: new FormControl('', { nonNullable: true }),
  });

  readonly journalForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    }),
    description: new FormControl('', { nonNullable: true }),
  });

  readonly accountEditForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    }),
    description: new FormControl('', { nonNullable: true }),
  });

  readonly journalEditForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    }),
    description: new FormControl('', { nonNullable: true }),
  });

  readonly entryForm = new FormGroup({
    journalId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(3), Validators.maxLength(500)],
    }),
    entryDate: new FormControl(this.today(), {
      nonNullable: true,
      validators: [Validators.required],
    }),
    debitAccountId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    creditAccountId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    amount: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(0.001),
      Validators.max(2_000_000),
    ]),
  });

  readonly movementForm = new FormGroup({
    type: new FormControl<FinancialMovementType>('EXPENSE', { nonNullable: true }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(3), Validators.maxLength(500)],
    }),
    counterparty: new FormControl('', { nonNullable: true }),
    transactionDate: new FormControl(this.today(), {
      nonNullable: true,
      validators: [Validators.required],
    }),
    amount: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(0.001),
      Validators.max(2_000_000),
    ]),
    journalId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    debitAccountId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    creditAccountId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      accounts: this.api.accounts(),
      journals: this.api.journals(),
      entries: this.api.entries(),
      movements: this.api.movements(),
    }).subscribe({
      next: (result) => {
        this.accounts.set(result.accounts);
        this.journals.set(result.journals);
        this.entries.set(result.entries);
        this.movements.set(result.movements);
        const journalId = this.activeJournals()[0]?.id ?? '';
        if (
          !this.journals().some((journal) => journal.id === this.entryForm.controls.journalId.value)
        ) {
          this.entryForm.controls.journalId.setValue(journalId);
        }
        if (
          !this.journals().some(
            (journal) => journal.id === this.movementForm.controls.journalId.value,
          )
        ) {
          this.movementForm.controls.journalId.setValue(journalId);
        }
        const accountId = this.activeAccounts()[0]?.id ?? '';
        if (
          !this.accounts().some(
            (account) => account.id === this.entryForm.controls.debitAccountId.value,
          )
        ) {
          this.entryForm.controls.debitAccountId.setValue(accountId);
        }
        if (
          !this.accounts().some(
            (account) => account.id === this.entryForm.controls.creditAccountId.value,
          )
        ) {
          this.entryForm.controls.creditAccountId.setValue(
            this.activeAccounts()[1]?.id ?? accountId,
          );
        }
      },
      error: () => {
        this.error.set('Impossible de charger les données comptables.');
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }

  activeAccounts(): Account[] {
    return this.accounts().filter((account) => account.isActive);
  }

  activeJournals(): Journal[] {
    return this.journals().filter((journal) => journal.isActive);
  }

  categoryLabel(category: AccountCategory): string {
    return this.categories.find((item) => item.value === category)?.label ?? category;
  }

  /** Aperçus des codes attribués automatiquement par le serveur. */
  nextAccountCode(): string {
    return nextAccountCode(
      ACCOUNT_CLASS_BASE[this.accountForm.controls.category.value],
      this.accounts().map((account) => account.code),
    );
  }

  nextJournalCode(): string {
    return previewCode('journal', this.journals().map((journal) => journal.code));
  }

  nextEntryReference(): string {
    return previewCode('journalEntry', this.entries().map((entry) => entry.reference));
  }

  nextMovementReference(): string {
    return previewCode('movement', this.movements().map((movement) => movement.reference));
  }

  saveAccount(): void {
    if (this.accountForm.invalid || this.saving()) {
      this.accountForm.markAllAsTouched();
      return;
    }
    const value = this.accountForm.getRawValue();
    this.run(
      this.api.createAccount({
        ...value,
        name: value.name.trim(),
        description: value.description.trim(),
      }),
      'Le compte n’a pas pu être créé.',
      (account) => {
        this.accountForm.reset({
          name: '',
          category: 'EXPENSE',
          description: '',
        });
        this.success.set(`Le compte ${account.code} a été créé.`);
        this.load();
      },
    );
  }

  toggleAccount(account: Account): void {
    this.run(
      this.api.updateAccount(account.id, { isActive: !account.isActive }),
      'Le statut du compte n’a pas pu être modifié.',
      () => {
        this.success.set(account.isActive ? 'Compte désactivé.' : 'Compte réactivé.');
        this.load();
      },
    );
  }

  beginAccountEdit(account: Account): void {
    this.editingAccountId.set(account.id);
    this.accountEditForm.setValue({
      name: account.name,
      description: account.description ?? '',
    });
  }

  saveAccountEdit(account: Account): void {
    if (this.accountEditForm.invalid || this.saving()) return;
    const value = this.accountEditForm.getRawValue();
    this.run(
      this.api.updateAccount(account.id, {
        name: value.name.trim(),
        description: value.description.trim(),
      }),
      'Le compte n’a pas pu être modifié.',
      () => {
        this.editingAccountId.set(null);
        this.success.set('Le compte a été modifié.');
        this.load();
      },
    );
  }

  saveJournal(): void {
    if (this.journalForm.invalid || this.saving()) {
      this.journalForm.markAllAsTouched();
      return;
    }
    const value = this.journalForm.getRawValue();
    this.run(
      this.api.createJournal({
        ...value,
        name: value.name.trim(),
        description: value.description.trim(),
      }),
      'Le journal n’a pas pu être créé.',
      (journal) => {
        this.journalForm.reset({ name: '', description: '' });
        this.success.set(`Le journal ${journal.code} a été créé.`);
        this.load();
      },
    );
  }

  toggleJournal(journal: Journal): void {
    this.run(
      this.api.updateJournal(journal.id, { isActive: !journal.isActive }),
      'Le statut du journal n’a pas pu être modifié.',
      () => {
        this.success.set(journal.isActive ? 'Journal désactivé.' : 'Journal réactivé.');
        this.load();
      },
    );
  }

  beginJournalEdit(journal: Journal): void {
    this.editingJournalId.set(journal.id);
    this.journalEditForm.setValue({
      name: journal.name,
      description: journal.description ?? '',
    });
  }

  saveJournalEdit(journal: Journal): void {
    if (this.journalEditForm.invalid || this.saving()) return;
    const value = this.journalEditForm.getRawValue();
    this.run(
      this.api.updateJournal(journal.id, {
        name: value.name.trim(),
        description: value.description.trim(),
      }),
      'Le journal n’a pas pu être modifié.',
      () => {
        this.editingJournalId.set(null);
        this.success.set('Le journal a été modifié.');
        this.load();
      },
    );
  }

  saveEntry(): void {
    if (this.entryForm.invalid || this.saving()) {
      this.entryForm.markAllAsTouched();
      return;
    }
    const value = this.entryForm.getRawValue();
    if (value.amount === null) return;
    this.run(
      this.api.createEntry({
        journalId: value.journalId,
        description: value.description.trim(),
        entryDate: value.entryDate,
        lines: [
          { accountId: value.debitAccountId, debit: value.amount },
          { accountId: value.creditAccountId, credit: value.amount },
        ],
      }),
      'L’écriture n’a pas pu être créée. Vérifiez les comptes et les montants.',
      (entry) => {
        this.entryForm.controls.description.setValue('');
        this.entryForm.controls.amount.setValue(null);
        this.success.set(`L’écriture équilibrée ${entry.reference} a été créée en brouillon.`);
        this.load();
      },
    );
  }

  saveMovement(): void {
    if (this.movementForm.invalid || this.saving()) {
      this.movementForm.markAllAsTouched();
      return;
    }
    const value = this.movementForm.getRawValue();
    if (value.amount === null) return;
    this.run(
      this.api.createMovement({
        ...value,
        description: value.description.trim(),
        counterparty: value.counterparty.trim(),
        amount: value.amount,
      }),
      'Le mouvement n’a pas pu être créé. Vérifiez les comptes compatibles avec son type.',
      (movement) => {
        this.movementForm.controls.description.setValue('');
        this.movementForm.controls.counterparty.setValue('');
        this.movementForm.controls.amount.setValue(null);
        this.success.set(`Le mouvement ${movement.reference} et son écriture brouillon ont été enregistrés.`);
        this.load();
      },
    );
  }

  async postEntry(entry: JournalEntry): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Valider cette écriture ?',
      message: 'Une fois validée, l’écriture ne pourra plus être supprimée.',
      details: [{ label: 'Référence', value: entry.reference }],
      confirmLabel: 'Valider',
      tone: 'warning',
    });
    if (!confirmed) return;
    this.run(this.api.postEntry(entry.id), 'L’écriture n’a pas pu être validée.', () => {
      this.success.set(`L’écriture ${entry.reference} a été validée.`);
      this.load();
    });
  }

  async deleteEntry(entry: JournalEntry): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce brouillon ?',
      message: 'Cette action est définitive.',
      details: [{ label: 'Référence', value: entry.reference }],
    });
    if (!confirmed) return;
    this.run(
      this.api.deleteDraftEntry(entry.id),
      'Seules les écritures brouillon peuvent être supprimées.',
      () => {
        this.success.set('Le brouillon a été supprimé.');
        this.load();
      },
    );
  }

  formatMoney(value: number): string {
    return new Intl.NumberFormat('fr-TN', {
      style: 'currency',
      currency: 'TND',
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(value);
  }

  displayDate(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(value));
  }

  private today(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate(),
    ).padStart(2, '0')}`;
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
