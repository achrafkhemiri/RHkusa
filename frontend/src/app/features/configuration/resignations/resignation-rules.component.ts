import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  ResignationRuleRow,
  ResignationsApiService,
  ruleSummary,
} from '../../../core/resignations/resignations-api.service';

interface EditableRule extends ResignationRuleRow {
  draftNotice: number;
  draftHandover: number;
  /** Option « Passation » : désactivée = aucune passation pour ce type de contrat. */
  draftHasHandover: boolean;
}

/**
 * Configuration › Démissions : durée du préavis et de la passation des responsabilités
 * pour chaque type de contrat (Données de référence › Types de contrat). Sans réglage,
 * la valeur par défaut du type s'applique (SIVP : lendemain ; CDI : 30 j dont 15 de passation…).
 */
@Component({
  selector: 'app-resignation-rules',
  imports: [FormsModule],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss'],
  styles: `
    table { border-collapse: collapse; width: 100%; }
    th { color: var(--text-3); font-size: 0.72rem; letter-spacing: 0.04em; padding: 0.55rem 0.6rem; text-align: left; text-transform: uppercase; }
    td { border-top: 1px solid var(--accent-line); color: var(--text); font-size: 0.86rem; padding: 0.65rem 0.6rem; vertical-align: middle; }
    td small { color: var(--text-3); display: block; font-size: 0.76rem; margin-top: 0.2rem; }
    .days { align-items: center; display: inline-flex; gap: 0.4rem; }
    .days input { background: var(--surface); border: 1px solid var(--line); border-radius: 0.55rem; color: var(--text); font: inherit; padding: 0.4rem 0.5rem; width: 5rem; }
    .days input:focus { border-color: var(--accent); outline: none; }
    .tag { border-radius: 999px; display: inline-block; font-size: 0.7rem; font-weight: 700; padding: 0.12rem 0.5rem; }
    .tag.is-default { background: var(--surface-3); color: var(--text-2); }
    .tag.is-custom { background: var(--accent-soft); color: var(--accent-text); }
    .actions { display: flex; gap: 0.4rem; justify-content: flex-end; }
    .small { font-size: 0.78rem; padding: 0.35rem 0.7rem; }
    .row-error { color: var(--danger-text); font-size: 0.76rem; }
    .switch { align-items: center; cursor: pointer; display: inline-flex; gap: 0.55rem; }
    .switch input { appearance: none; background: var(--surface-3); border: 1px solid var(--line); border-radius: 999px; cursor: pointer; height: 1.3rem; margin: 0; position: relative; transition: background 0.15s; width: 2.3rem; }
    .switch input::after { background: #fff; border-radius: 50%; box-shadow: 0 1px 2px rgb(0 0 0 / 25%); content: ''; height: 1rem; left: 0.12rem; position: absolute; top: 0.1rem; transition: transform 0.15s; width: 1rem; }
    .switch input:checked { background: var(--accent); border-color: var(--accent); }
    .switch input:checked::after { transform: translateX(1rem); }
    .switch span { color: var(--text-2); font-size: 0.84rem; font-weight: 620; }
    .muted { color: var(--text-4); font-size: 0.84rem; }
  `,
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Démissions</h1>
        <p>Préavis et passation des responsabilités selon le type de contrat, en jours calendaires. La passation a lieu en fin de préavis ; les RH peuvent ajuster les dates de chaque procédure.</p>
      </div>
    </section>

    @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement des types de contrat…</div>
    } @else {
      <section class="content-card">
        <div class="table-scroll">
          <table>
            <thead><tr><th>Type de contrat</th><th>Préavis</th><th>Passation</th><th>Durée de passation</th><th>Procédure</th><th></th></tr></thead>
            <tbody>
              @for (rule of rules(); track rule.id) {
                <tr>
                  <td>
                    {{ rule.label }}
                    @if (!rule.isActive) { <small>Type désactivé</small> }
                  </td>
                  <td><label class="days">
                    <input type="number" min="0" max="180" [name]="'notice-' + rule.id" [(ngModel)]="rule.draftNotice" [attr.aria-label]="'Préavis pour ' + rule.label" /> jours
                  </label></td>
                  <td><label class="switch">
                    <input type="checkbox" role="switch" [name]="'has-handover-' + rule.id" [ngModel]="rule.draftHasHandover" (ngModelChange)="toggleHandover(rule, $event)" [attr.aria-label]="'Passation des responsabilités pour ' + rule.label" />
                    <span>{{ rule.draftHasHandover ? 'Oui' : 'Non' }}</span>
                  </label></td>
                  <td>
                    @if (rule.draftHasHandover) {
                      <label class="days">
                        <input type="number" min="1" max="180" [name]="'handover-' + rule.id" [(ngModel)]="rule.draftHandover" [attr.aria-label]="'Durée de passation pour ' + rule.label" /> jours
                      </label>
                    } @else {
                      <span class="muted">Aucune passation</span>
                    }
                  </td>
                  <td>
                    {{ summary(draftRule(rule)) }}
                    <small>
                      <span class="tag" [class.is-custom]="rule.configured" [class.is-default]="!rule.configured">{{ rule.configured ? 'Réglage de l’entreprise' : 'Valeur par défaut' }}</span>
                      @if (rule.configured) { Défaut : {{ summary(rule.defaults) }} }
                    </small>
                    @if (invalid(rule); as message) { <span class="row-error">{{ message }}</span> }
                  </td>
                  <td><div class="actions">
                    @if (rule.configured) {
                      <button class="button button-secondary small" type="button" [disabled]="saving() === rule.id" (click)="reset(rule)">Par défaut</button>
                    }
                    <button class="button button-primary small" type="button" [disabled]="!changed(rule) || !!invalid(rule) || saving() === rule.id" (click)="save(rule)">Enregistrer</button>
                  </div></td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="empty-state">Aucun type de contrat : ajoutez-en dans Données de référence.</td></tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }
  `,
})
export class ResignationRulesComponent implements OnInit {
  private readonly api = inject(ResignationsApiService);

  readonly rules = signal<EditableRule[]>([]);
  readonly loading = signal(true);
  readonly saving = signal<string | null>(null);
  readonly error = signal('');

  ngOnInit(): void {
    this.api.rules().subscribe({
      next: (rules) => {
        this.rules.set(rules.map((rule) => this.editable(rule)));
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les règles de démission.'));
      },
    });
  }

  summary(rule: { noticeDays: number; handoverDays: number }): string {
    return ruleSummary(rule);
  }

  /** Règle telle qu'elle sera enregistrée : sans l'option Passation, 0 jour de passation. */
  draftRule(rule: EditableRule): { noticeDays: number; handoverDays: number } {
    return { noticeDays: Number(rule.draftNotice), handoverDays: rule.draftHasHandover ? Number(rule.draftHandover) : 0 };
  }

  toggleHandover(rule: EditableRule, enabled: boolean): void {
    rule.draftHasHandover = enabled;
    // Réactivée : la durée d'avant, sinon celle par défaut du type, sinon la moitié du préavis.
    if (enabled && !(Number(rule.draftHandover) > 0)) {
      rule.draftHandover =
        rule.handoverDays || rule.defaults.handoverDays || Math.max(1, Math.floor(Number(rule.draftNotice) / 2));
    }
  }

  changed(rule: EditableRule): boolean {
    const draft = this.draftRule(rule);
    return draft.noticeDays !== rule.noticeDays || draft.handoverDays !== rule.handoverDays || !rule.configured;
  }

  invalid(rule: EditableRule): string {
    const { noticeDays: notice, handoverDays: handover } = this.draftRule(rule);
    if (!Number.isInteger(notice) || notice < 0 || notice > 180) return 'Préavis : de 0 à 180 jours (0 = départ le jour même).';
    if (!rule.draftHasHandover) return '';
    if (!Number.isInteger(handover) || handover < 1) return 'Passation : au moins 1 jour (ou désactivez l’option).';
    if (handover > notice) return 'La passation ne peut pas dépasser le préavis.';
    return '';
  }

  save(rule: EditableRule): void {
    this.saving.set(rule.id);
    this.api.setRule(rule.id, this.draftRule(rule)).subscribe({
      next: (saved) => this.replace(saved),
      error: (error: unknown) => {
        this.saving.set(null);
        this.error.set(apiErrorMessage(error, 'La règle n’a pas pu être enregistrée.'));
      },
    });
  }

  reset(rule: EditableRule): void {
    this.saving.set(rule.id);
    this.api.resetRule(rule.id).subscribe({
      next: (saved) => this.replace(saved),
      error: (error: unknown) => {
        this.saving.set(null);
        this.error.set(apiErrorMessage(error, 'La règle n’a pas pu être rétablie.'));
      },
    });
  }

  private replace(saved: ResignationRuleRow): void {
    this.saving.set(null);
    this.error.set('');
    this.rules.update((rules) => rules.map((rule) => (rule.id === saved.id ? this.editable(saved) : rule)));
  }

  private editable(rule: ResignationRuleRow): EditableRule {
    return { ...rule, draftNotice: rule.noticeDays, draftHandover: rule.handoverDays, draftHasHandover: rule.handoverDays > 0 };
  }
}
