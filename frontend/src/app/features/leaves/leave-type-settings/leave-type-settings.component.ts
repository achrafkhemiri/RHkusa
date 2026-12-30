import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable, map } from 'rxjs';
import { apiErrorMessage } from '../../../core/http-error';
import {
  LeaveAccrualMethod,
  LeaveAccrualRule,
  LeaveDeadlineRule,
  LeaveType,
  LeaveTypeCompanySetting,
  LeavesApiService,
} from '../../../core/leaves/leaves-api.service';
import { accrualRuleLabel, carriesOver, deadlineLabel, formatDays, fullYearDays, MONTH_NAMES } from './leave-accrual-format';
import { previewCode } from '../../../shared/sequential-code';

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
  private readonly confirmDialog = inject(ConfirmDialogService);

  readonly types = input<LeaveType[]>([]);
  /** Entreprise affichée ('' = types communs à toutes les entreprises). */
  readonly companyId = input('');
  readonly companyName = input('');
  /** Émis après chaque modification pour recharger la page. */
  readonly changed = output<void>();

  /** Types modifiables ici : communs (vue générale) ou propres à l'entreprise. */
  readonly ownTypes = computed(() =>
    this.types().filter((type) => (type.companyId ?? '') === this.companyId()),
  );
  /**
   * Vue entreprise : types communs, avec la règle de cette entreprise. Une modification
   * enregistre une personnalisation propre à l'entreprise ; le type commun ne change pas.
   */
  readonly commonTypes = computed(() =>
    this.companyId()
      ? this.types()
          .filter((type) => !type.companyId)
          .map((type) => this.effective(type))
      : [],
  );

  /** Personnalisation de l'entreprise affichée pour ce type commun. */
  settingOf(type: LeaveType): LeaveTypeCompanySetting | undefined {
    const companyId = this.companyId();
    if (!companyId || type.companyId) return undefined;
    const source = this.types().find((item) => item.id === type.id) ?? type;
    return source.companySettings?.find((setting) => setting.companyId === companyId);
  }

  isCustomized(type: LeaveType): boolean {
    return !!this.settingOf(type);
  }

  /** Type commun modifié depuis l'onglet d'une entreprise. */
  readonly editingCommon = computed(() => {
    const editing = this.editing();
    return !!editing && !!this.companyId() && !editing.companyId;
  });

  private effective(type: LeaveType): LeaveType {
    const setting = this.settingOf(type);
    if (!setting) return type;
    const { id: _id, leaveTypeId: _type, companyId: _company, ...rule } = setting;
    return { ...type, ...rule };
  }

  readonly editing = signal<LeaveType | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly formatDays = formatDays;
  readonly ruleLabel = accrualRuleLabel;
  readonly deadlineLabel = deadlineLabel;
  readonly months = MONTH_NAMES;
  readonly days = Array.from({ length: 31 }, (_, index) => index + 1);

  readonly form = new FormGroup({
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
    /** Facultatif : vide = tout le reliquat est reporté. */
    carryOverMaxDays: new FormControl<number | null>(null, {
      validators: [Validators.min(0), Validators.max(366)],
    }),
    /** Période de la date d'initialisation des soldes : comprise (false) ou au prorata (true). */
    prorateOpeningPeriod: new FormControl(false, { nonNullable: true }),
    /** Date limite d'utilisation du solde restant de l'année. */
    hasDeadline: new FormControl(false, { nonNullable: true }),
    deadlineDay: new FormControl(31, { nonNullable: true }),
    deadlineMonth: new FormControl(12, { nonNullable: true }),
    /** Alerte automatique des RH N jours avant l'échéance. */
    hasReminder: new FormControl(true, { nonNullable: true }),
    reminderDaysBefore: new FormControl<number | null>(30, {
      validators: [Validators.min(1), Validators.max(365)],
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
    const deadline = this.deadlineError();
    if (deadline) return deadline;
    if (!this.isAutomatic()) return '';
    const days = value.accrualDays ?? 0;
    if (!(days > 0)) return 'Indiquez le nombre de jours acquis (supérieur à 0).';
    if (value.accrualMethod === 'MONTHLY' && days > 31) return 'Un calcul mensuel ne peut pas dépasser 31 jours par mois.';
    if (value.hasCap && (value.maxDaysPerYear ?? -1) < 0) return 'Indiquez le plafond annuel.';
    if (value.carryOver && value.carryOverMaxDays !== null && value.carryOverMaxDays < 0) {
      return 'Le report maximal ne peut pas être négatif.';
    }
    return '';
  });

  /** Exemple de l'option « au prorata » : 23/06 → 7/30 du droit mensuel. */
  readonly openingExample = computed(() => Math.round(((7 / 30) * Number(this.formValue().accrualDays ?? 0)) * 100) / 100);

  formatDaysOf(value: number | null | undefined): string {
    return formatDays(Number(value ?? 0));
  }

  /** Exemple : « 1,5 j chaque mois → 18 j sur une année complète ». */
  readonly preview = computed(() => {
    if (!this.isAutomatic()) return '';
    const rule = this.ruleFrom(this.formValue());
    const timing = rule.accrueAtPeriodStart
      ? `au début de chaque ${this.periodLabel()}`
      : `à la fin de chaque ${this.periodLabel()}`;
    const perPeriod = `${formatDays(rule.accrualDays)} ${timing}`;
    const year = `${formatDays(fullYearDays(rule))} sur une année complète`;
    const carry = !carriesOver(rule)
      ? ''
      : rule.carryOverMaxDays !== null
        ? ` + report max. ${formatDays(rule.carryOverMaxDays)}`
        : ' + report de tout le reliquat';
    return `${perPeriod} → ${year}${carry}.`;
  });

  /** Erreur de la date limite ou du rappel, avant envoi. */
  readonly deadlineError = computed(() => {
    const value = this.formValue();
    if (!value.tracksBalance || !value.hasDeadline) return '';
    const last = new Date(Date.UTC(2024, Number(value.deadlineMonth), 0)).getUTCDate();
    if (Number(value.deadlineDay) > last) return 'Cette date limite n’existe pas.';
    if (value.hasReminder) {
      const days = value.reminderDaysBefore ?? 0;
      if (!(days >= 1 && days <= 365)) return 'Le rappel doit être entre 1 et 365 jours avant l’échéance.';
    }
    return '';
  });

  /** « Solde de l'année à prendre avant le 31 décembre ; RH alertés 30 j avant (dès le 1er décembre). » */
  readonly deadlinePreview = computed(() => {
    const value = this.formValue();
    if (!value.tracksBalance || !value.hasDeadline || this.deadlineError()) return '';
    const rule = this.deadlineFrom(value);
    const day = Number(value.deadlineDay);
    const label = `${day === 1 ? '1er' : day} ${MONTH_NAMES[Number(value.deadlineMonth) - 1]}`;
    const base = `Le solde restant de l’année est à prendre avant le ${label}.`;
    if (!rule.reminderDaysBefore) return `${base} Pas d’alerte automatique.`;
    const year = new Date().getFullYear();
    const deadline = new Date(Date.UTC(year, Number(value.deadlineMonth) - 1, day));
    const from = new Date(deadline.getTime() - rule.reminderDaysBefore * 86_400_000);
    const fromLabel = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(from);
    return `${base} Les RH reçoivent une alerte ${rule.reminderDaysBefore} j avant (le ${fromLabel}) et peuvent prévenir les employés concernés.`;
  });

  constructor() {
    // Changement d'entreprise : on repart d'un nouveau type.
    effect(() => {
      this.companyId();
      untracked(() => {
        if (this.editing()) this.startCreate();
      });
    });
  }

  isEditing(type: LeaveType): boolean {
    return this.editing()?.id === type.id;
  }

  startCreate(): void {
    this.editing.set(null);
    this.resetForm();
  }

  /** Code du type : le sien en modification, sinon l'aperçu du code automatique. */
  displayCode(): string {
    return this.editing()?.code ?? previewCode('leaveType', this.types().map((type) => type.code));
  }

  edit(type: LeaveType): void {
    this.editing.set(type);
    this.success.set('');
    this.error.set('');
    this.form.reset({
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
      carryOver: carriesOver({ carryOverEnabled: type.carryOverEnabled, carryOverMaxDays: type.carryOverMaxDays ?? null }),
      carryOverMaxDays: type.carryOverMaxDays ?? null,
      prorateOpeningPeriod: type.prorateOpeningPeriod ?? false,
      hasDeadline: !!type.balanceDeadlineDay && !!type.balanceDeadlineMonth,
      deadlineDay: type.balanceDeadlineDay ?? 31,
      deadlineMonth: type.balanceDeadlineMonth ?? 12,
      hasReminder: !type.balanceDeadlineDay || (type.reminderDaysBefore ?? null) !== null,
      reminderDaysBefore: type.reminderDaysBefore ?? 30,
    });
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
      ...this.deadlineFrom(value),
    };
    const editing = this.editing();
    if (editing && this.editingCommon()) {
      this.run(
        this.api.saveCompanySetting(editing.id, this.companyId(), payload),
        `« ${payload.name} » est personnalisé pour ${this.companyName()} ; les autres entreprises gardent la règle commune.`,
        () => this.startCreate(),
      );
      return;
    }
    const request: Observable<LeaveType> = editing
      ? this.api.updateType(editing.id, payload)
      : this.api.createType({
          ...payload,
          tracksBalance: value.tracksBalance,
          companyId: this.companyId() || null,
        });
    this.run(
      request,
      (saved) =>
        editing ? `« ${payload.name} » a été mis à jour.` : `« ${payload.name} » a été créé (code ${saved.code}).`,
      () => this.startCreate(),
    );
  }

  setActive(type: LeaveType, isActive: boolean): void {
    if (this.companyId() && !type.companyId) {
      this.run(
        this.api.saveCompanySetting(type.id, this.companyId(), { isActive }),
        `« ${type.name} » est ${isActive ? 'réactivé' : 'désactivé'} pour ${this.companyName()} uniquement.`,
      );
      return;
    }
    this.run(this.api.updateType(type.id, { isActive }), `« ${type.name} » est ${isActive ? 'réactivé' : 'désactivé'}.`);
  }

  /** Supprime la personnalisation : l'entreprise reprend la règle commune. */
  async resetToCommon(type: LeaveType): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Revenir à la règle commune ?',
      details: [
        { label: 'Type', value: type.name },
        { label: 'Entreprise', value: this.companyName() },
      ],
    });
    if (!confirmed) return;
    this.run(
      this.api.resetCompanySetting(type.id, this.companyId()),
      `${this.companyName()} suit de nouveau la règle commune de « ${type.name} ».`,
      () => {
        if (this.editing()?.id === type.id) this.startCreate();
      },
    );
  }

  async remove(type: LeaveType): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce type de congé ?',
      details: [{ label: 'Type', value: type.name }],
    });
    if (!confirmed) return;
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
        carryOverEnabled: false,
        prorateOpeningPeriod: false,
      };
    }
    return {
      accrualMethod: value.accrualMethod,
      accrualDays: Number(value.accrualDays ?? 0),
      accrueAtPeriodStart: value.accrueAtPeriodStart,
      prorateOnHire: value.prorateOnHire,
      maxDaysPerYear: value.hasCap ? Number(value.maxDaysPerYear ?? 0) : null,
      // Maximum facultatif : vide = tout le reliquat est reporté.
      carryOverMaxDays:
        value.carryOver && value.carryOverMaxDays !== null && String(value.carryOverMaxDays) !== ''
          ? Number(value.carryOverMaxDays)
          : null,
      carryOverEnabled: value.carryOver,
      prorateOpeningPeriod: value.prorateOpeningPeriod,
    };
  }

  /** Échéance envoyée à l'API (rien si le type n'a pas de solde). */
  private deadlineFrom(value: ReturnType<typeof this.form.getRawValue>): LeaveDeadlineRule {
    if (!value.tracksBalance || !value.hasDeadline) {
      return { balanceDeadlineDay: null, balanceDeadlineMonth: null, reminderDaysBefore: null };
    }
    return {
      balanceDeadlineDay: Number(value.deadlineDay),
      balanceDeadlineMonth: Number(value.deadlineMonth),
      reminderDaysBefore: value.hasReminder ? Number(value.reminderDaysBefore ?? 30) : null,
    };
  }

  private resetForm(): void {
    this.form.reset({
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
      prorateOpeningPeriod: false,
      hasDeadline: false,
      deadlineDay: 31,
      deadlineMonth: 12,
      hasReminder: true,
      reminderDaysBefore: 30,
    });
    this.form.controls.tracksBalance.enable();
  }

  private run<T>(
    request: Observable<T>,
    successMessage: string | ((result: T) => string),
    onSuccess?: () => void,
  ): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: (result) => {
        this.saving.set(false);
        onSuccess?.();
        this.success.set(typeof successMessage === 'function' ? successMessage(result) : successMessage);
        this.changed.emit();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'L’opération a échoué. Réessayez.'));
      },
    });
  }
}
