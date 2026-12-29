import { Component, ElementRef, OnInit, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { catchError, forkJoin, map, of } from 'rxjs';
import {
  AbsenceDay,
  AbsenceRequest,
  AbsenceRequestStatus,
  AbsencesApiService,
  formatDuration,
  toMinutes,
  toTime,
  workedMinutes,
} from '../../core/absences/absences-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FocusTargetDirective, revealFocus } from '../../shared/focus-target';
import { PaginatorComponent, pager } from '../../shared/pagination';

const STATUS_LABELS: Record<AbsenceRequestStatus, string> = {
  PENDING: 'En attente',
  APPROVED: 'Approuvée',
  REJECTED: 'Refusée',
  CANCELLED: 'Annulée',
};

/** Durées proposées en un clic ; « Autre » laisse saisir le créneau. */
type Preset = 'ONE_HOUR' | 'TWO_HOURS' | 'MORNING' | 'AFTERNOON' | 'CUSTOM';

const PRESETS: { value: Preset; label: string }[] = [
  { value: 'ONE_HOUR', label: '1 heure' },
  { value: 'TWO_HOURS', label: '2 heures' },
  { value: 'MORNING', label: 'Matinée' },
  { value: 'AFTERNOON', label: 'Après-midi' },
  { value: 'CUSTOM', label: 'Autre créneau' },
];

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * « Demandes d'absence » : quelques heures ou une demi-journée pour ses affaires personnelles,
 * sans poser une journée de congé. La demande suit le circuit Absences (Configuration ›
 * Workflows) ; à l'accord final, le valideur choisit s'il y a retenue sur salaire.
 */
@Component({
  selector: 'app-absence-requests',
  imports: [FormsModule, NgTemplateOutlet, PaginatorComponent, FocusTargetDirective],
  styleUrls: ['../../shared/page.scss'],
  styles: `
    .request-block { margin-bottom: 1.4rem; }
    .block-heading { align-items: center; display: flex; flex-wrap: wrap; gap: 1rem; justify-content: space-between; margin-bottom: 0.8rem; }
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
    .pay-tag { border-radius: 999px; display: inline-block; font-size: 0.72rem; font-weight: 700; margin-top: 0.35rem; padding: 0.12rem 0.5rem; }
    .pay-tag.is-deducted { background: var(--danger-soft); color: var(--danger-text); }
    .pay-tag.is-paid { background: var(--surface-3); color: var(--text-2); }
    .filters { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .filters button { background: var(--surface); border: 1px solid var(--accent-line); border-radius: 999px; color: var(--text-2); cursor: pointer; font: inherit; font-size: 0.8rem; font-weight: 620; padding: 0.3rem 0.75rem; }
    .filters button.is-active { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
    .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .duration { font-weight: 700; }

    .request-dialog { max-width: 36rem; width: calc(100% - 2rem); }
    .request-card { display: grid; gap: 1.1rem; padding: 1.4rem 1.5rem; }
    .request-header { align-items: flex-start; border-bottom: 1px solid var(--accent-line); display: flex; gap: 0.9rem; padding-bottom: 1rem; }
    .request-header > div { flex: 1; }
    .request-header h2 { color: var(--text); font-size: 1.1rem; margin: 0; }
    .request-header p { color: var(--text-3); font-size: 0.83rem; margin: 0.25rem 0 0; }
    .request-icon { align-items: center; background: var(--accent-soft); border-radius: 0.75rem; color: var(--accent-text); display: inline-flex; flex: none; height: 2.6rem; justify-content: center; width: 2.6rem; }
    .request-icon svg, .summary svg { fill: none; height: 1.3rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.3rem; }
    .request-body { display: grid; gap: 1rem; }
    .form-field { display: grid; gap: 0.4rem; }
    .form-label { color: var(--text-2); font-size: 0.84rem; font-weight: 650; }
    .form-label em { color: var(--warning-text); font-style: normal; }
    .form-label small { color: var(--text-4); font-weight: 500; }
    .form-field input, .form-field textarea {
      background: var(--surface); border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text); font: inherit; font-size: 0.9rem;
      padding: 0.6rem 0.75rem; transition: border-color 0.15s, box-shadow 0.15s; width: 100%;
    }
    .form-field textarea { min-height: 5rem; resize: vertical; }
    .form-field input:focus, .form-field textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 15%, transparent); outline: none; }
    .time-row { display: grid; gap: 0.8rem; grid-template-columns: 1fr 1fr; }
    .presets { display: flex; flex-wrap: wrap; gap: 0.45rem; }
    .presets button { background: var(--surface); border: 1px solid var(--line); border-radius: 999px; color: var(--text-2); cursor: pointer; font: inherit; font-size: 0.82rem; font-weight: 620; padding: 0.38rem 0.85rem; }
    .presets button.is-active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-text); }
    .presets button:disabled { cursor: not-allowed; opacity: 0.5; }
    .hours-hint { color: var(--text-3); font-size: 0.78rem; margin: 0; }
    .summary { align-items: flex-start; background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; color: var(--accent-text); display: flex; gap: 0.6rem; padding: 0.7rem 0.85rem; }
    .summary p { color: var(--text-2); font-size: 0.84rem; line-height: 1.45; margin: 0; }
    .summary.is-warning { background: var(--warning-soft); border-color: var(--warning-line); color: var(--warning-text); }
    .counter { color: var(--text-4); font-size: 0.72rem; justify-self: end; }
    .request-footer { border-top: 1px solid var(--accent-line); display: flex; gap: 0.6rem; justify-content: flex-end; padding-top: 1rem; }

    .recap { background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; display: grid; gap: 0.35rem; margin: 0; padding: 0.75rem 0.9rem; }
    .recap div { display: flex; font-size: 0.85rem; gap: 0.6rem; justify-content: space-between; }
    .recap dt { color: var(--text-3); }
    .recap dd { color: var(--text); font-weight: 650; margin: 0; text-align: right; }
    .pay-options { border: 0; display: grid; gap: 0.6rem; margin: 0; padding: 0; }
    .pay-options legend { color: var(--text-2); font-size: 0.84rem; font-weight: 650; margin-bottom: 0.5rem; }
    .pay-option { align-items: flex-start; border: 1px solid var(--line); border-radius: 0.7rem; cursor: pointer; display: flex; gap: 0.7rem; padding: 0.75rem 0.9rem; }
    .pay-option:has(input:checked) { background: var(--accent-soft); border-color: var(--accent); }
    .pay-option input { accent-color: var(--accent); margin-top: 0.2rem; }
    .pay-option strong { color: var(--text); display: block; font-size: 0.88rem; }
    .pay-option span { color: var(--text-3); display: block; font-size: 0.8rem; margin-top: 0.15rem; }
  `,
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Gestion des demandes</p>
        <h1>Demandes d’absence</h1>
        <p>Une heure, deux heures ou une demi-journée pour vos affaires personnelles, sans poser une journée de congé.</p>
      </div>
      @if (hasEmployee()) {
        <div class="heading-actions">
          <button class="button button-primary" type="button" (click)="openDialog()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Demander une absence
          </button>
        </div>
      }
    </section>

    @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement des demandes…</div>
    } @else {
      @if (!isManager() && toApprove().length > 0) {
        <section class="content-card request-block approve-box">
          <div class="block-heading">
            <div><h2>Absences à valider</h2><p>Demandes qui attendent votre décision.</p></div>
            <span class="count">{{ toApprove().length }}</span>
          </div>
          <div class="table-scroll">
            <table>
              <thead><tr><th>Employé</th><th>Jour</th><th>Créneau</th><th>Durée</th><th>Motif</th><th>Action</th></tr></thead>
              <tbody>
                @for (request of toApprovePager.items(); track request.id) {
                  <tr [appFocusTarget]="request.id">
                    <td>{{ employeeName(request) }}<small>{{ request.employee.employeeNumber }}</small></td>
                    <td>{{ dayLabel(request.date) }}</td>
                    <td>{{ request.startTime }} – {{ request.endTime }}</td>
                    <td class="duration">{{ duration(request.durationMinutes) }}</td>
                    <td>{{ request.reason }}</td>
                    <td><div class="actions">
                      <button class="action-icon is-success" type="button" [disabled]="saving()" (click)="openDecision(request)" [attr.aria-label]="'Approuver l’absence de ' + employeeName(request)" title="Approuver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                      <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="reject(request)" [attr.aria-label]="'Refuser l’absence de ' + employeeName(request)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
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
            <div><h2>Toutes les absences</h2><p>Approuvez ou refusez à l’étape qui vous revient (Configuration › Workflows › Absences).</p></div>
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
              <thead><tr><th>Employé</th><th>Jour</th><th>Créneau</th><th>Durée</th><th>Motif</th><th>Statut</th><th>Action</th></tr></thead>
              <tbody>
                @for (request of allPager.items(); track request.id) {
                  <tr [appFocusTarget]="request.id">
                    <td>{{ employeeName(request) }}<small>{{ request.employee.employeeNumber }}</small></td>
                    <td>{{ dayLabel(request.date) }}</td>
                    <td>{{ request.startTime }} – {{ request.endTime }}</td>
                    <td class="duration">{{ duration(request.durationMinutes) }}</td>
                    <td>{{ request.reason }}</td>
                    <td>
                      <span [class]="'pill pill-' + request.status">{{ statusLabel(request.status) }}</span>
                      @if (request.status === 'PENDING' && request.currentStepLabel) { <small>Étape : {{ request.currentStepLabel }}</small> }
                      @if (request.status === 'APPROVED') { <ng-container [ngTemplateOutlet]="payTag" [ngTemplateOutletContext]="{ $implicit: request }" /> }
                      @if (request.reviewerNote) { <small>« {{ request.reviewerNote }} »</small> }
                    </td>
                    <td><div class="actions">
                      @if (request.canDecide) {
                        <button class="action-icon is-success" type="button" [disabled]="saving()" (click)="openDecision(request)" [attr.aria-label]="'Approuver l’absence de ' + employeeName(request)" title="Approuver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                        <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="reject(request)" [attr.aria-label]="'Refuser l’absence de ' + employeeName(request)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
                      }
                    </div></td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="empty-state">Aucune absence dans cette catégorie.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="allPager" label="demandes" />
        </section>
      }

      @if (hasEmployee()) {
        <section class="content-card request-block">
          <div class="block-heading">
            <div><h2>Mes absences</h2><p>Une fois approuvée, l’absence est payée ou retenue sur le salaire, selon la décision de l’entreprise.</p></div>
            <span class="count">{{ mine().length }}</span>
          </div>
          <div class="table-scroll">
            <table>
              <thead><tr><th>Jour</th><th>Créneau</th><th>Durée</th><th>Motif</th><th>Statut</th><th>Action</th></tr></thead>
              <tbody>
                @for (request of minePager.items(); track request.id) {
                  <tr [appFocusTarget]="request.id">
                    <td>{{ dayLabel(request.date) }}</td>
                    <td>{{ request.startTime }} – {{ request.endTime }}</td>
                    <td class="duration">{{ duration(request.durationMinutes) }}</td>
                    <td>{{ request.reason }}</td>
                    <td>
                      <span [class]="'pill pill-' + request.status">{{ statusLabel(request.status) }}</span>
                      @if (request.status === 'PENDING' && request.currentStepLabel) { <small>En attente : {{ request.currentStepLabel }}</small> }
                      @if (request.status === 'APPROVED') { <ng-container [ngTemplateOutlet]="payTag" [ngTemplateOutletContext]="{ $implicit: request }" /> }
                      @if (request.reviewerNote) { <small>« {{ request.reviewerNote }} »</small> }
                    </td>
                    <td><div class="actions">
                      @if (request.status === 'PENDING') {
                        <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="cancel(request)" aria-label="Annuler la demande d’absence" title="Annuler la demande"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg></button>
                      }
                    </div></td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="empty-state">Vous n’avez fait aucune demande d’absence.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="minePager" label="demandes" />
        </section>
      } @else if (!isManager()) {
        <div class="notice notice-error" role="status">
          Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas demander d’absence.
        </div>
      }
    }

    <ng-template #payTag let-request>
      @if (request.salaryDeduction) {
        <span class="pay-tag is-deducted">Retenue sur salaire</span>
      } @else {
        <span class="pay-tag is-paid">Sans retenue</span>
      }
    </ng-template>

    <!-- Nouvelle demande -->
    <dialog #requestDialog class="app-dialog request-dialog" aria-labelledby="absence-request-title" (close)="dialogError.set('')">
      <form class="dialog-card request-card" (ngSubmit)="submit()">
        <header class="request-header">
          <span class="request-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          </span>
          <div>
            <h2 id="absence-request-title">Demander une absence</h2>
            <p>Quelques heures dans une journée de travail : la demande est envoyée à votre responsable pour validation.</p>
          </div>
          <button class="icon-button" type="button" (click)="closeDialog()" aria-label="Fermer la fenêtre" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        @if (dialogError()) { <div class="notice notice-error" role="alert">{{ dialogError() }}</div> }

        <div class="request-body">
          <label class="form-field" for="absence-date">
            <span class="form-label">Jour <em>*</em></span>
            <input id="absence-date" name="date" type="date" required [min]="minDate" [max]="maxDate"
              [ngModel]="date()" (ngModelChange)="changeDate($event)" />
          </label>

          <div class="form-field">
            <span class="form-label">Durée</span>
            <div class="presets" role="group" aria-label="Durée de l’absence">
              @for (item of presets; track item.value) {
                <button type="button" [class.is-active]="preset() === item.value" [disabled]="!day()?.working"
                  [attr.aria-pressed]="preset() === item.value" (click)="applyPreset(item.value)">{{ item.label }}</button>
              }
            </div>
            @if (day()?.working) {
              <p class="hours-hint">Vos heures ce jour-là : {{ sessionsLabel() }}</p>
            }
          </div>

          <div class="time-row">
            <label class="form-field" for="absence-start">
              <span class="form-label">De <em>*</em></span>
              <input id="absence-start" name="startTime" type="time" step="300" required
                [ngModel]="startTime()" (ngModelChange)="changeTime('start', $event)" />
            </label>
            <label class="form-field" for="absence-end">
              <span class="form-label">À <em>*</em></span>
              <input id="absence-end" name="endTime" type="time" step="300" required
                [ngModel]="endTime()" (ngModelChange)="changeTime('end', $event)" />
            </label>
          </div>

          @if (slotWarning(); as warning) {
            <div class="summary is-warning" role="status">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
              <p>{{ warning }}</p>
            </div>
          } @else if (missedMinutes() > 0) {
            <div class="summary" role="status">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></svg>
              <p>Absence de <strong>{{ duration(missedMinutes()) }}</strong> le {{ dayLabel(date()) }}, de {{ startTime() }} à {{ endTime() }}@if (crossesBreak()) {, pause non comptée}.</p>
            </div>
          }

          <label class="form-field" for="absence-reason">
            <span class="form-label">Motif <em>*</em></span>
            <textarea id="absence-reason" name="reason" rows="3" maxlength="500" required
              [ngModel]="reason()" (ngModelChange)="reason.set($event)" placeholder="Ex. rendez-vous médical, démarche administrative…"></textarea>
            <span class="counter">{{ reason().length }} / 500</span>
          </label>
        </div>

        <footer class="request-footer">
          <button class="button button-secondary" type="button" (click)="closeDialog()">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="!canSubmit()">{{ saving() ? 'Envoi…' : 'Envoyer la demande' }}</button>
        </footer>
      </form>
    </dialog>

    <!-- Approbation : choix de la retenue à l'accord final -->
    <dialog #decisionDialog class="app-dialog request-dialog" aria-labelledby="absence-decision-title" (close)="decisionError.set('')">
      @if (deciding(); as request) {
        <form class="dialog-card request-card" (ngSubmit)="approve()">
          <header class="request-header">
            <span class="request-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
            </span>
            <div>
              <h2 id="absence-decision-title">Approuver l’absence</h2>
              <p>{{ request.isFinalStep ? 'Votre accord est l’accord final : indiquez si l’absence est retenue sur le salaire.' : 'Votre accord transmet la demande à l’étape suivante du circuit.' }}</p>
            </div>
            <button class="icon-button" type="button" (click)="closeDecision()" aria-label="Fermer la fenêtre" title="Fermer">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </header>

          @if (decisionError()) { <div class="notice notice-error" role="alert">{{ decisionError() }}</div> }

          <div class="request-body">
            <dl class="recap">
              <div><dt>Employé</dt><dd>{{ employeeName(request) }}</dd></div>
              <div><dt>Jour</dt><dd>{{ dayLabel(request.date) }}</dd></div>
              <div><dt>Créneau</dt><dd>{{ request.startTime }} – {{ request.endTime }} ({{ duration(request.durationMinutes) }})</dd></div>
              <div><dt>Motif</dt><dd>{{ request.reason }}</dd></div>
            </dl>

            @if (request.isFinalStep) {
              <fieldset class="pay-options">
                <legend>Rémunération de l’absence <em>*</em></legend>
                <label class="pay-option">
                  <input type="radio" name="salaryDeduction" [value]="false" [ngModel]="salaryDeduction()" (ngModelChange)="salaryDeduction.set($event)" />
                  <div><strong>Sans retenue</strong><span>L’absence est payée : aucune déduction sur le salaire.</span></div>
                </label>
                <label class="pay-option">
                  <input type="radio" name="salaryDeduction" [value]="true" [ngModel]="salaryDeduction()" (ngModelChange)="salaryDeduction.set($event)" />
                  <div><strong>Retenue sur salaire</strong><span>{{ duration(request.durationMinutes) }} déduites au taux horaire, au calcul de la paie du mois.</span></div>
                </label>
              </fieldset>
            }

            <label class="form-field" for="absence-note">
              <span class="form-label">Commentaire <small>(facultatif)</small></span>
              <textarea id="absence-note" name="reviewerNote" rows="2" maxlength="500"
                [ngModel]="decisionNote()" (ngModelChange)="decisionNote.set($event)"></textarea>
            </label>
          </div>

          <footer class="request-footer">
            <button class="button button-secondary" type="button" (click)="closeDecision()">Annuler</button>
            <button class="button button-primary" type="submit" [disabled]="saving() || (request.isFinalStep && salaryDeduction() === null)">
              {{ saving() ? 'Enregistrement…' : 'Approuver' }}
            </button>
          </footer>
        </form>
      }
    </dialog>
  `,
})
export class AbsenceRequestsComponent implements OnInit {
  private readonly api = inject(AbsencesApiService);
  private readonly auth = inject(AuthService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('requestDialog');
  private readonly decisionDialog = viewChild<ElementRef<HTMLDialogElement>>('decisionDialog');

  /** Vue RH : toutes les absences du périmètre ; décider reste lié à l'étape du circuit. */
  readonly isManager = () => this.auth.hasPermission('leave.all.read');

  readonly presets = PRESETS;
  readonly filters: { value: AbsenceRequestStatus | 'ALL'; label: string }[] = [
    { value: 'PENDING', label: 'En attente' },
    { value: 'APPROVED', label: 'Approuvées' },
    { value: 'REJECTED', label: 'Refusées' },
    { value: 'CANCELLED', label: 'Annulées' },
    { value: 'ALL', label: 'Toutes' },
  ];

  readonly mine = signal<AbsenceRequest[]>([]);
  readonly all = signal<AbsenceRequest[]>([]);
  readonly toApprove = signal<AbsenceRequest[]>([]);
  readonly hasEmployee = signal(true);
  readonly statusFilter = signal<AbsenceRequestStatus | 'ALL'>('PENDING');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly filteredAll = computed(() => {
    const filter = this.statusFilter();
    return this.all().filter((request) => filter === 'ALL' || request.status === filter);
  });
  readonly toApprovePager = pager(() => this.toApprove());
  readonly allPager = pager(() => this.filteredAll());
  readonly minePager = pager(() => this.mine());

  // ─── Nouvelle demande ───
  readonly minDate = isoDay(new Date(Date.now() - 30 * DAY_MS));
  readonly maxDate = isoDay(new Date(Date.now() + 365 * DAY_MS));
  readonly date = signal(isoDay(new Date()));
  readonly day = signal<AbsenceDay | null>(null);
  readonly preset = signal<Preset>('ONE_HOUR');
  readonly startTime = signal('');
  readonly endTime = signal('');
  readonly reason = signal('');
  readonly dialogError = signal('');

  readonly missedMinutes = computed(() => {
    const day = this.day();
    if (!day?.working || !this.startTime() || !this.endTime()) return 0;
    return workedMinutes(day.sessions, this.startTime(), this.endTime());
  });
  /** Le créneau enjambe la pause entre deux séances : elle n'est pas décomptée. */
  readonly crossesBreak = computed(() => {
    if (!this.startTime() || !this.endTime()) return false;
    return toMinutes(this.endTime()) - toMinutes(this.startTime()) > this.missedMinutes();
  });
  readonly sessionsLabel = computed(() =>
    (this.day()?.sessions ?? []).map((session) => `${session.start} – ${session.end}`).join(' et '),
  );
  readonly slotWarning = computed(() => {
    const day = this.day();
    if (!day) return '';
    if (day.holiday) return 'Ce jour est férié : aucune absence à demander.';
    if (!day.working) return 'Ce jour n’est pas travaillé selon votre horaire.';
    if (!this.startTime() || !this.endTime()) return '';
    if (toMinutes(this.endTime()) <= toMinutes(this.startTime())) return 'L’heure de fin doit être après l’heure de début.';
    if (this.missedMinutes() === 0) return `Ce créneau est en dehors de vos heures de travail (${this.sessionsLabel()}).`;
    return '';
  });
  readonly canSubmit = computed(
    () => !this.saving() && !this.slotWarning() && this.missedMinutes() > 0 && this.reason().trim().length >= 3,
  );

  // ─── Approbation ───
  readonly deciding = signal<AbsenceRequest | null>(null);
  readonly salaryDeduction = signal<boolean | null>(null);
  readonly decisionNote = signal('');
  readonly decisionError = signal('');

  private openedFromLink = false;

  constructor() {
    // Clic sur une notification : la demande concernée, filtre « Toutes » si besoin.
    revealFocus((id) => {
      const isRequest = (request: AbsenceRequest) => request.id === id;
      if (this.toApprovePager.reveal(isRequest)) return;
      if (this.all().some(isRequest)) {
        if (!this.filteredAll().some(isRequest)) untracked(() => this.statusFilter.set('ALL'));
        this.allPager.reveal(isRequest);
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
      // 403 : compte sans fiche employé (administrateur…).
      mine: this.api.mine().pipe(
        map((requests) => ({ ok: true, requests })),
        catchError(() => of({ ok: false, requests: [] as AbsenceRequest[] })),
      ),
      all: this.isManager() ? this.api.all() : of([] as AbsenceRequest[]),
      toApprove: this.isManager() ? of([] as AbsenceRequest[]) : this.api.toApprove(),
    }).subscribe({
      next: ({ mine, all, toApprove }) => {
        this.mine.set(mine.requests);
        this.hasEmployee.set(mine.ok);
        this.all.set(all);
        this.toApprove.set(toApprove);
        this.loading.set(false);
        if (mine.ok && this.route.snapshot.queryParamMap.has('nouvelle') && !this.openedFromLink) {
          this.openedFromLink = true;
          setTimeout(() => this.openDialog());
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les demandes d’absence.'));
      },
    });
  }

  statusLabel(status: AbsenceRequestStatus): string {
    return STATUS_LABELS[status];
  }

  countFor(filter: AbsenceRequestStatus | 'ALL'): number {
    return filter === 'ALL' ? this.all().length : this.all().filter((request) => request.status === filter).length;
  }

  employeeName(request: AbsenceRequest): string {
    return `${request.employee.firstName} ${request.employee.lastName}`;
  }

  duration(minutes: number): string {
    return formatDuration(minutes);
  }

  /** « mar. 12 janv. 2027 » (jour enregistré à minuit UTC). */
  dayLabel(value: string): string {
    const date = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
    return date.toLocaleDateString('fr-FR', {
      timeZone: 'UTC',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  // ─── Nouvelle demande ───

  openDialog(): void {
    this.reason.set('');
    this.dialogError.set('');
    this.preset.set('ONE_HOUR');
    this.changeDate(isoDay(new Date()));
    this.dialog()?.nativeElement.showModal();
  }

  closeDialog(): void {
    this.dialog()?.nativeElement.close();
  }

  changeDate(value: string): void {
    this.date.set(value);
    this.day.set(null);
    if (!value) return;
    this.api.day(value).subscribe({
      next: (day) => {
        if (this.date() !== value) return;
        this.day.set(day);
        this.applyPreset(this.preset());
      },
      error: (error: unknown) => this.dialogError.set(apiErrorMessage(error, 'Impossible de lire votre horaire.')),
    });
  }

  /** Remplit le créneau : 1 h / 2 h depuis l'heure de début, ou la demi-journée de l'horaire. */
  applyPreset(preset: Preset): void {
    this.preset.set(preset);
    const day = this.day();
    if (!day?.working) return;
    const first = day.sessions[0]?.start ?? '08:00';
    switch (preset) {
      case 'MORNING':
      case 'AFTERNOON': {
        const half = preset === 'MORNING' ? day.morning : day.afternoon;
        if (half) {
          this.startTime.set(half.start);
          this.endTime.set(half.end);
        }
        return;
      }
      case 'ONE_HOUR':
      case 'TWO_HOURS': {
        const start = this.startTime() && this.inSessions(this.startTime()) ? this.startTime() : first;
        this.startTime.set(start);
        this.endTime.set(this.addWorked(start, preset === 'ONE_HOUR' ? 60 : 120));
        return;
      }
      case 'CUSTOM':
        if (!this.startTime()) this.startTime.set(first);
        if (!this.endTime()) this.endTime.set(this.addWorked(first, 60));
    }
  }

  changeTime(which: 'start' | 'end', value: string): void {
    if (which === 'start') {
      this.startTime.set(value);
      // 1 h / 2 h : la fin suit l'heure de début.
      const preset = this.preset();
      if (value && (preset === 'ONE_HOUR' || preset === 'TWO_HOURS')) {
        this.endTime.set(this.addWorked(value, preset === 'ONE_HOUR' ? 60 : 120));
        return;
      }
    } else {
      this.endTime.set(value);
    }
    this.preset.set('CUSTOM');
  }

  submit(): void {
    if (!this.canSubmit()) return;
    this.saving.set(true);
    this.dialogError.set('');
    this.api
      .create({ date: this.date(), startTime: this.startTime(), endTime: this.endTime(), reason: this.reason().trim() })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeDialog();
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(apiErrorMessage(error, 'La demande n’a pas pu être envoyée.'));
        },
      });
  }

  // ─── Décision ───

  openDecision(request: AbsenceRequest): void {
    this.deciding.set(request);
    this.salaryDeduction.set(null);
    this.decisionNote.set('');
    this.decisionError.set('');
    this.decisionDialog()?.nativeElement.showModal();
  }

  closeDecision(): void {
    this.decisionDialog()?.nativeElement.close();
    this.deciding.set(null);
  }

  approve(): void {
    const request = this.deciding();
    if (!request || this.saving()) return;
    const deduction = this.salaryDeduction();
    if (request.isFinalStep && deduction === null) return;
    this.saving.set(true);
    this.api
      .decide(request.id, {
        decision: 'APPROVE',
        reviewerNote: this.decisionNote().trim() || undefined,
        ...(request.isFinalStep ? { salaryDeduction: deduction === true } : {}),
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeDecision();
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.decisionError.set(apiErrorMessage(error, 'La décision n’a pas pu être enregistrée.'));
        },
      });
  }

  async reject(request: AbsenceRequest): Promise<void> {
    const answer = await this.confirmDialog.ask({
      title: 'Refuser cette absence ?',
      details: [
        { label: 'Employé', value: this.employeeName(request) },
        { label: 'Créneau', value: `${this.dayLabel(request.date)}, ${request.startTime} – ${request.endTime}` },
      ],
      inputLabel: 'Motif du refus',
      placeholder: 'ex. Période de forte activité…',
      confirmLabel: 'Refuser',
    });
    if (answer === null) return;
    this.saving.set(true);
    this.api.decide(request.id, { decision: 'REJECT', reviewerNote: answer.trim() || undefined }).subscribe({
      next: () => {
        this.saving.set(false);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La décision n’a pas pu être enregistrée.'));
      },
    });
  }

  async cancel(request: AbsenceRequest): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Annuler cette demande ?',
      details: [{ label: 'Créneau', value: `${this.dayLabel(request.date)}, ${request.startTime} – ${request.endTime}` }],
      confirmLabel: 'Annuler la demande',
      cancelLabel: 'Garder ma demande',
    });
    if (!confirmed) return;
    this.saving.set(true);
    this.api.cancel(request.id).subscribe({
      next: () => {
        this.saving.set(false);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La demande n’a pas pu être annulée.'));
      },
    });
  }

  private inSessions(time: string): boolean {
    const value = toMinutes(time);
    return (this.day()?.sessions ?? []).some((session) => toMinutes(session.start) <= value && value < toMinutes(session.end));
  }

  /**
   * Heure de fin pour `minutes` de travail depuis `start` : la pause entre deux séances est
   * sautée (11 h + 2 h avec pause 12 h – 13 h → 14 h). Bornée à la fin de la journée.
   */
  private addWorked(start: string, minutes: number): string {
    const sessions = this.day()?.sessions ?? [];
    let remaining = minutes;
    let cursor = toMinutes(start);
    for (const session of sessions) {
      const from = Math.max(cursor, toMinutes(session.start));
      const to = toMinutes(session.end);
      if (from >= to) continue;
      const used = Math.min(remaining, to - from);
      cursor = from + used;
      remaining -= used;
      if (remaining === 0) return toTime(cursor);
    }
    return sessions.length ? toTime(Math.max(cursor, toMinutes(sessions[sessions.length - 1].end))) : toTime(cursor + minutes);
  }
}
