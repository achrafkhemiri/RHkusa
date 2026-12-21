import { Component, computed, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable, map } from 'rxjs';
import { apiErrorMessage } from '../../../core/http-error';
import {
  LeaveAccrualMethod,
  LeaveAccrualRule,
  LeaveType,
  LeavesApiService,
} from '../../../core/leaves/leaves-api.service';
import { accrualRuleLabel, formatDays, fullYearDays } from './leave-accrual-format';

/**
 * Types de congés et calcul automatique de leur solde :
 * ex. Congé annuel 1,5 j / mois, Congé maladie 3 j / an, ou saisie manuelle.
 */
@Component({
  selector: 'app-leave-type-settings',
  imports: [ReactiveFormsModule],
  templateUrl: './leave-type-settings.component.html',
  styleUrl: './leave-type-settings.component.scss',
})
export class LeaveTypeSettingsComponent {
  private readonly api = inject(LeavesApiService);

  readonly types = input<LeaveType[]>([]);
  /** Émis après chaque modification pour recharger la page. */
  readonly changed = output<void>();

  readonly editing = signal<LeaveType | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly formatDays = formatDays;
  readonly ruleLabel = accrualRuleLabel;

  readonly form = new FormGroup({
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[A-Z][A-Z0-9_-]*$/)],
    }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
    description: new FormControl('', { nonNullable: true }),
    isPaid: new FormControl(true, { nonNullable: true }),
    tracksBalance: new FormControl(true, { nonNullable: true }),
    accrualMethod: new FormControl<LeaveAccrualMethod>('MONTHLY', { nonNullable: true }),
    accrualDays: new FormControl<number | null>(1.5, {
      validators: [Validators.min(0), Validators.max(366)],
    }),
    /** Mode manuel : droit annuel attribué à chaque employé (facultatif). */
    manualDays: new FormControl<number | null>(null, {
      validators: [Validators.min(0), Validators.max(366)],
    }),
    accrueAtPeriodStart: new FormControl(false, { nonNullable: true }),
    prorateOnHire: new FormControl(true, { nonNullable: true }),
    hasCap: new FormControl(false, { nonNullable: true }),
    maxDaysPerYear: new FormControl<number | null>(null, {
      validators: [Validators.min(0), Validators.max(366)],
    }),
    carryOver: new FormControl(false, { nonNullable: true }),
    carryOverMaxDays: new FormControl<number | null>(null, {
      validators: [Validators.min(0), Validators.max(366)],
    }),
  });

  // Valeur brute : les champs désactivés en modification (code, solde) restent lisibles.
  private readonly formValue = toSignal(this.form.valueChanges.pipe(map(() => this.form.getRawValue())), {
    initialValue: this.form.getRawValue(),
  });

  readonly method = computed(() => (this.formValue().tracksBalance ? this.formValue().accrualMethod : 'MANUAL'));
  readonly isAutomatic = computed(() => this.method() !== 'MANUAL');
  readonly periodLabel = computed(() => (this.method() === 'MONTHLY' ? 'mois' : 'année'));

  /** Erreur de saisie de la règle, avant envoi. */
  readonly ruleError = computed(() => {
    const value = this.formValue();
    if (!this.isAutomatic()) return '';
    const days = value.accrualDays ?? 0;
    if (!(days > 0)) return 'Indiquez le nombre de jours acquis (supérieur à 0).';
    if (value.accrualMethod === 'MONTHLY' && days > 31) return 'Un calcul mensuel ne peut pas dépasser 31 jours par mois.';
    if (value.hasCap && (value.maxDaysPerYear ?? -1) < 0) return 'Indiquez le plafond annuel.';
    if (value.carryOver && (value.carryOverMaxDays ?? -1) < 0) return 'Indiquez le report maximal.';
    return '';
  });

  /** Exemple : « 1,5 j chaque mois → 18 j sur une année complète ». */
  readonly preview = computed(() => {
    if (!this.isAutomatic()) return '';
    const rule = this.ruleFrom(this.formValue());
    const timing = rule.accrueAtPeriodStart
      ? `au début de chaque ${this.periodLabel()}`
      : `à la fin de chaque ${this.periodLabel()}`;
    const perPeriod = `${formatDays(rule.accrualDays)} ${timing}`;
    const year = `${formatDays(fullYearDays(rule))} sur une année complète`;
    const carry = rule.carryOverMaxDays !== null ? ` + report max. ${formatDays(rule.carryOverMaxDays)}` : '';
    return `${perPeriod} → ${year}${carry}.`;
  });

  isEditing(type: LeaveType): boolean {
    return this.editing()?.id === type.id;
  }

  startCreate(): void {
    this.editing.set(null);
    this.resetForm();
  }

  edit(type: LeaveType): void {
    this.editing.set(type);
    this.success.set('');
    this.error.set('');
    this.form.reset({
      code: type.code,
      name: type.name,
      description: type.description ?? '',
      isPaid: type.isPaid,
      tracksBalance: type.tracksBalance,
      accrualMethod: type.accrualMethod ?? 'MANUAL',
      accrualDays: type.accrualMethod === 'MANUAL' ? 1.5 : (type.accrualDays ?? 0),
      manualDays: type.accrualMethod === 'MANUAL' && type.accrualDays ? type.accrualDays : null,
      accrueAtPeriodStart: type.accrueAtPeriodStart ?? true,
      prorateOnHire: type.prorateOnHire ?? true,
      hasCap: type.maxDaysPerYear !== null && type.maxDaysPerYear !== undefined,
      maxDaysPerYear: type.maxDaysPerYear ?? null,
      carryOver: type.carryOverMaxDays !== null && type.carryOverMaxDays !== undefined,
      carryOverMaxDays: type.carryOverMaxDays ?? null,
    });
    this.form.controls.code.disable();
    this.form.controls.tracksBalance.disable();
  }

  save(): void {
    if (this.form.invalid || this.ruleError() || this.saving()) {
      this.form.markAllAsTouched();
      if (this.ruleError()) this.error.set(this.ruleError());
      return;
    }
    const value = this.form.getRawValue();
    const payload = {
      name: value.name.trim(),
      description: value.description.trim(),
      isPaid: value.isPaid,
      ...this.ruleFrom(value),
    };
    const editing = this.editing();
    const request: Observable<LeaveType> = editing
      ? this.api.updateType(editing.id, payload)
      : this.api.createType({ ...payload, code: value.code.trim(), tracksBalance: value.tracksBalance });
    this.run(request, editing ? `« ${payload.name} » a été mis à jour.` : `« ${payload.name} » a été créé.`, () => {
      this.startCreate();
    });
  }

  setActive(type: LeaveType, isActive: boolean): void {
    this.run(this.api.updateType(type.id, { isActive }), `« ${type.name} » est ${isActive ? 'réactivé' : 'désactivé'}.`);
  }

  remove(type: LeaveType): void {
    if (!window.confirm(`Supprimer le type de congé « ${type.name} » ?`)) return;
    this.run(this.api.deleteType(type.id), `« ${type.name} » a été supprimé.`, () => {
      if (this.editing()?.id === type.id) this.startCreate();
    });
  }

  /** Règle envoyée à l'API, déduite du formulaire. */
  private ruleFrom(value: ReturnType<typeof this.form.getRawValue>): LeaveAccrualRule {
    if (!value.tracksBalance || value.accrualMethod === 'MANUAL') {
      return {
        accrualMethod: 'MANUAL',
        accrualDays: value.tracksBalance ? Number(value.manualDays ?? 0) : 0,
        accrueAtPeriodStart: true,
        prorateOnHire: true,
        maxDaysPerYear: null,
        carryOverMaxDays: null,
      };
    }
    return {
      accrualMethod: value.accrualMethod,
      accrualDays: Number(value.accrualDays ?? 0),
      accrueAtPeriodStart: value.accrueAtPeriodStart,
      prorateOnHire: value.prorateOnHire,
      maxDaysPerYear: value.hasCap ? Number(value.maxDaysPerYear ?? 0) : null,
      carryOverMaxDays: value.carryOver ? Number(value.carryOverMaxDays ?? 0) : null,
    };
  }

  private resetForm(): void {
    this.form.reset({
      code: '',
      name: '',
      description: '',
      isPaid: true,
      tracksBalance: true,
      accrualMethod: 'MONTHLY',
      accrualDays: 1.5,
      manualDays: null,
      accrueAtPeriodStart: false,
      prorateOnHire: true,
      hasCap: false,
      maxDaysPerYear: null,
      carryOver: false,
      carryOverMaxDays: null,
    });
    this.form.controls.code.enable();
    this.form.controls.tracksBalance.enable();
  }

  private run(request: Observable<unknown>, successMessage: string, onSuccess?: () => void): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: () => {
        this.saving.set(false);
        onSuccess?.();
        this.success.set(successMessage);
        this.changed.emit();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'L’opération a échoué. Réessayez.'));
      },
    });
  }
}
