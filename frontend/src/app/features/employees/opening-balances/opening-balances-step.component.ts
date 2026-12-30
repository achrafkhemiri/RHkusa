import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import {
  EffectiveOpeningType,
  OpeningValues,
  openingPreview,
  openingRuleLabel,
  openingValueDays,
  openingValueError,
} from './opening-balances';

/**
 * Étape « Soldes initiaux » de la création d'un employé : date d'initialisation des soldes
 * (le calcul automatique part de cette date) et solde restant de chaque type de congé.
 */
@Component({
  selector: 'app-opening-balances-step',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="opening-step">
      <h3 class="section-title">Soldes initiaux <small>(solde de départ des congés)</small></h3>
      <p class="hint">
        Saisissez le solde <strong>restant</strong> de chaque type de congé à la date
        d’initialisation. Le calcul automatique des nouveaux droits démarre à cette date, et non à
        la date d’embauche. Le solde initial n’est jamais écrasé par le calcul.
      </p>

      <div class="start-field">
        <label for="balance-start-date"
          >Date d’initialisation des soldes <span class="required">*</span></label
        >
        <input
          id="balance-start-date"
          type="date"
          [min]="minDate()"
          [value]="startDate()"
          (input)="startDate.set($any($event.target).value)"
          [attr.aria-invalid]="startError() ? 'true' : null"
        />
        @if (startError(); as message) {
          <small class="error">{{ message }}</small>
        } @else {
          <small class="hint">Au plus tôt la date d’embauche. Par défaut : aujourd’hui.</small>
        }
      </div>

      @if (!types().length) {
        <p class="empty">Aucun type de congé à solde pour l’entreprise de l’employé.</p>
      } @else {
        <div class="table-wrap">
          <table class="opening-table">
            <thead>
              <tr>
                <th scope="col">Type de congé</th>
                <th scope="col">Règle</th>
                <th scope="col">Solde initial (jours)</th>
                <th scope="col">Ensuite</th>
              </tr>
            </thead>
            <tbody>
              @for (type of types(); track type.id) {
                <tr>
                  <th scope="row">{{ type.name }}</th>
                  <td>
                    <span class="rule">{{ ruleLabel(type) }}</span>
                    @if (type.accrualMethod !== 'MANUAL') {
                      <small class="hint">{{ periodLabel(type) }}</small>
                    }
                  </td>
                  <td>
                    <input
                      class="days-input"
                      type="number"
                      min="0"
                      max="366"
                      step="0.5"
                      inputmode="decimal"
                      [attr.id]="'opening-' + type.id"
                      [attr.aria-label]="'Solde initial · ' + type.name"
                      [attr.aria-invalid]="valueError(type.id) ? 'true' : null"
                      [placeholder]="
                        type.accrualMethod === 'MANUAL' && type.accrualDays
                          ? 'Défaut ' + type.accrualDays
                          : '0'
                      "
                      [value]="values()[type.id] ?? ''"
                      (input)="setValue(type.id, $any($event.target).value)"
                    />
                    @if (valueError(type.id); as message) {
                      <small class="error">{{ message }}</small>
                    }
                  </td>
                  <td class="preview">{{ preview(type) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </div>
  `,
  styles: `
    .opening-step {
      display: grid;
      gap: 0.85rem;
    }
    input {
      background: var(--surface);
      border: 1px solid var(--accent-line);
      border-radius: 0.65rem;
      color: var(--text);
      font: inherit;
      min-height: 2.7rem;
      padding: 0.62rem 0.75rem;
      transition:
        border-color 150ms ease,
        box-shadow 150ms ease;
      width: 100%;
    }
    input:focus {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 10%, transparent);
      outline: 0;
    }
    input[aria-invalid='true'] {
      border-color: var(--danger-line);
    }
    .section-title {
      color: #5b6b86;
      font-size: 0.72rem;
      font-weight: 800;
      letter-spacing: 0.08em;
      margin: 0;
      text-transform: uppercase;
    }
    .section-title small {
      font-weight: 600;
      letter-spacing: 0;
      text-transform: none;
    }
    .hint {
      color: var(--text-4);
      display: block;
      font-size: 0.76rem;
      margin: 0;
    }
    .error {
      color: var(--danger-text);
      display: block;
      font-size: 0.76rem;
    }
    .required {
      color: var(--danger-text);
    }
    .start-field {
      display: grid;
      gap: 0.35rem;
      max-width: 20rem;
    }
    .start-field label {
      color: var(--text-2);
      font-size: 0.82rem;
      font-weight: 620;
    }
    .empty {
      background: var(--surface-2);
      border: 1px dashed var(--line);
      border-radius: 0.6rem;
      color: var(--text-3);
      margin: 0;
      padding: 0.9rem;
    }
    .table-wrap {
      border: 1px solid var(--line);
      border-radius: 0.7rem;
      overflow-x: auto;
    }
    .opening-table {
      border-collapse: collapse;
      font-size: 0.84rem;
      width: 100%;
    }
    .opening-table th,
    .opening-table td {
      border-bottom: 1px solid var(--line);
      padding: 0.6rem 0.75rem;
      text-align: left;
      vertical-align: top;
    }
    .opening-table tbody tr:last-child > * {
      border-bottom: 0;
    }
    .opening-table thead th {
      background: var(--surface-2);
      color: var(--text-3);
      font-size: 0.72rem;
      font-weight: 750;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }
    .opening-table tbody th {
      color: var(--text);
      font-weight: 650;
    }
    .rule {
      color: var(--text-2);
      font-weight: 600;
    }
    .days-input {
      max-width: 8rem;
    }
    .preview {
      color: var(--text-3);
      font-size: 0.78rem;
      min-width: 14rem;
    }
  `,
})
export class OpeningBalancesStepComponent {
  /** Types à solde de l'entreprise de l'employé (règle effective). */
  readonly types = input.required<readonly EffectiveOpeningType[]>();
  /** Date d'embauche (AAAA-MM-JJ) : borne inférieure de la date d'initialisation. */
  readonly hiredAt = input('');
  readonly startDate = model('');
  readonly values = model<OpeningValues>({});

  readonly minDate = computed(() => this.hiredAt() || null);
  readonly startError = computed(() => openingStartError(this.startDate(), this.hiredAt()));

  ruleLabel(type: EffectiveOpeningType): string {
    return openingRuleLabel(type);
  }

  periodLabel(type: EffectiveOpeningType): string {
    const period = type.accrualMethod === 'MONTHLY' ? 'Mois' : 'Année';
    return type.prorateOpeningPeriod
      ? `${period} d’initialisation : au prorata des jours restants`
      : `${period} d’initialisation : compris dans le solde initial`;
  }

  valueError(typeId: string): string {
    return openingValueError(this.values()[typeId]);
  }

  setValue(typeId: string, value: string): void {
    this.values.update((values) => ({ ...values, [typeId]: value }));
  }

  preview(type: EffectiveOpeningType): string {
    if (this.startError() || this.valueError(type.id)) return '';
    return openingPreview(
      type,
      this.startDate(),
      this.hiredAt(),
      openingValueDays(this.values()[type.id]),
    );
  }
}

/** Date d'initialisation obligatoire, au plus tôt la date d'embauche. */
export function openingStartError(startDate: string, hiredAt: string): string {
  if (!startDate) return 'Indiquez la date d’initialisation des soldes.';
  if (hiredAt && startDate < hiredAt)
    return 'La date d’initialisation ne peut pas précéder la date d’embauche.';
  return '';
}
