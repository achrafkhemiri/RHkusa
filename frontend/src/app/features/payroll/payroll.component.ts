import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin, Observable } from 'rxjs';
import {
  PayrollApiService,
  PayrollEmployee,
  PayrollItemType,
  PayrollPeriod,
  PayrollPeriodStatus,
  PayrollPeriodSummary,
  SalarySetting,
} from '../../core/payroll/payroll-api.service';

import { PaginatorComponent, pager } from '../../shared/pagination';

@Component({
  selector: 'app-payroll',
  imports: [PaginatorComponent, ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">RÉMUNÉRATION</p>
        <h1>Paie</h1>
        <p>Périodes mensuelles, calculs simplifiés, validation et bulletins PDF.</p>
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
      Calcul en TND : salaire brut mensuel + primes saisies − retenues saisies. Aucun impôt,
      cotisation légale ou prorata n’est calculé automatiquement. Vérifiez le bulletin avant
      validation.
    </p>

    @if (loading()) {
      <p class="empty-state">Chargement des données de paie...</p>
    } @else {
      <section class="panel">
        <h2>Paramètres salariaux</h2>
        <p class="helper-text">
          Ajoutez un salaire brut mensuel applicable à partir du premier jour d’un mois. Les
          paramètres et les montants calculés sont conservés dans l’historique.
        </p>
        @if (employees().length === 0) {
          <p class="empty-state">Aucun employé actif n’est disponible.</p>
        } @else {
          <form class="form-grid" [formGroup]="salaryForm" (ngSubmit)="saveSalarySetting()">
            <label for="salary-employee">Employé</label>
            <select id="salary-employee" formControlName="employeeId">
              <option value="">Choisir un employé</option>
              @for (employee of employees(); track employee.id) {
                <option [value]="employee.id">
                  {{ employee.employeeNumber }} — {{ employee.firstName }} {{ employee.lastName }}
                </option>
              }
            </select>

            <label for="salary-amount">Salaire brut mensuel (TND)</label>
            <input
              id="salary-amount"
              type="number"
              min="0.001"
              step="0.001"
              formControlName="monthlyGrossSalary"
            />

            <label for="salary-effective">Applicable à partir de</label>
            <input id="salary-effective" type="date" formControlName="effectiveFrom" [class.is-invalid]="salaryConflict()" [attr.aria-invalid]="salaryConflict() ? true : null" />
            @if (salaryConflict(); as message) { <p class="field-error form-actions" role="alert">{{ message }}</p> }

            <div class="form-actions">
              <button type="submit" [disabled]="salaryForm.invalid || saving() || !!salaryConflict()">
                Enregistrer le salaire
              </button>
            </div>
          </form>
        }

        <h3>Historique des paramètres</h3>
        @if (salarySettings().length === 0) {
          <p class="empty-state">Aucun salaire configuré.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employé</th>
                  <th>Salaire brut mensuel</th>
                  <th>Date d’effet</th>
                </tr>
              </thead>
              <tbody>
                @for (setting of salaryPager.items(); track setting.id) {
                  <tr>
                    <td>
                      {{ setting.employee.employeeNumber }} — {{ setting.employee.firstName }}
                      {{ setting.employee.lastName }}
                    </td>
                    <td>{{ formatMoney(setting.monthlyGrossSalary) }}</td>
                    <td>{{ displayDate(setting.effectiveFrom) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="salaryPager" label="salaires" />
        }
      </section>

      <section class="panel">
        <h2>Périodes mensuelles</h2>
        <form class="period-form" [formGroup]="periodForm" (ngSubmit)="createPeriod()">
          <label for="period-month">Mois</label>
          <select id="period-month" formControlName="month">
            @for (month of months; track month.value) {
              <option [ngValue]="month.value">{{ month.label }}</option>
            }
          </select>
          <label for="period-year">Année</label>
          <input id="period-year" type="number" min="2000" max="2100" formControlName="year" />
          <button type="submit" [disabled]="periodForm.invalid || saving() || !!periodConflict()">
            Créer la période
          </button>
          @if (periodConflict(); as message) { <p class="field-error period-error" role="alert">{{ message }}</p> }
        </form>

        @if (periods().length === 0) {
          <p class="empty-state">Aucune période. Créez-en une pour commencer.</p>
        } @else {
          <div class="period-list">
            @for (period of periods(); track period.id) {
              <button
                type="button"
                class="period-choice"
                [class.selected]="selectedPeriod()?.id === period.id"
                (click)="openPeriod(period.id)"
              >
                <span>{{ monthLabel(period.year, period.month) }}</span>
                <span class="status">{{ statusLabel(period.status) }}</span>
                <small>{{ period.entryCount }} employé(s)</small>
              </button>
            }
          </div>
        }
      </section>

      @if (selectedPeriod(); as period) {
        <section class="panel">
          <div class="section-title">
            <div>
              <h2>{{ monthLabel(period.year, period.month) }}</h2>
              <p class="helper-text">
                Statut : <strong>{{ statusLabel(period.status) }}</strong> ·
                {{ period.entries.length }} bulletin(s)
              </p>
              @if (period.createdBy) {
                <p class="helper-text">Période créée par {{ period.createdBy.email }}</p>
              }
              @if (period.validatedAt) {
                <p class="helper-text">
                  Validée le {{ displayDate(period.validatedAt) }}
                  @if (period.validatedBy) {
                    par {{ period.validatedBy.email }}
                  }
                </p>
              }
            </div>
            @if (period.status === 'OPEN') {
              <button type="button" (click)="calculatePeriod(period)" [disabled]="saving()">
                Calculer la période
              </button>
            }
            @if (period.status === 'CALCULATED') {
              <button type="button" (click)="validatePeriod(period)" [disabled]="saving()">
                Valider la paie
              </button>
            }
          </div>

          @if (period.status === 'OPEN') {
            <p class="helper-text">
              Le calcul utilise les salaires applicables au premier jour du mois. Les employés sans
              paramètre salarial bloquent le calcul; aucune donnée ne sera calculée partiellement.
            </p>
          }

          @if (period.entries.length === 0) {
            <p class="empty-state">
              Aucun bulletin calculé pour cette période. Vérifiez les paramètres salariaux, puis
              lancez le calcul.
            </p>
          } @else {
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Employé</th>
                    <th>Salaire de base</th>
                    <th>Primes</th>
                    <th>Brut total</th>
                    <th>Retenues</th>
                    <th>Net à payer</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (entry of period.entries; track entry.id) {
                    <tr>
                      <td>
                        {{ entry.employee.employeeNumber }} — {{ entry.employee.firstName }}
                        {{ entry.employee.lastName }}
                      </td>
                      <td>{{ formatMoney(entry.baseSalary) }}</td>
                      <td>{{ formatMoney(entry.otherEarnings) }}</td>
                      <td>{{ formatMoney(entry.grossSalary) }}</td>
                      <td>{{ formatMoney(entry.deductions) }}</td>
                      <td>
                        <strong>{{ formatMoney(entry.netSalary) }}</strong>
                      </td>
                      <td class="actions">
                        @if (period.status === 'CALCULATED') {
                          <button class="action-icon" type="button" (click)="toggleItemForm(entry.id)" aria-label="Primes et retenues de cet employé" title="Ajustements">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4" /></svg>
                          </button>
                        }
                        @if (period.status === 'VALIDATED') {
                          <button class="action-icon" type="button" (click)="downloadPayslip(entry.id)" [disabled]="saving()" aria-label="Télécharger le bulletin PDF" title="Bulletin PDF">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11v6M9.5 14.5 12 17l2.5-2.5" /></svg>
                          </button>
                        }
                      </td>
                    </tr>
                    @if (entry.items.length > 0) {
                      <tr class="line-row">
                        <td colspan="7">
                          <span class="line-heading">Primes et retenues manuelles</span>
                          @for (item of entry.items; track item.id) {
                            <span class="line-item">
                              {{ item.type === 'EARNING' ? 'Prime' : 'Retenue' }} ·
                              {{ item.label }} · {{ formatMoney(item.amount) }}
                              @if (period.status === 'CALCULATED') {
                                <button class="action-icon is-small is-danger" type="button" (click)="deleteItem(entry.id, item.id)" [disabled]="saving()" [attr.aria-label]="'Supprimer ' + item.label" title="Supprimer">
                                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                                </button>
                              }
                            </span>
                          }
                        </td>
                      </tr>
                    }
                    @if (selectedEntryId() === entry.id && period.status === 'CALCULATED') {
                      <tr class="line-row">
                        <td colspan="7">
                          <form
                            class="item-form"
                            [formGroup]="itemForm"
                            (ngSubmit)="saveItem(entry.id)"
                          >
                            <label [for]="'item-type-' + entry.id">Type</label>
                            <select [id]="'item-type-' + entry.id" formControlName="type">
                              <option value="EARNING">Prime</option>
                              <option value="DEDUCTION">Retenue</option>
                            </select>
                            <label [for]="'item-label-' + entry.id">Libellé</label>
                            <input
                              [id]="'item-label-' + entry.id"
                              formControlName="label"
                              maxlength="120"
                            />
                            <label [for]="'item-amount-' + entry.id">Montant (TND)</label>
                            <input
                              [id]="'item-amount-' + entry.id"
                              type="number"
                              min="0.001"
                              step="0.001"
                              formControlName="amount"
                            />
                            <button type="submit" [disabled]="itemForm.invalid || saving()">
                              Ajouter
                            </button>
                          </form>
                        </td>
                      </tr>
                    }
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
      }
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
    .panel h3 {
      color: var(--text-2);
      font-size: 0.95rem;
      margin-top: 1.5rem;
    }
    .form-grid,
    .period-form,
    .item-form {
      align-items: center;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(150px, 210px) minmax(180px, 1fr);
      max-width: 860px;
    }
    .period-form {
      grid-template-columns: 90px minmax(120px, 180px) 90px minmax(100px, 140px) auto;
      margin-bottom: 1rem;
    }
    .item-form {
      grid-template-columns:
        auto minmax(120px, 160px) auto minmax(150px, 1fr) auto minmax(120px, 160px)
        auto;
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
      padding: 0.55rem 0.75rem;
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
    .form-actions {
      grid-column: 2;
    }
    /* Doublon signalé dès la saisie (un salaire par date d'effet, une période par mois). */
    .field-error {
      color: var(--danger-text);
      font-size: 0.78rem;
      font-weight: 600;
      margin: 0;
    }
    .period-error {
      grid-column: 1 / -1;
    }
    input.is-invalid {
      border-color: var(--danger-line);
    }
    .period-list {
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem;
    }
    .period-choice {
      align-items: flex-start;
      background: var(--surface-2);
      border-color: var(--line);
      color: var(--text-2);
      display: grid;
      gap: 0.25rem;
      min-width: 180px;
      text-align: left;
    }
    .period-choice.selected {
      background: var(--accent-soft);
      border-color: var(--accent);
    }
    .period-choice small,
    .status {
      color: var(--text-3);
      font-size: 0.78rem;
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
      white-space: nowrap;
    }
    th {
      color: var(--text-2);
      font-size: 0.8rem;
    }
    td {
      color: var(--text);
      font-size: 0.88rem;
    }
    .actions {
      white-space: nowrap;
    }
    .line-row td {
      background: var(--surface-2);
      white-space: normal;
    }
    .line-heading {
      display: block;
      font-weight: 600;
      margin-bottom: 0.35rem;
    }
    .line-item {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin: 0.25rem 0;
    }
    .text-button {
      background: transparent;
      border: 0;
      color: var(--danger-text);
      padding: 0.1rem 0.25rem;
      text-decoration: underline;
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
    @media (max-width: 800px) {
      .form-grid,
      .period-form,
      .item-form {
        grid-template-columns: 1fr;
      }
      .form-actions {
        grid-column: 1;
      }
      .section-title {
        align-items: flex-start;
      }
    }
  `,
})
export class PayrollComponent implements OnInit {
  /** Pagination du tableau (salaires). */
  readonly salaryPager = pager(() => this.salarySettings());
  private readonly api = inject(PayrollApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  readonly employees = signal<PayrollEmployee[]>([]);
  readonly salarySettings = signal<SalarySetting[]>([]);
  readonly periods = signal<PayrollPeriodSummary[]>([]);
  readonly selectedPeriod = signal<PayrollPeriod | null>(null);
  readonly selectedEntryId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly months = Array.from({ length: 12 }, (_, index) => ({
    value: index + 1,
    label: new Intl.DateTimeFormat('fr-FR', { month: 'long' }).format(
      new Date(Date.UTC(2024, index, 1)),
    ),
  }));

  readonly salaryForm = new FormGroup({
    employeeId: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    monthlyGrossSalary: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(0.001),
      Validators.max(2_000_000),
    ]),
    effectiveFrom: new FormControl(this.currentMonthStart(), {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  private readonly salaryValue = toSignal(this.salaryForm.valueChanges, {
    initialValue: this.salaryForm.getRawValue(),
  });

  /** Un seul salaire par employé et par date d'effet (contrainte du serveur). */
  readonly salaryConflict = computed(() => {
    const { employeeId, effectiveFrom } = this.salaryValue();
    if (!employeeId || !effectiveFrom) return '';
    const clash = this.salarySettings().find(
      (setting) => setting.employeeId === employeeId && setting.effectiveFrom.slice(0, 10) === effectiveFrom,
    );
    return clash
      ? `Un salaire est déjà enregistré pour cet employé à partir du ${this.displayDate(clash.effectiveFrom)}.`
      : '';
  });

  readonly periodForm = new FormGroup({
    month: new FormControl(new Date().getMonth() + 1, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1), Validators.max(12)],
    }),
    year: new FormControl(new Date().getFullYear(), {
      nonNullable: true,
      validators: [Validators.required, Validators.min(2000), Validators.max(2100)],
    }),
  });

  private readonly periodValue = toSignal(this.periodForm.valueChanges, {
    initialValue: this.periodForm.getRawValue(),
  });

  /** Une seule période par mois (contrainte du serveur). */
  readonly periodConflict = computed(() => {
    const { year, month } = this.periodValue();
    if (!year || !month) return '';
    const clash = this.periods().some((period) => period.year === year && period.month === month);
    return clash ? `La période ${this.monthLabel(year, month)} existe déjà.` : '';
  });

  readonly itemForm = new FormGroup({
    type: new FormControl<PayrollItemType>('EARNING', { nonNullable: true }),
    label: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    }),
    amount: new FormControl<number | null>(null, [
      Validators.required,
      Validators.min(0.001),
      Validators.max(2_000_000),
    ]),
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    const selectedPeriodId = this.selectedPeriod()?.id;
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      employees: this.api.employees(),
      settings: this.api.salarySettings(),
      periods: this.api.periods(),
    }).subscribe({
      next: (result) => {
        this.employees.set(result.employees);
        this.salarySettings.set(result.settings);
        this.periods.set(result.periods);
        if (
          !result.employees.some(
            (employee) => employee.id === this.salaryForm.controls.employeeId.value,
          )
        ) {
          this.salaryForm.controls.employeeId.setValue(result.employees[0]?.id ?? '');
        }
        if (selectedPeriodId && result.periods.some(({ id }) => id === selectedPeriodId)) {
          this.openPeriod(selectedPeriodId);
        } else {
          this.selectedPeriod.set(null);
        }
      },
      error: () => this.error.set('Impossible de charger les données de paie.'),
      complete: () => this.loading.set(false),
    });
  }

  saveSalarySetting(): void {
    if (this.salaryForm.invalid || this.saving()) {
      this.salaryForm.markAllAsTouched();
      return;
    }
    const payload = this.salaryForm.getRawValue();
    if (payload.monthlyGrossSalary === null) return;
    this.run(
      this.api.createSalarySetting({
        employeeId: payload.employeeId,
        monthlyGrossSalary: payload.monthlyGrossSalary,
        effectiveFrom: payload.effectiveFrom,
      }),
      'Le salaire n’a pas pu être enregistré. Vérifiez l’employé, le montant et la date d’effet.',
      () => {
        this.success.set('Le paramètre salarial a été enregistré.');
        this.load();
      },
    );
  }

  createPeriod(): void {
    if (this.periodForm.invalid || this.saving()) {
      this.periodForm.markAllAsTouched();
      return;
    }
    const payload = this.periodForm.getRawValue();
    this.run(
      this.api.createPeriod(payload),
      'Cette période existe déjà ou les informations sont invalides.',
      (period) => {
        this.success.set('La période a été créée.');
        this.selectedPeriod.set(null);
        this.api.periods().subscribe({
          next: (periods) => {
            this.periods.set(periods);
            this.openPeriod(period.id);
          },
          error: () =>
            this.error.set('La période est créée, mais la liste n’a pas pu être actualisée.'),
        });
      },
    );
  }

  openPeriod(periodId: string): void {
    this.error.set('');
    this.api.period(periodId).subscribe({
      next: (period) => {
        this.selectedPeriod.set(period);
        this.selectedEntryId.set(null);
      },
      error: () => this.error.set('Impossible de charger cette période de paie.'),
    });
  }

  calculatePeriod(period: PayrollPeriod): void {
    this.run(
      this.api.calculatePeriod(period.id),
      'Calcul impossible. Vérifiez que chaque employé actif a un salaire applicable au début du mois.',
      (updatedPeriod) => {
        this.selectedPeriod.set(updatedPeriod);
        this.success.set('Les bulletins ont été calculés. Vérifiez les montants avant validation.');
        this.load();
      },
    );
  }

  async validatePeriod(period: PayrollPeriod): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Valider cette période de paie ?',
      message: 'Les montants ne pourront plus être modifiés.',
      confirmLabel: 'Valider',
      tone: 'warning',
    });
    if (!confirmed) return;
    this.run(
      this.api.validatePeriod(period.id),
      'La période n’a pas pu être validée.',
      (updatedPeriod) => {
        this.selectedPeriod.set(updatedPeriod);
        this.success.set('La période de paie a été validée.');
        this.load();
      },
    );
  }

  toggleItemForm(entryId: string): void {
    this.selectedEntryId.set(this.selectedEntryId() === entryId ? null : entryId);
    this.itemForm.reset({ type: 'EARNING', label: '', amount: null });
  }

  saveItem(entryId: string): void {
    if (this.itemForm.invalid || this.saving()) {
      this.itemForm.markAllAsTouched();
      return;
    }
    const payload = this.itemForm.getRawValue();
    if (payload.amount === null) return;
    this.run(
      this.api.addItem(entryId, {
        type: payload.type,
        label: payload.label.trim(),
        amount: payload.amount,
      }),
      'L’ajustement n’a pas pu être enregistré. Une retenue ne peut pas dépasser le brut.',
      (period) => {
        this.selectedPeriod.set(period);
        this.itemForm.reset({ type: 'EARNING', label: '', amount: null });
        this.success.set('L’ajustement a été ajouté.');
        this.load();
      },
    );
  }

  async deleteItem(entryId: string, itemId: string): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({ title: 'Supprimer cet ajustement ?' });
    if (!confirmed) return;
    this.run(
      this.api.deleteItem(entryId, itemId),
      'L’ajustement n’a pas pu être supprimé.',
      (period) => {
        this.selectedPeriod.set(period);
        this.success.set('L’ajustement a été supprimé.');
        this.load();
      },
    );
  }

  downloadPayslip(entryId: string): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.payslip(entryId).subscribe({
      next: (pdf) => {
        const url = URL.createObjectURL(pdf);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'bulletin-de-paie.pdf';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
        this.success.set('Le bulletin PDF a été téléchargé.');
      },
      error: () => {
        this.error.set('Le bulletin PDF n’a pas pu être généré.');
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }

  formatMoney(amount: number): string {
    return new Intl.NumberFormat('fr-TN', {
      style: 'currency',
      currency: 'TND',
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(amount);
  }

  displayDate(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(value));
  }

  monthLabel(year: number, month: number): string {
    const label = new Intl.DateTimeFormat('fr-FR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, 1)));
    return label.charAt(0).toLocaleUpperCase('fr-FR') + label.slice(1);
  }

  statusLabel(status: PayrollPeriodStatus): string {
    switch (status) {
      case 'OPEN':
        return 'Ouverte';
      case 'CALCULATED':
        return 'Calculée';
      case 'VALIDATED':
        return 'Validée';
    }
  }

  private currentMonthStart(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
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
