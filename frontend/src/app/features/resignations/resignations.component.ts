import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { catchError, forkJoin, map, of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import {
  HandoverTask,
  Resignation,
  ResignationCandidate,
  ResignationPreview,
  ResignationStatus,
  ResignationsApiService,
  ruleSummary,
} from '../../core/resignations/resignations-api.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FocusTargetDirective, revealFocus } from '../../shared/focus-target';
import { PaginatorComponent, pager } from '../../shared/pagination';

const STATUS_LABELS: Record<ResignationStatus, string> = {
  PENDING: 'En validation',
  NOTICE: 'Préavis en cours',
  CLOSED: 'Clôturée',
  REJECTED: 'Refusée',
  CANCELLED: 'Annulée',
};

type StepState = 'done' | 'current' | 'upcoming' | 'stopped';
interface TimelineStep {
  title: string;
  detail: string;
  state: StepState;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const todayIso = () => isoDay(new Date());

/** Dates prévues (même calcul que le serveur) : préavis depuis la démission, passation en fin de préavis. */
function planned(start: string, rule: { noticeDays: number; handoverDays: number }, desired?: string) {
  const startTime = new Date(`${start}T00:00:00.000Z`).getTime();
  const earliest = isoDay(new Date(startTime + rule.noticeDays * DAY_MS));
  const last = desired && desired > earliest ? desired : earliest;
  const lastTime = new Date(`${last}T00:00:00.000Z`).getTime();
  const handoverStart =
    rule.handoverDays > 0 ? isoDay(new Date(Math.max(startTime, lastTime - rule.handoverDays * DAY_MS))) : null;
  return { earliest, last, handoverStart };
}

/** Explication de la procédure pour un type de contrat : déroulé et dates prévues. */
export interface ProcedureExplanation {
  title: string;
  steps: string[];
  note: string;
}

const frDay = (iso: string) => new Date(`${iso}T00:00:00.000Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
const days = (count: number) => `${count} jour${count > 1 ? 's' : ''}`;
/** « d’un mois (30 jours) », « de 15 jours » */
const ofNotice = (count: number) => (count === 30 ? 'd’un mois (30 jours)' : `de ${days(count)}`);

export function explainProcedure(
  contractType: string | null,
  rule: { noticeDays: number; handoverDays: number; configured?: boolean },
  start: string,
  desired: string | undefined,
  mode: 'employee' | 'hr',
): ProcedureExplanation {
  const plan = planned(start, rule, desired);
  const contract = contractType ? `Contrat ${contractType}` : 'Type de contrat non renseigné';
  const note = rule.configured
    ? 'Durées fixées par l’entreprise pour ce type de contrat (Configuration › Démissions).'
    : 'Durées par défaut pour ce type de contrat, réglables dans Configuration › Démissions.';
  const validation =
    mode === 'employee'
      ? 'Votre démission est transmise à votre responsable pour validation.'
      : 'La procédure démarre aussitôt, sans circuit de validation.';
  if (rule.noticeDays === 0 && rule.handoverDays === 0) {
    return {
      title: `${contract} — sans préavis`,
      steps: [
        mode === 'employee'
          ? 'Aucun préavis ni passation : vous pouvez quitter l’entreprise le jour même de votre démission.'
          : 'Aucun préavis ni passation : l’employé peut quitter l’entreprise le jour même de sa démission.',
        mode === 'employee'
          ? 'Votre responsable approuve la demande et règle le solde (reste de salaire, congés…) : la procédure est alors terminée.'
          : 'Réglez le solde (reste de salaire, congés…) puis clôturez la procédure.',
      ],
      note,
    };
  }
  const steps = [
    validation,
    `Préavis ${ofNotice(rule.noticeDays)} à compter de la démission : du ${frDay(start)} au ${frDay(plan.last)}.`,
  ];
  if (rule.handoverDays > 0 && plan.handoverStart) {
    steps.push(
      `Passation des responsabilités pendant les ${days(rule.handoverDays)} de fin de préavis : du ${frDay(plan.handoverStart)} au ${frDay(plan.last)} (transmission des dossiers, formation du remplaçant).`,
    );
  } else {
    steps.push('Pas de passation des responsabilités prévue pour ce contrat.');
  }
  steps.push(`Clôture définitive après le dernier jour, le ${frDay(plan.last)}.`);
  return { title: `${contract} — préavis ${ofNotice(rule.noticeDays)}`, steps, note };
}

/**
 * « Démissions » : l'employé dépose sa démission (circuit Configuration › Workflows ›
 * Démissions) ou les RH lancent directement la procédure. Préavis et passation selon le
 * type de contrat (Configuration › Démissions), suivi des dates, du remplaçant et des
 * tâches de passation, puis clôture définitive (fiche et compte désactivés).
 */
@Component({
  selector: 'app-resignations',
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
    .pill { border-radius: 999px; display: inline-block; font-size: 0.75rem; font-weight: 700; padding: 0.2rem 0.6rem; white-space: nowrap; }
    .pill-PENDING { background: var(--warning-soft); color: var(--warning-text); }
    .pill-NOTICE { background: var(--accent-soft); color: var(--accent-text); }
    .pill-CLOSED { background: var(--success-soft); color: var(--success-text); }
    .pill-REJECTED { background: var(--danger-soft); color: var(--danger-text); }
    .pill-CANCELLED { background: var(--surface-3); color: var(--text-3); }
    .tag { background: var(--surface-3); border-radius: 999px; color: var(--text-2); display: inline-block; font-size: 0.7rem; font-weight: 700; margin-top: 0.3rem; padding: 0.1rem 0.5rem; }
    .tag.is-ready { background: var(--success-soft); color: var(--success-text); }
    .filters { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .filters button { background: var(--surface); border: 1px solid var(--accent-line); border-radius: 999px; color: var(--text-2); cursor: pointer; font: inherit; font-size: 0.8rem; font-weight: 620; padding: 0.3rem 0.75rem; }
    .filters button.is-active { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
    .actions { display: flex; flex-wrap: wrap; gap: 0.4rem; }
    .progress { background: var(--surface-3); border-radius: 999px; height: 0.4rem; margin-top: 0.35rem; overflow: hidden; width: 7rem; }
    .progress span { background: var(--accent); display: block; height: 100%; }

    .timeline { display: grid; gap: 0; list-style: none; margin: 0; padding: 0; }
    .timeline li { display: grid; gap: 0.15rem 0.8rem; grid-template-columns: 1.6rem 1fr; padding-bottom: 0.9rem; position: relative; }
    .timeline li:not(:last-child)::before { background: var(--line); bottom: 0; content: ''; left: 0.75rem; position: absolute; top: 1.6rem; width: 2px; }
    .timeline .dot { align-items: center; background: var(--surface-3); border: 2px solid var(--line); border-radius: 50%; color: var(--text-3); display: inline-flex; font-size: 0.7rem; font-weight: 800; height: 1.6rem; justify-content: center; width: 1.6rem; z-index: 1; }
    .timeline .is-done .dot { background: var(--success-soft); border-color: var(--success-text); color: var(--success-text); }
    .timeline .is-current .dot { background: var(--accent-soft); border-color: var(--accent); color: var(--accent-text); }
    .timeline .is-stopped .dot { background: var(--danger-soft); border-color: var(--danger-text); color: var(--danger-text); }
    .timeline strong { color: var(--text); font-size: 0.88rem; }
    .timeline p { color: var(--text-3); font-size: 0.8rem; grid-column: 2; margin: 0; }
    .mine-card { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); }
    .mine-card + .mine-card { border-top: 1px dashed var(--accent-line); margin-top: 1rem; padding-top: 1rem; }
    .mine-facts { display: grid; gap: 0.5rem; }
    .mine-facts h3 { align-items: center; color: var(--text); display: flex; font-size: 0.98rem; gap: 0.6rem; margin: 0; }
    @media (max-width: 760px) { .mine-card { grid-template-columns: 1fr; } }

    .request-dialog { max-width: 38rem; width: calc(100% - 2rem); }
    .follow-dialog { max-width: 56rem; width: calc(100% - 2rem); }
    .request-card { display: grid; gap: 1.1rem; padding: 1.4rem 1.5rem; }
    .request-header { align-items: flex-start; border-bottom: 1px solid var(--accent-line); display: flex; gap: 0.9rem; padding-bottom: 1rem; }
    .request-header > div { flex: 1; }
    .request-header h2 { color: var(--text); font-size: 1.1rem; margin: 0; }
    .request-header p { color: var(--text-3); font-size: 0.83rem; margin: 0.25rem 0 0; }
    .request-icon { align-items: center; background: var(--accent-soft); border-radius: 0.75rem; color: var(--accent-text); display: inline-flex; flex: none; height: 2.6rem; justify-content: center; width: 2.6rem; }
    .request-icon svg, .info svg { fill: none; height: 1.3rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.3rem; }
    .request-body { display: grid; gap: 1rem; }
    .form-field { display: grid; gap: 0.4rem; }
    .form-label { color: var(--text-2); font-size: 0.84rem; font-weight: 650; }
    .form-label em { color: var(--warning-text); font-style: normal; }
    .form-label small { color: var(--text-4); font-weight: 500; }
    .form-field input, .form-field textarea, .form-field select {
      background: var(--surface); border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text); font: inherit; font-size: 0.9rem;
      padding: 0.6rem 0.75rem; width: 100%;
    }
    .form-field select { appearance: auto; cursor: pointer; }
    .form-field textarea { min-height: 5rem; resize: vertical; }
    .form-field input:focus, .form-field textarea:focus, .form-field select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 15%, transparent); outline: none; }
    .grid-2 { display: grid; gap: 0.8rem; grid-template-columns: 1fr 1fr; }
    .grid-3 { display: grid; gap: 0.8rem; grid-template-columns: repeat(3, 1fr); }
    @media (max-width: 640px) { .grid-2, .grid-3 { grid-template-columns: 1fr; } }
    .info { align-items: flex-start; background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; color: var(--accent-text); display: flex; gap: 0.6rem; padding: 0.7rem 0.85rem; }
    .info p { color: var(--text-2); font-size: 0.84rem; line-height: 1.5; margin: 0; }
    .procedure { background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.75rem; display: grid; gap: 0.55rem; padding: 0.85rem 1rem; }
    .procedure h3 { align-items: center; color: var(--accent-text); display: flex; font-size: 0.92rem; gap: 0.5rem; margin: 0; }
    .procedure h3 svg { fill: none; height: 1.15rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.15rem; }
    .procedure ol { color: var(--text-2); display: grid; font-size: 0.84rem; gap: 0.35rem; line-height: 1.45; margin: 0; padding-left: 1.2rem; }
    .procedure small { color: var(--text-4); font-size: 0.75rem; }
    .info.is-warning { background: var(--warning-soft); border-color: var(--warning-line); color: var(--warning-text); }
    .request-footer { border-top: 1px solid var(--accent-line); display: flex; flex-wrap: wrap; gap: 0.6rem; justify-content: flex-end; padding-top: 1rem; }
    .request-footer .spacer { flex: 1; }
    .follow-grid { display: grid; gap: 1.4rem; grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.4fr); }
    @media (max-width: 820px) { .follow-grid { grid-template-columns: 1fr; } }
    .section-title { color: var(--text-2); font-size: 0.78rem; font-weight: 750; letter-spacing: 0.05em; margin: 0 0 0.6rem; text-transform: uppercase; }
    .tasks { display: grid; gap: 0.4rem; list-style: none; margin: 0; padding: 0; }
    .tasks li { align-items: center; border: 1px solid var(--line); border-radius: 0.6rem; display: flex; gap: 0.6rem; padding: 0.5rem 0.7rem; }
    .tasks li.is-done span { color: var(--text-3); text-decoration: line-through; }
    .tasks input[type='checkbox'] { accent-color: var(--accent); height: 1rem; width: 1rem; }
    .tasks span { color: var(--text); flex: 1; font-size: 0.86rem; }
    .tasks small { color: var(--text-4); font-size: 0.74rem; }
    .task-add { display: flex; gap: 0.5rem; margin-top: 0.5rem; }
    .task-add input { background: var(--surface); border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text); flex: 1; font: inherit; font-size: 0.86rem; padding: 0.5rem 0.7rem; }
    .reason { color: var(--text-2); font-size: 0.86rem; margin: 0; white-space: pre-line; }
  `,
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Gestion des demandes</p>
        <h1>Démissions</h1>
        <p>Dépôt de la démission, préavis et passation des responsabilités selon le type de contrat, jusqu’à la clôture définitive.</p>
      </div>
      <div class="heading-actions">
        @if (canStart()) {
          <button class="button button-secondary" type="button" (click)="openStart()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Lancer une procédure
          </button>
        }
        @if (hasEmployee() && !hasOpenOwn()) {
          <button class="button button-primary" type="button" (click)="openSubmit()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" /></svg>
            Déposer ma démission
          </button>
        }
      </div>
    </section>

    @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement des procédures…</div>
    } @else {
      @if (hasEmployee() && mine().length > 0) {
        <section class="content-card request-block">
          <div class="block-heading">
            <div><h2>Ma démission</h2><p>Suivez les étapes et les dates de votre procédure.</p></div>
          </div>
          @for (item of mine(); track item.id) {
            <div class="mine-card" [appFocusTarget]="item.id">
              <div class="mine-facts">
                <h3>{{ item.contractTypeLabel || 'Contrat non précisé' }} <span [class]="'pill pill-' + item.status">{{ statusLabel(item.status) }}</span></h3>
                <p class="reason">{{ item.reason }}</p>
                @if (item.reviewerNote) { <small>Commentaire : « {{ item.reviewerNote }} »</small> }
                @if (item.status === 'PENDING') {
                  <div><button class="button button-secondary" type="button" [disabled]="saving()" (click)="withdraw(item)">Retirer ma démission</button></div>
                }
              </div>
              <ng-container [ngTemplateOutlet]="timelineTpl" [ngTemplateOutletContext]="{ $implicit: item }" />
            </div>
          }
        </section>
      }

      @if (!isReader() && toApprove().length > 0) {
        <section class="content-card request-block approve-box">
          <div class="block-heading">
            <div><h2>Démissions à valider</h2><p>Démissions qui attendent votre décision.</p></div>
            <span class="count">{{ toApprove().length }}</span>
          </div>
          <div class="table-scroll">
            <table>
              <thead><tr><th>Employé</th><th>Contrat</th><th>Déposée le</th><th>Dernier jour prévu</th><th>Motif</th><th>Action</th></tr></thead>
              <tbody>
                @for (item of toApprovePager.items(); track item.id) {
                  <tr [appFocusTarget]="item.id">
                    <td>{{ employeeName(item) }}<small>{{ item.employee.employeeNumber }}</small></td>
                    <td>{{ item.contractTypeLabel || '—' }}</td>
                    <td>{{ day(item.createdAt) }}</td>
                    <td>{{ day(item.lastWorkingDay) }}</td>
                    <td>{{ item.reason }}</td>
                    <td><ng-container [ngTemplateOutlet]="decideTpl" [ngTemplateOutletContext]="{ $implicit: item }" /></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="toApprovePager" label="démissions" />
        </section>
      }

      @if (isReader()) {
        <section class="content-card request-block">
          <div class="block-heading">
            <div><h2>Procédures de démission</h2><p>Validation, préavis, passation et clôture de chaque procédure.</p></div>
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
              <thead><tr><th>Employé</th><th>Contrat</th><th>Démission</th><th>Dernier jour</th><th>Passation</th><th>Statut</th><th>Action</th></tr></thead>
              <tbody>
                @for (item of allPager.items(); track item.id) {
                  <tr [appFocusTarget]="item.id">
                    <td>{{ employeeName(item) }}<small>{{ item.employee.employeeNumber }}</small></td>
                    <td>{{ item.contractTypeLabel || '—' }}<small>{{ summary(item) }}</small></td>
                    <td>{{ day(item.noticeStartDate) }}
                      @if (item.initiatedBy === 'HR') { <span class="tag">Lancée par les RH</span> }
                    </td>
                    <td>{{ day(item.lastWorkingDay) }}
                      @if (item.readyToClose) { <span class="tag is-ready">À clôturer</span> }
                      @if (item.returnDate) { <span class="tag is-ready">Revenu le {{ day(item.returnDate) }}</span> }
                    </td>
                    <td>
                      @if (item.handoverTasks.length) {
                        {{ doneCount(item) }} / {{ item.handoverTasks.length }} tâches
                        <div class="progress" aria-hidden="true"><span [style.width.%]="progress(item)"></span></div>
                      } @else { — }
                      @if (item.successor) { <small>Remplaçant : {{ item.successor.firstName }} {{ item.successor.lastName }}</small> }
                    </td>
                    <td>
                      <span [class]="'pill pill-' + item.status">{{ statusLabel(item.status) }}</span>
                      @if (item.status === 'PENDING' && item.currentStepLabel) { <small>Étape : {{ item.currentStepLabel }}</small> }
                    </td>
                    <td><div class="actions">
                      <button class="action-icon" type="button" (click)="openFollow(item)" [attr.aria-label]="'Suivre la procédure de ' + employeeName(item)" title="Suivre la procédure"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg></button>
                      @if (item.canDecide) { <ng-container [ngTemplateOutlet]="decideTpl" [ngTemplateOutletContext]="{ $implicit: item }" /> }
                    </div></td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="empty-state">Aucune procédure dans cette catégorie.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="allPager" label="procédures" />
        </section>
      }

      @if (!hasEmployee() && !isReader()) {
        <div class="notice notice-error" role="status">Ce compte n’est lié à aucune fiche employé active : il ne peut pas déposer de démission.</div>
      }
    }

    <ng-template #decideTpl let-item>
      <div class="actions">
        <button class="action-icon is-success" type="button" [disabled]="saving()" (click)="decide(item, 'APPROVE')" [attr.aria-label]="'Accepter la démission de ' + employeeName(item)" title="Accepter"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
        <button class="action-icon is-danger" type="button" [disabled]="saving()" (click)="decide(item, 'REJECT')" [attr.aria-label]="'Refuser la démission de ' + employeeName(item)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
      </div>
    </ng-template>

    <ng-template #procedureTpl let-explanation>
      @if (explanation) {
        <section class="procedure" aria-label="Déroulé de la procédure">
          <h3><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h4" /></svg>{{ explanation.title }}</h3>
          <ol>
            @for (step of explanation.steps; track $index) { <li>{{ step }}</li> }
          </ol>
          <small>{{ explanation.note }}</small>
        </section>
      }
    </ng-template>

    <ng-template #timelineTpl let-item>
      <ol class="timeline" aria-label="Étapes de la procédure">
        @for (step of timeline(item); track step.title; let index = $index) {
          <li [class]="'is-' + step.state">
            <span class="dot">{{ step.state === 'done' ? '✓' : step.state === 'stopped' ? '×' : index + 1 }}</span>
            <strong>{{ step.title }}</strong>
            <p>{{ step.detail }}</p>
          </li>
        }
      </ol>
    </ng-template>

    <!-- Dépôt par l'employé -->
    <dialog #submitDialog class="app-dialog request-dialog" aria-labelledby="resignation-submit-title" (close)="dialogError.set('')">
      <form class="dialog-card request-card" (ngSubmit)="submit()">
        <header class="request-header">
          <span class="request-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" /></svg></span>
          <div>
            <h2 id="resignation-submit-title">Déposer ma démission</h2>
            <p>Votre démission est transmise pour validation ; le préavis court à partir d’aujourd’hui.</p>
          </div>
          <button class="icon-button" type="button" (click)="closeDialog(submitDialog)" aria-label="Fermer la fenêtre" title="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </header>
        @if (dialogError()) { <div class="notice notice-error" role="alert">{{ dialogError() }}</div> }
        @if (preview(); as info) {
          <div class="request-body">
            <ng-container [ngTemplateOutlet]="procedureTpl" [ngTemplateOutletContext]="{ $implicit: employeeProcedure() }" />
            <label class="form-field" for="resignation-last-day">
              <span class="form-label">Dernier jour souhaité <small>(facultatif)</small></span>
              <input id="resignation-last-day" name="desiredLastDay" type="date" [min]="info.earliestLastDay.slice(0, 10)"
                [ngModel]="desiredLastDay()" (ngModelChange)="desiredLastDay.set($event)" />
            </label>
            <label class="form-field" for="resignation-reason">
              <span class="form-label">Motif <em>*</em></span>
              <textarea id="resignation-reason" name="reason" rows="4" maxlength="1000" required
                [ngModel]="reason()" (ngModelChange)="reason.set($event)" placeholder="Ex. nouvelle opportunité professionnelle, projet personnel…"></textarea>
            </label>
          </div>
        } @else {
          <div class="loading-card"><span class="loading-dot"></span>Lecture de votre contrat…</div>
        }
        <footer class="request-footer">
          <button class="button button-secondary" type="button" (click)="closeDialog(submitDialog)">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="saving() || !preview() || reason().trim().length < 3">{{ saving() ? 'Envoi…' : 'Déposer ma démission' }}</button>
        </footer>
      </form>
    </dialog>

    <!-- Lancement par les RH -->
    <dialog #startDialog class="app-dialog request-dialog" aria-labelledby="resignation-start-title" (close)="dialogError.set('')">
      <form class="dialog-card request-card" (ngSubmit)="start()">
        <header class="request-header">
          <span class="request-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M17 11h6" /></svg></span>
          <div>
            <h2 id="resignation-start-title">Lancer une procédure de démission</h2>
            <p>Pour une démission remise aux RH : le préavis commence aussitôt, sans circuit de validation.</p>
          </div>
          <button class="icon-button" type="button" (click)="closeDialog(startDialog)" aria-label="Fermer la fenêtre" title="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </header>
        @if (dialogError()) { <div class="notice notice-error" role="alert">{{ dialogError() }}</div> }
        <div class="request-body">
          <label class="form-field" for="resignation-employee">
            <span class="form-label">Employé <em>*</em></span>
            <select id="resignation-employee" name="employeeId" required [ngModel]="startEmployeeId()" (ngModelChange)="startEmployeeId.set($event)">
              <option value="">Choisir un employé…</option>
              @for (candidate of candidates(); track candidate.id) {
                <option [value]="candidate.id" [disabled]="candidate.hasOpenProcedure">
                  {{ candidate.firstName }} {{ candidate.lastName }} ({{ candidate.employeeNumber }}){{ candidate.hasOpenProcedure ? ' — procédure en cours' : '' }}
                </option>
              }
            </select>
          </label>
          <div class="grid-2">
            <label class="form-field" for="resignation-start-date">
              <span class="form-label">Jour de la démission <em>*</em></span>
              <input id="resignation-start-date" name="noticeStartDate" type="date" required [ngModel]="startDate()" (ngModelChange)="startDate.set($event)" />
            </label>
            <label class="form-field" for="resignation-start-last">
              <span class="form-label">Dernier jour souhaité <small>(facultatif)</small></span>
              <input id="resignation-start-last" name="startDesired" type="date" [min]="startPlan()?.earliest ?? ''" [ngModel]="startDesired()" (ngModelChange)="startDesired.set($event)" />
            </label>
          </div>
          @if (hrProcedure(); as explanation) {
            <ng-container [ngTemplateOutlet]="procedureTpl" [ngTemplateOutletContext]="{ $implicit: explanation }" />
          }
          <label class="form-field" for="resignation-start-reason">
            <span class="form-label">Motif <em>*</em></span>
            <textarea id="resignation-start-reason" name="startReason" rows="3" maxlength="1000" required
              [ngModel]="startReason()" (ngModelChange)="startReason.set($event)" placeholder="Ex. lettre de démission remise le…"></textarea>
          </label>
        </div>
        <footer class="request-footer">
          <button class="button button-secondary" type="button" (click)="closeDialog(startDialog)">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="saving() || !startEmployeeId() || !startDate() || startReason().trim().length < 3">{{ saving() ? 'Lancement…' : 'Lancer la procédure' }}</button>
        </footer>
      </form>
    </dialog>

    <!-- Suivi de la procédure -->
    <dialog #followDialog class="app-dialog follow-dialog" aria-labelledby="resignation-follow-title" (close)="dialogError.set('')">
      @if (following(); as item) {
        <form class="dialog-card request-card" (ngSubmit)="save()">
          <header class="request-header">
            <span class="request-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg></span>
            <div>
              <h2 id="resignation-follow-title">{{ employeeName(item) }} · {{ item.employee.employeeNumber }}</h2>
              <p>{{ item.contractTypeLabel || 'Contrat non précisé' }} — {{ summary(item) }} · <span [class]="'pill pill-' + item.status">{{ statusLabel(item.status) }}</span></p>
            </div>
            <button class="icon-button" type="button" (click)="closeFollow()" aria-label="Fermer la fenêtre" title="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
          </header>
          @if (dialogError()) { <div class="notice notice-error" role="alert">{{ dialogError() }}</div> }

          <div class="follow-grid">
            <div>
              <p class="section-title">Étapes</p>
              <ng-container [ngTemplateOutlet]="timelineTpl" [ngTemplateOutletContext]="{ $implicit: item }" />
              <p class="section-title">Motif</p>
              <p class="reason">{{ item.reason }}</p>
            </div>

            <div class="request-body">
              @if (editable()) {
                <div>
                  <p class="section-title">Dates</p>
                  <div [class]="hasHandover() ? 'grid-3' : 'grid-2'">
                    <label class="form-field" for="follow-last">
                      <span class="form-label">Dernier jour</span>
                      <input id="follow-last" name="lastWorkingDay" type="date" required [min]="item.noticeStartDate.slice(0, 10)" [ngModel]="editLast()" (ngModelChange)="editLast.set($event)" />
                    </label>
                    @if (hasHandover()) {
                      <label class="form-field" for="follow-handover-start">
                        <span class="form-label">Passation du</span>
                        <input id="follow-handover-start" name="handoverStartDate" type="date" [ngModel]="editHandoverStart()" (ngModelChange)="editHandoverStart.set($event)" />
                      </label>
                      <label class="form-field" for="follow-handover-end">
                        <span class="form-label">au</span>
                        <input id="follow-handover-end" name="handoverEndDate" type="date" [ngModel]="editHandoverEnd()" (ngModelChange)="editHandoverEnd.set($event)" />
                      </label>
                    }
                  </div>
                </div>
                @if (hasHandover()) {
                <label class="form-field" for="follow-successor">
                  <span class="form-label">Remplaçant <small>(reprend les responsabilités)</small></span>
                  <select id="follow-successor" name="successor" [ngModel]="editSuccessor()" (ngModelChange)="editSuccessor.set($event)">
                    <option value="">Aucun pour l’instant</option>
                    @for (candidate of successorOptions(); track candidate.id) {
                      <option [value]="candidate.id">{{ candidate.firstName }} {{ candidate.lastName }} ({{ candidate.employeeNumber }})</option>
                    }
                  </select>
                </label>
                }
              } @else {
                <div class="info">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8h.01" /></svg>
                  <p>
                    Dernier jour : <strong>{{ day(item.lastWorkingDay) }}</strong>.
                    @if (item.handoverStartDate && item.handoverEndDate) { Passation du {{ day(item.handoverStartDate) }} au {{ day(item.handoverEndDate) }}. }
                    @if (item.successor) { Remplaçant : {{ item.successor.firstName }} {{ item.successor.lastName }}. }
                    @if (item.closingNote) { <br />Note : « {{ item.closingNote }} » }
                  </p>
                </div>
              }

              <div>
                <p class="section-title">{{ hasHandover() ? 'Passation des responsabilités' : 'Tâches de départ' }} · {{ editTasksDone() }} / {{ editTasks().length }}</p>
                <ul class="tasks">
                  @for (task of editTasks(); track $index; let index = $index) {
                    <li [class.is-done]="task.done">
                      <input type="checkbox" [checked]="task.done" [disabled]="!editable()" (change)="toggleTask(index)" [attr.aria-label]="task.label" />
                      <span>{{ task.label }}</span>
                      @if (task.done && task.doneAt) { <small>{{ day(task.doneAt) }}</small> }
                      @if (editable()) {
                        <button class="action-icon is-danger" type="button" (click)="removeTask(index)" [attr.aria-label]="'Retirer la tâche ' + task.label" title="Retirer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
                      }
                    </li>
                  } @empty {
                    <li><span>Aucune tâche de passation.</span></li>
                  }
                </ul>
                @if (editable()) {
                  <div class="task-add">
                    <input name="newTask" placeholder="Ajouter une tâche (ex. transmettre le dossier client X)" maxlength="200"
                      [ngModel]="newTask()" (ngModelChange)="newTask.set($event)" (keydown.enter)="$event.preventDefault(); addTask()" />
                    <button class="button button-secondary" type="button" [disabled]="newTask().trim().length < 2" (click)="addTask()">Ajouter</button>
                  </div>
                }
              </div>
            </div>
          </div>

          <footer class="request-footer">
            @if (item.canManage && (item.status === 'NOTICE' || item.status === 'PENDING')) {
              <button class="button button-secondary" type="button" [disabled]="saving()" (click)="stop(item)">Annuler la procédure</button>
            }
            <span class="spacer"></span>
            <button class="button button-secondary" type="button" (click)="closeFollow()">Fermer</button>
            @if (editable()) {
              <button class="button button-secondary" type="submit" [disabled]="saving()">{{ saving() ? 'Enregistrement…' : 'Enregistrer' }}</button>
              <button class="button button-primary" type="button" [disabled]="saving()" (click)="closeProcedure(item)">Clôturer la procédure</button>
            }
          </footer>
        </form>
      }
    </dialog>
  `,
})
export class ResignationsComponent implements OnInit {
  private readonly api = inject(ResignationsApiService);
  private readonly auth = inject(AuthService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly submitDialogRef = viewChild<ElementRef<HTMLDialogElement>>('submitDialog');
  private readonly startDialogRef = viewChild<ElementRef<HTMLDialogElement>>('startDialog');
  private readonly followDialogRef = viewChild<ElementRef<HTMLDialogElement>>('followDialog');

  readonly isReader = () => this.auth.hasPermission('resignation.read');
  readonly canStart = () => this.auth.hasPermission('resignation.manage');

  readonly filters: { value: ResignationStatus | 'ALL'; label: string }[] = [
    { value: 'PENDING', label: 'En validation' },
    { value: 'NOTICE', label: 'En préavis' },
    { value: 'CLOSED', label: 'Clôturées' },
    { value: 'REJECTED', label: 'Refusées' },
    { value: 'CANCELLED', label: 'Annulées' },
    { value: 'ALL', label: 'Toutes' },
  ];

  readonly mine = signal<Resignation[]>([]);
  readonly all = signal<Resignation[]>([]);
  readonly toApprove = signal<Resignation[]>([]);
  readonly hasEmployee = signal(true);
  readonly statusFilter = signal<ResignationStatus | 'ALL'>('NOTICE');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly dialogError = signal('');
  readonly hasOpenOwn = computed(() => this.mine().some((item) => item.status === 'PENDING' || item.status === 'NOTICE'));
  readonly filteredAll = computed(() => {
    const filter = this.statusFilter();
    return this.all().filter((item) => filter === 'ALL' || item.status === filter);
  });
  readonly toApprovePager = pager(() => this.toApprove());
  readonly allPager = pager(() => this.filteredAll());

  // Dépôt par l'employé
  readonly preview = signal<ResignationPreview | null>(null);
  readonly reason = signal('');
  readonly desiredLastDay = signal('');

  // Lancement par les RH
  readonly candidates = signal<ResignationCandidate[]>([]);
  readonly startEmployeeId = signal('');
  readonly startDate = signal(todayIso());
  readonly startDesired = signal('');
  readonly startReason = signal('');
  readonly selectedCandidate = computed(() => this.candidates().find((item) => item.id === this.startEmployeeId()) ?? null);
  /** Déroulé expliqué à l'employé (démission déposée aujourd'hui). */
  readonly employeeProcedure = computed(() => {
    const info = this.preview();
    return info ? explainProcedure(info.contractType, info, todayIso(), this.desiredLastDay() || undefined, 'employee') : null;
  });
  /** Déroulé expliqué aux RH pour l'employé choisi. */
  readonly hrProcedure = computed(() => {
    const candidate = this.selectedCandidate();
    return candidate && this.startDate()
      ? explainProcedure(candidate.contractType, candidate, this.startDate(), this.startDesired() || undefined, 'hr')
      : null;
  });
  readonly startPlan = computed(() => {
    const candidate = this.selectedCandidate();
    return candidate && this.startDate() ? planned(this.startDate(), candidate, this.startDesired() || undefined) : null;
  });

  // Suivi
  readonly following = signal<Resignation | null>(null);
  readonly editLast = signal('');
  readonly editHandoverStart = signal('');
  readonly editHandoverEnd = signal('');
  readonly editSuccessor = signal('');
  readonly editTasks = signal<HandoverTask[]>([]);
  readonly newTask = signal('');
  /** Le contrat prévoit une passation : sinon, ses dates et le remplaçant sont masqués. */
  readonly hasHandover = computed(() => {
    const item = this.following();
    return !!item && (item.handoverDays > 0 || !!item.handoverStartDate);
  });
  readonly editable = computed(() => {
    const item = this.following();
    return !!item?.canManage && item.status === 'NOTICE';
  });
  readonly editTasksDone = computed(() => this.editTasks().filter((task) => task.done).length);
  readonly successorOptions = computed(() => {
    const item = this.following();
    return this.candidates().filter((candidate) => candidate.id !== item?.employee.id);
  });

  private openedFromLink = false;

  constructor() {
    revealFocus((id) => {
      const matches = (item: Resignation) => item.id === id;
      if (this.toApprovePager.reveal(matches)) return;
      if (this.all().some(matches)) {
        if (!this.filteredAll().some(matches)) untracked(() => this.statusFilter.set('ALL'));
        this.allPager.reveal(matches);
      }
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({
      mine: this.api.mine().pipe(
        map((items) => ({ ok: true, items })),
        catchError(() => of({ ok: false, items: [] as Resignation[] })),
      ),
      all: this.isReader() ? this.api.all() : of([] as Resignation[]),
      toApprove: this.isReader() ? of([] as Resignation[]) : this.api.toApprove(),
    }).subscribe({
      next: ({ mine, all, toApprove }) => {
        this.mine.set(mine.items);
        this.hasEmployee.set(mine.ok);
        this.all.set(all);
        this.toApprove.set(toApprove);
        this.loading.set(false);
        const open = this.following();
        if (open) this.following.set(all.find((item) => item.id === open.id) ?? open);
        if (mine.ok && this.route.snapshot.queryParamMap.has('nouvelle') && !this.openedFromLink && !this.hasOpenOwn()) {
          this.openedFromLink = true;
          setTimeout(() => this.openSubmit());
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les procédures de démission.'));
      },
    });
  }

  statusLabel(status: ResignationStatus): string {
    return STATUS_LABELS[status];
  }

  countFor(filter: ResignationStatus | 'ALL'): number {
    return filter === 'ALL' ? this.all().length : this.all().filter((item) => item.status === filter).length;
  }

  employeeName(item: Resignation): string {
    return `${item.employee.firstName} ${item.employee.lastName}`;
  }

  ruleText(rule: { noticeDays: number; handoverDays: number }): string {
    return ruleSummary(rule);
  }

  summary(item: Resignation): string {
    return ruleSummary(item);
  }

  doneCount(item: Resignation): number {
    return item.handoverTasks.filter((task) => task.done).length;
  }

  progress(item: Resignation): number {
    return item.handoverTasks.length ? Math.round((this.doneCount(item) / item.handoverTasks.length) * 100) : 0;
  }

  /** « 12/01/2027 » (dates enregistrées à minuit UTC). */
  day(value: string | null | undefined): string {
    if (!value) return '—';
    const date = new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value);
    return date.toLocaleDateString('fr-FR', { timeZone: 'UTC' });
  }

  /** Étapes de la procédure : dépôt, validation, préavis, passation, clôture. */
  timeline(item: Resignation): TimelineStep[] {
    const today = todayIso();
    const stoppedEarly = item.status === 'REJECTED' || (item.status === 'CANCELLED' && !item.reviewedAt);
    const validation: TimelineStep =
      item.initiatedBy === 'HR'
        ? { title: 'Validation', detail: 'Sans circuit : procédure lancée par les RH.', state: 'done' }
        : item.status === 'PENDING'
          ? { title: 'Validation', detail: `En cours${item.currentStepLabel ? ` : ${item.currentStepLabel}` : ''}.`, state: 'current' }
          : item.status === 'REJECTED'
            ? { title: 'Validation', detail: `Refusée le ${this.day(item.reviewedAt)}${item.reviewerNote ? ` (« ${item.reviewerNote} »)` : ''}.`, state: 'stopped' }
            : item.reviewedAt
              ? { title: 'Validation', detail: `Acceptée le ${this.day(item.reviewedAt)}.`, state: 'done' }
              : { title: 'Validation', detail: 'Démission retirée avant la décision.', state: 'stopped' };
    const last = item.lastWorkingDay.slice(0, 10);
    const inNotice = item.status === 'NOTICE';
    const notice: TimelineStep = {
      title: 'Préavis',
      detail: `Du ${this.day(item.noticeStartDate)} au ${this.day(item.lastWorkingDay)} (${item.noticeDays} j prévus).`,
      state: stoppedEarly ? 'upcoming' : item.status === 'CLOSED' || (inNotice && last <= today) ? 'done' : inNotice ? 'current' : item.status === 'CANCELLED' ? 'stopped' : 'upcoming',
    };
    const tasks = item.handoverTasks.length ? ` · ${this.doneCount(item)} / ${item.handoverTasks.length} tâches` : '';
    const handoverStart = item.handoverStartDate?.slice(0, 10);
    const handover: TimelineStep =
      item.handoverStartDate && item.handoverEndDate
        ? {
            title: 'Passation des responsabilités',
            detail: `Du ${this.day(item.handoverStartDate)} au ${this.day(item.handoverEndDate)}${tasks}${item.successor ? ` · remplaçant : ${item.successor.firstName} ${item.successor.lastName}` : ''}.`,
            state:
              item.status === 'CLOSED' || (inNotice && this.doneCount(item) === item.handoverTasks.length && item.handoverTasks.length > 0)
                ? 'done'
                : inNotice && handoverStart && handoverStart <= today
                  ? 'current'
                  : 'upcoming',
          }
        : { title: 'Passation des responsabilités', detail: `Aucune passation prévue pour ce contrat${tasks}.`, state: item.status === 'CLOSED' ? 'done' : 'upcoming' };
    const closing: TimelineStep =
      item.status === 'CLOSED'
        ? {
            title: 'Clôture',
            detail: item.returnDate
              ? `Clôturée le ${this.day(item.closedAt)} · retour dans l’entreprise le ${this.day(item.returnDate)}${item.returnNote ? ` (« ${item.returnNote} »)` : ''}.`
              : `Clôturée le ${this.day(item.closedAt)} : fiche et compte désactivés.`,
            state: 'done',
          }
        : item.status === 'CANCELLED'
          ? { title: 'Clôture', detail: `Procédure annulée le ${this.day(item.closedAt)}${item.closingNote ? ` (« ${item.closingNote} »)` : ''}.`, state: 'stopped' }
          : { title: 'Clôture', detail: item.readyToClose ? 'Dernier jour atteint : la procédure peut être clôturée.' : `Prévue après le ${this.day(item.lastWorkingDay)}.`, state: item.readyToClose ? 'current' : 'upcoming' };
    return [
      {
        title: item.initiatedBy === 'HR' ? 'Démission enregistrée par les RH' : 'Démission déposée',
        detail: `Le ${this.day(item.noticeStartDate)}.`,
        state: 'done',
      },
      validation,
      notice,
      // Contrat sans passation : l'étape n'apparaît pas.
      ...(item.handoverDays > 0 || item.handoverStartDate ? [handover] : []),
      closing,
    ];
  }

  closeDialog(dialog: HTMLDialogElement): void {
    dialog.close();
  }

  // ─── Dépôt ───

  openSubmit(): void {
    this.reason.set('');
    this.desiredLastDay.set('');
    this.dialogError.set('');
    this.preview.set(null);
    this.submitDialogRef()?.nativeElement.showModal();
    this.api.preview().subscribe({
      next: (preview) => this.preview.set(preview),
      error: (error: unknown) => this.dialogError.set(apiErrorMessage(error, 'Impossible de lire votre contrat.')),
    });
  }

  submit(): void {
    if (this.saving() || this.reason().trim().length < 3) return;
    this.saving.set(true);
    this.api.create({ reason: this.reason().trim(), desiredLastDay: this.desiredLastDay() || undefined }).subscribe({
      next: () => {
        this.saving.set(false);
        this.submitDialogRef()?.nativeElement.close();
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(apiErrorMessage(error, 'La démission n’a pas pu être déposée.'));
      },
    });
  }

  async withdraw(item: Resignation): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Retirer votre démission ?',
      message: 'La procédure est annulée ; vous restez en poste.',
      confirmLabel: 'Retirer ma démission',
      cancelLabel: 'Garder ma démission',
    });
    if (!confirmed) return;
    this.run(this.api.cancel(item.id), 'La démission n’a pas pu être retirée.');
  }

  // ─── Lancement RH ───

  openStart(): void {
    this.startEmployeeId.set('');
    this.startDate.set(todayIso());
    this.startDesired.set('');
    this.startReason.set('');
    this.dialogError.set('');
    this.loadCandidates();
    this.startDialogRef()?.nativeElement.showModal();
  }

  start(): void {
    if (this.saving() || !this.startEmployeeId()) return;
    this.saving.set(true);
    this.api
      .start({
        employeeId: this.startEmployeeId(),
        reason: this.startReason().trim(),
        noticeStartDate: this.startDate(),
        desiredLastDay: this.startDesired() || undefined,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.startDialogRef()?.nativeElement.close();
          this.statusFilter.set('NOTICE');
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(apiErrorMessage(error, 'La procédure n’a pas pu être lancée.'));
        },
      });
  }

  // ─── Validation ───

  async decide(item: Resignation, decision: 'APPROVE' | 'REJECT'): Promise<void> {
    const details = [
      { label: 'Employé', value: this.employeeName(item) },
      { label: 'Contrat', value: `${item.contractTypeLabel || 'non précisé'} — ${ruleSummary(item)}` },
    ];
    let note: string | undefined;
    if (decision === 'REJECT') {
      const answer = await this.confirmDialog.ask({
        title: 'Refuser cette démission ?',
        details,
        inputLabel: 'Motif du refus',
        confirmLabel: 'Refuser',
      });
      if (answer === null) return;
      note = answer.trim() || undefined;
    } else {
      const confirmed = await this.confirmDialog.confirm({
        title: item.isFinalStep ? 'Accepter cette démission ?' : 'Valider cette étape ?',
        message: item.isFinalStep
          ? 'Le préavis est ouvert depuis le jour du dépôt et la passation est planifiée.'
          : 'La démission passe à l’étape suivante du circuit.',
        details,
        confirmLabel: item.isFinalStep ? 'Accepter' : 'Valider',
        tone: 'primary',
      });
      if (!confirmed) return;
    }
    this.run(this.api.decide(item.id, decision, note), 'La décision n’a pas pu être enregistrée.');
  }

  // ─── Suivi ───

  openFollow(item: Resignation): void {
    this.following.set(item);
    this.editLast.set(item.lastWorkingDay.slice(0, 10));
    this.editHandoverStart.set(item.handoverStartDate?.slice(0, 10) ?? '');
    this.editHandoverEnd.set(item.handoverEndDate?.slice(0, 10) ?? '');
    this.editSuccessor.set(item.successorEmployeeId ?? '');
    this.editTasks.set(item.handoverTasks.map((task) => ({ ...task })));
    this.newTask.set('');
    this.dialogError.set('');
    if (item.canManage && item.status === 'NOTICE' && this.candidates().length === 0) this.loadCandidates();
    this.followDialogRef()?.nativeElement.showModal();
  }

  closeFollow(): void {
    this.followDialogRef()?.nativeElement.close();
    this.following.set(null);
  }

  toggleTask(index: number): void {
    this.editTasks.update((tasks) => tasks.map((task, position) => (position === index ? { ...task, done: !task.done } : task)));
  }

  removeTask(index: number): void {
    this.editTasks.update((tasks) => tasks.filter((_, position) => position !== index));
  }

  addTask(): void {
    const label = this.newTask().trim();
    if (label.length < 2) return;
    this.editTasks.update((tasks) => [...tasks, { label, done: false }]);
    this.newTask.set('');
  }

  save(): void {
    const item = this.following();
    if (!item || this.saving()) return;
    this.saving.set(true);
    this.dialogError.set('');
    this.api
      .update(item.id, {
        lastWorkingDay: this.editLast(),
        handoverStartDate: this.editHandoverStart() || null,
        handoverEndDate: this.editHandoverEnd() || null,
        successorEmployeeId: this.editSuccessor() || null,
        handoverTasks: this.editTasks().map(({ id, label, done }) => ({ id, label, done })),
      })
      .subscribe({
        next: (saved) => {
          this.saving.set(false);
          this.following.set(saved);
          this.editTasks.set(saved.handoverTasks.map((task) => ({ ...task })));
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(apiErrorMessage(error, 'Le suivi n’a pas pu être enregistré.'));
        },
      });
  }

  async closeProcedure(item: Resignation): Promise<void> {
    const warnings: string[] = [];
    if (!item.readyToClose) warnings.push(`le dernier jour (${this.day(item.lastWorkingDay)}) n’est pas encore atteint`);
    const remaining = this.editTasks().length - this.editTasksDone();
    if (remaining > 0) warnings.push(`${remaining} tâche(s) de passation restent à faire`);
    const answer = await this.confirmDialog.ask({
      title: 'Clôturer définitivement la procédure ?',
      message: `La fiche de ${this.employeeName(item)} passe inactive et son compte est désactivé.${warnings.length ? ` Attention : ${warnings.join(' et ')}.` : ''}`,
      inputLabel: 'Note de clôture',
      placeholder: 'ex. Solde de tout compte remis, matériel restitué…',
      confirmLabel: 'Clôturer',
      tone: warnings.length ? 'warning' : 'primary',
    });
    if (answer === null) return;
    this.run(this.api.close(item.id, answer.trim() || undefined), 'La procédure n’a pas pu être clôturée.', true);
  }

  async stop(item: Resignation): Promise<void> {
    const answer = await this.confirmDialog.ask({
      title: 'Annuler cette procédure ?',
      message: `${this.employeeName(item)} reste en poste ; la procédure de démission est arrêtée.`,
      inputLabel: 'Motif',
      placeholder: 'ex. Rétractation acceptée…',
      confirmLabel: 'Annuler la procédure',
      cancelLabel: 'Revenir',
      tone: 'danger',
    });
    if (answer === null) return;
    this.run(this.api.cancel(item.id, answer.trim() || undefined), 'La procédure n’a pas pu être annulée.', true);
  }

  private loadCandidates(): void {
    if (!this.canStart()) return;
    this.api.candidates().subscribe({
      next: (candidates) => this.candidates.set(candidates),
      error: (error: unknown) => this.dialogError.set(apiErrorMessage(error, 'Impossible de charger les employés.')),
    });
  }

  private run(request: ReturnType<ResignationsApiService['cancel']>, failure: string, closeFollow = false): void {
    this.saving.set(true);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        if (closeFollow) this.closeFollow();
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        const message = apiErrorMessage(error, failure);
        if (this.following()) this.dialogError.set(message);
        else this.error.set(message);
      },
    });
  }
}
