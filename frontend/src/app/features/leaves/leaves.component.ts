import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal, untracked, viewChild } from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute } from '@angular/router';
import { Subject, catchError, debounceTime, forkJoin, map, Observable, of, switchMap } from 'rxjs';
import { apiErrorMessage } from '../../core/http-error';
import { AuthService } from '../../core/auth/auth.service';
import {
  LeaveBalance,
  LeaveEmployee,
  LeavesApiService,
  LeaveRequest,
  LeaveType,
} from '../../core/leaves/leaves-api.service';
import { formatDays } from './leave-type-settings/leave-accrual-format';
import { LeaveExpiryDialogComponent } from './expiry/leave-expiry-dialog.component';
import { LeavePlanningDialogComponent } from './calendar/leave-planning-dialog.component';
import { LeaveReviewDialogComponent } from './calendar/leave-review-dialog.component';
import { LeaveCancelDialogComponent } from './cancel-dialog/leave-cancel-dialog.component';

import { PaginatorComponent, pager } from '../../shared/pagination';
import { FOCUS_PARAM, FocusTargetDirective, revealFocus } from '../../shared/focus-target';

/** Demande existante renvoyée par le serveur quand la période chevauche (409). */
interface ConflictingRequest {
  id: string;
  startDate: string;
  endDate: string;
  status: LeaveRequest['status'];
  leaveTypeName: string;
}

@Component({
  selector: 'app-leaves',
  imports: [PaginatorComponent, FocusTargetDirective, ReactiveFormsModule, LeavePlanningDialogComponent, LeaveReviewDialogComponent, LeaveCancelDialogComponent, LeaveExpiryDialogComponent],
  template: `
    <section class="leaves-page">
      <header class="page-heading">
        <div class="heading-copy">
          <p class="eyebrow"><span></span> Espace RH <span class="eyebrow-divider">/</span> Temps &amp; absences</p>
          <h1>Gestion des congés</h1>
          <p class="page-description">Suivez les soldes, traitez les demandes et planifiez les absences de l’équipe.</p>
        </div>
        <div class="heading-actions">
          <button class="button button-outline" type="button" (click)="load()" [disabled]="loading()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.8-3L4 10m0-5v5h5m-5 3a8 8 0 0 0 14.8 3L20 14m0 5v-5h-5" /></svg>
            Actualiser
          </button>
          <button class="button button-outline" type="button" (click)="planning.open()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/></svg>
            Calendrier
          </button>
          @if (isManager()) {
            <button class="button button-outline" type="button" (click)="expiry.open()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v5l3 2"/><path d="M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9Z"/></svg>
              Soldes à échéance
            </button>
          }
          @if (canConfigure()) {
            <button class="button button-outline" type="button" (click)="openAdminDialog()" [disabled]="loading()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8.2 8.2 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8.2 8.2 0 0 1-1.5-.9l-1.7.6-1.4-2.4 1.4-1.1a7.6 7.6 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8.2 8.2 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8.2 8.2 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a7.6 7.6 0 0 1 0 1.8Z"/></svg>
              Administration
            </button>
          }
          <!-- Sans fiche employé (ex. super administrateur) : pas de solde, donc pas de demande. -->
          @if (auth.user()?.hasEmployee) {
            <button class="button button-primary" type="button" (click)="openRequestDialog()" [disabled]="loading() || activeTypes().length === 0" aria-controls="leave-request-dialog">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              Nouvelle demande
            </button>
          }
        </div>
      </header>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }

    @if (loading() && types().length === 0 && balances().length === 0 && requests().length === 0 && !isAdminDialogOpen()) {
      <p class="empty-state">Chargement des congés…</p>
    } @else {
      <section class="summary-grid" aria-label="Résumé des congés">
        <article class="summary-card">
          <span class="summary-icon icon-blue" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/></svg></span>
          <div class="summary-content"><span class="summary-label">{{ isManager() ? 'Demandes au total' : 'Mes demandes' }}</span><strong>{{ requests().length }}</strong><small>Toutes périodes</small></div>
        </article>
        <article class="summary-card">
          <span class="summary-icon icon-amber" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
          <div class="summary-content"><span class="summary-label">En attente</span><strong>{{ pendingCount() }}</strong><small>{{ isManager() ? 'À traiter par les RH' : 'En cours de validation' }}</small></div>
        </article>
        <article class="summary-card">
          <span class="summary-icon icon-green" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7"/><circle cx="12" cy="12" r="9"/></svg></span>
          <div class="summary-content"><span class="summary-label">{{ isManager() ? 'Collaborateurs' : 'Jours disponibles' }}</span><strong>{{ isManager() ? employees().length : formatDays(remainingDays()) }}</strong><small>{{ isManager() ? 'Dans votre espace RH' : 'Sur les soldes de ' + selectedYear() }}</small></div>
        </article>
      </section>

      <dialog #requestDialog class="leave-dialog" id="leave-request-dialog" aria-labelledby="leave-dialog-title" (click)="onRequestDialogBackdropClick($event)">
      <section class="panel dialog-card">
        <header class="dialog-heading">
          <div><span class="dialog-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/><path d="M12 12v5m-2.5-2.5h5"/></svg></span><div><h2 id="leave-dialog-title">Nouvelle demande de congé</h2><p>Seuls les jours travaillés de votre entreprise sont comptés (hors jours de repos et jours fériés).</p></div></div>
          <button class="icon-button" type="button" (click)="closeRequestDialog()" aria-label="Fermer la fenêtre"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        </header>
        @if (error()) { <p class="notice error" role="alert">{{ error() }}</p> }
        @if (conflict(); as existing) {
          <p class="conflict-link" role="status">
            <span>Demande existante : <strong>{{ existing.leaveTypeName }}</strong> du {{ formatDate(existing.startDate) }} au {{ formatDate(existing.endDate) }} ({{ statusLabel(existing.status) }}).</span>
            <button class="link-button" type="button" (click)="goToRequest(existing.id)">Voir cette demande →</button>
          </p>
        }
        @if (!hasEmployee()) {
          <p class="notice error" role="alert">Ce compte n’est lié à aucune fiche employé active (par exemple un compte administrateur) : il ne peut pas demander de congé. Connectez-vous avec le compte de l’employé concerné.</p>
        }
        <form class="request-form" [formGroup]="requestForm" (ngSubmit)="submitRequest()">
          <label for="request-type">Type de congé</label>
          <select id="request-type" formControlName="leaveTypeId">
            <option value="">Choisir un type</option>
            @for (type of activeTypes(); track type.id) { <option [value]="type.id">{{ type.name }}</option> }
          </select>
          <label for="request-start">Date de début</label><input id="request-start" type="date" formControlName="startDate" />
          <label for="request-end">Date de fin</label><input id="request-end" type="date" formControlName="endDate" />
          <label for="request-reason">Motif</label><textarea id="request-reason" formControlName="reason" rows="3" placeholder="Ajoutez un motif ou une précision utile"></textarea>
          <p class="day-preview">Durée estimée <strong>{{ previewDays() ?? '…' }} jour(s) ouvré(s)</strong>
            @if (availableDays() !== null) { <span class="available">· Solde disponible <strong>{{ formatDays(availableDays()!) }}</strong></span> }
          </p>
          @if (overBalanceDays() > 0) {
            <p class="over-balance" role="status">
              ⚠ Cette demande dépasse votre solde de <strong>{{ formatDays(overBalanceDays()) }}</strong>.
              Elle sera envoyée pour validation ; si elle est approuvée, votre solde deviendra négatif.
            </p>
          }
          <div class="dialog-actions">
            <button class="button button-primary" type="submit" [disabled]="requestForm.invalid || saving() || !hasEmployee()">{{ saving() ? 'Envoi…' : 'Envoyer la demande' }}</button>
            <button class="button button-quiet" type="button" (click)="closeRequestDialog()">Annuler</button>
          </div>
        </form>
      </section>
      </dialog>

      <section class="panel">
        @if (!isManager() && toApprove().length > 0) {
          <div class="approval-box">
            <div class="section-heading">
              <div>
                <h2>Demandes à valider</h2>
                <p class="helper-text">Demandes de votre équipe ou de votre département qui attendent votre décision.</p>
              </div>
              <span class="count-badge">{{ toApprove().length }}</span>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Code</th><th>Employé</th><th>Type</th><th>Période</th><th>Durée</th><th>Motif</th><th>Votre étape</th><th>Action</th></tr>
                </thead>
                <tbody>
                  @for (request of toApprovePager.items(); track request.id) {
                    <tr [appFocusTarget]="request.id">
                      <td><span class="employee-code">{{ request.employee.employeeNumber || '—' }}</span></td>
                      <td>{{ employeeName(request.employee) }}</td>
                      <td>{{ request.leaveType.name }}</td>
                      <td>{{ formatDate(request.startDate) }} — {{ formatDate(request.endDate) }}</td>
                      <td>{{ request.requestedDays }} j
                        @if (request.overBalanceDays) { <small class="over-tag">⚠ +{{ formatDays(request.overBalanceDays) }} au-delà du solde</small> }
                      </td>
                      <td>{{ request.reason }}</td>
                      <td>{{ request.currentStepLabel }}</td>
                      <td class="actions">
                        <span class="action-icons">
                          <button class="action-icon is-success" type="button" (click)="decide(request)" [disabled]="saving()" [attr.aria-label]="'Approuver la demande de ' + employeeName(request.employee)" title="Approuver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                          <button class="action-icon is-danger" type="button" (click)="decide(request)" [disabled]="saving()" [attr.aria-label]="'Refuser la demande de ' + employeeName(request.employee)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
                        </span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginator [pager]="toApprovePager" label="demandes" />
          </div>
        }
        <div class="section-heading">
          <div>
            <h2>{{ isManager() ? 'Demandes à traiter et historique' : 'Mes demandes' }}</h2>
            <p class="helper-text">Les demandes approuvées sont déduites du solde disponible.</p>
          </div>
          <span class="count-badge">{{ requests().length }} demande{{ requests().length === 1 ? '' : 's' }}</span>
        </div>
        <div class="request-toolbar" role="group" aria-label="Filtrer les demandes par statut">
          <button type="button" class="filter-tab" [class.is-selected]="requestFilter() === 'ALL'" [attr.aria-pressed]="requestFilter() === 'ALL'" (click)="setRequestFilter('ALL')">Toutes <span>{{ requests().length }}</span></button>
          <button type="button" class="filter-tab" [class.is-selected]="requestFilter() === 'PENDING'" [attr.aria-pressed]="requestFilter() === 'PENDING'" (click)="setRequestFilter('PENDING')">En attente <span>{{ pendingCount() }}</span></button>
          <button type="button" class="filter-tab" [class.is-selected]="requestFilter() === 'APPROVED'" [attr.aria-pressed]="requestFilter() === 'APPROVED'" (click)="setRequestFilter('APPROVED')">Approuvées <span>{{ approvedCount() }}</span></button>
          <button type="button" class="filter-tab" [class.is-selected]="requestFilter() === 'REJECTED'" [attr.aria-pressed]="requestFilter() === 'REJECTED'" (click)="setRequestFilter('REJECTED')">Refusées <span>{{ rejectedCount() }}</span></button>
          <button type="button" class="filter-tab" [class.is-selected]="requestFilter() === 'CANCELLED'" [attr.aria-pressed]="requestFilter() === 'CANCELLED'" (click)="setRequestFilter('CANCELLED')">Annulées <span>{{ cancelledCount() }}</span></button>
        </div>
        @if (requests().length === 0) {
          <p class="empty-state">Aucune demande de congé.</p>
        } @else if (filteredRequests().length === 0) {
          <p class="empty-state">Aucune demande dans cette catégorie.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  @if (isManager()) { <th>Code</th><th>Employé</th> }
                  <th>Type</th>
                  <th>Période</th>
                  <th>Durée</th>
                  <th>Motif</th>
                  <th>Statut</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                @for (request of requestsPager.items(); track request.id) {
                  <tr [id]="'leave-request-' + request.id" [class.is-highlighted]="highlightedRequestId() === request.id" [appFocusTarget]="request.id">
                    @if (isManager()) {
                      <td><span class="employee-code">{{ request.employee.employeeNumber || '—' }}</span></td>
                      <td>{{ employeeName(request.employee) }}</td>
                    }
                    <td>{{ request.leaveType.name }}</td>
                    <td>{{ formatDate(request.startDate) }} — {{ formatDate(request.endDate) }}</td>
                    <td>{{ request.requestedDays }} j
                      @if (request.overBalanceDays && request.status === 'PENDING') { <small class="over-tag">⚠ +{{ formatDays(request.overBalanceDays) }} au-delà du solde</small> }
                    </td>
                    <td>{{ request.reason }}</td>
                    <td>
                      <span [class]="statusClass(request.status)">
                        {{ statusLabel(request.status) }}
                      </span>
                      @if (request.status === 'PENDING' && request.currentStepLabel) {
                        <small class="review-note">Étape : {{ request.currentStepLabel }}</small>
                      }
                      @if (request.reviewerNote) {
                        <small class="review-note">{{ request.reviewerNote }}</small>
                      }
                    </td>
                    <td class="actions">
                      @if (isManager() && request.status === 'PENDING' && request.canDecide) {
                        <span class="action-icons">
                          <button class="action-icon is-success" type="button" (click)="decide(request)" [disabled]="saving()" [attr.aria-label]="'Approuver la demande de ' + employeeName(request.employee)" title="Approuver"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                          <button class="action-icon is-danger" type="button" (click)="decide(request)" [disabled]="saving()" [attr.aria-label]="'Refuser la demande de ' + employeeName(request.employee)" title="Refuser"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg></button>
                        </span>
                      } @else if (
                        request.employee.userId === auth.user()?.id &&
                        (request.status === 'PENDING' || request.status === 'APPROVED')
                      ) {
                        <button class="action-icon is-danger" type="button" (click)="cancelRequest(request)" [disabled]="saving()" aria-label="Annuler la demande de congé" title="Annuler la demande"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></svg></button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="requestsPager" label="demandes" />
        }
      </section>


      <section class="panel balance-panel">
        <header class="section-heading">
          <div><h2>Soldes disponibles</h2><p class="helper-text">Droits de congé pour l’année {{ selectedYear() }}.</p></div>
          <span class="count-badge">{{ balances().length }} solde{{ balances().length === 1 ? '' : 's' }}</span>
        </header>
        @if (balances().length === 0) {
          <div class="empty-state balance-empty">
            <span class="empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8v8m-4-4h8"/><circle cx="12" cy="12" r="9"/></svg></span>
            <h3>Aucun solde configuré pour {{ selectedYear() }}</h3>
            <p>{{ canConfigure() ? 'Saisissez les droits de vos collaborateurs ; le calcul automatique des types se règle dans Configuration (administrateur).' : 'Contactez votre responsable RH pour configurer vos droits de congé.' }}</p>
            @if (canConfigure()) {
              <button class="button button-primary" type="button" (click)="openAdminDialog('balances')">Configurer les soldes</button>
            }
          </div>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  @if (seesAllBalances()) { <th>Code</th><th>Employé</th> }
                  <th>Type</th>
                  <th>Droit acquis</th>
                  <th>Utilisé</th>
                  <th>Disponible</th>
                </tr>
              </thead>
              <tbody>
                @for (balance of balancesPager.items(); track balance.id) {
                  <!-- Rappel d'échéance (employé) : ses soldes du type de congé concerné. -->
                  <tr [appFocusTarget]="seesAllBalances() ? balance.id : [balance.id, balance.leaveTypeId]">
                    @if (seesAllBalances()) {
                      <td><span class="employee-code">{{ balance.employee?.employeeNumber || '—' }}</span></td>
                      <td>{{ employeeName(balance.employee) }}</td>
                    }
                    <td>{{ balance.leaveType.name }}@if (ruleLabel(balance.leaveType); as rule) { <small class="balance-detail">{{ rule }}</small> }@if (deadlineOf(balance); as deadline) { <small class="balance-deadline">{{ deadline }}</small> }</td>
                    <td>{{ formatDays(balance.entitledDays) }}@if (balanceDetail(balance); as detail) { <small class="balance-detail">{{ detail }}</small> }</td>
                    <td>{{ formatDays(balance.usedDays) }}</td>
                    <td><strong>{{ formatDays(balance.entitledDays - balance.usedDays) }}</strong></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="balancesPager" label="soldes" />
        }
      </section>
      @if (canConfigure()) {
        <dialog #adminDialog class="leave-admin-dialog" aria-labelledby="admin-dialog-title" (click)="onAdminDialogBackdropClick($event)">
          <section class="panel admin-dialog-card">
            <header class="dialog-heading">
              <div><span class="dialog-icon admin-dialog-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8.2 8.2 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8.2 8.2 0 0 1-1.5-.9l-1.7.6-1.4-2.4 1.4-1.1a7.6 7.6 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8.2 8.2 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8.2 8.2 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a7.6 7.6 0 0 1 0 1.8Z"/></svg></span><div><h2 id="admin-dialog-title">Administration des congés</h2><p>Créez les types de congés, configurez le calcul automatique de leur solde et corrigez les soldes.</p></div></div>
              <button class="icon-button" type="button" (click)="closeAdminDialog()" aria-label="Fermer la fenêtre"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
            </header>
            @if (error()) { <p class="notice error" role="alert">{{ error() }}</p> }
            <nav class="admin-tabs" role="tablist" aria-label="Paramètres des congés">
              <button type="button" role="tab" [attr.aria-selected]="adminTab() === 'balances'" [class.is-active]="adminTab() === 'balances'" (click)="setAdminTab('balances')">Soldes</button>
            </nav>
            @if (adminTab() === 'balances') {
            <section class="panel">
              <header class="admin-panel-heading"><span class="admin-panel-icon icon-blue" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/></svg></span><div><h2>Corriger un solde</h2><p>Saisissez le droit total d’un employé. Pour un type à calcul automatique, l’écart avec le calcul est conservé comme ajustement.</p></div></header>
              <form class="admin-form" [formGroup]="balanceForm" (ngSubmit)="saveBalance()">
                <label for="balance-employee">Employé</label>
                <select id="balance-employee" formControlName="employeeId">
                  <option value="">Choisir un employé</option>
                  @for (employee of employees(); track employee.id) { <option [value]="employee.id">{{ employee.employeeNumber }} — {{ employee.firstName }} {{ employee.lastName }}</option> }
                </select>
                <label for="balance-type">Type de congé</label>
                <select id="balance-type" formControlName="leaveTypeId">
                  <option value="">Choisir un type avec solde</option>
                  @for (type of balanceTypes(); track type.id) { <option [value]="type.id">{{ type.name }}</option> }
                </select>
                <label for="balance-year">Année</label><input id="balance-year" type="number" formControlName="year" min="2000" max="2100" />
                <label for="balance-entitlement">Droit total (jours)</label><input id="balance-entitlement" type="number" formControlName="entitledDays" min="0" max="732" step="0.5" />
                <button class="button button-primary" type="submit" [disabled]="balanceForm.invalid || saving()">Enregistrer le solde</button>
              </form>
            </section>
            }
            <p class="config-hint">Les types de congés, leur calcul automatique et les jours fériés se règlent dans <strong>Configuration › Congés</strong> (compte administrateur).</p>
          </section>
        </dialog>
      }
    }

    <app-leave-planning-dialog #planning [canManage]="canManageEvents()" [seesAll]="isManager()" />
    <app-leave-review-dialog [request]="reviewing()" (decided)="load()" (closed)="reviewing.set(null)" />
    <app-leave-cancel-dialog [request]="cancelling()" (cancelled)="load()" (closed)="cancelling.set(null)" />
    <app-leave-expiry-dialog #expiry [canSend]="canProcess()" />
    </section>
  `,
  styles: `
    .conflict-link {
      align-items: center;
      background: var(--accent-soft, #eef0ff);
      border: 1px solid var(--accent-line, #c7cdfa);
      border-radius: 0.6rem;
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem 0.8rem;
      justify-content: space-between;
      margin: 0 0 0.8rem;
      padding: 0.6rem 0.8rem;
    }
    .link-button {
      background: none;
      border: 0;
      color: var(--accent-text, #3b4fd0);
      cursor: pointer;
      font: inherit;
      font-weight: 700;
      padding: 0;
    }
    .link-button:hover { text-decoration: underline; }
    tr.is-highlighted td {
      animation: request-flash 4s ease-out;
    }
    @keyframes request-flash {
      0%, 60% { background: var(--accent-soft, #e0e7ff); }
      100% { background: transparent; }
    }
    .page-heading,
    .section-heading {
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
    .secondary,
    .danger,
    .approve,
    .request-form button,
    .admin-form button {
      border-radius: 0.45rem;
      cursor: pointer;
      font: inherit;
      padding: 0.55rem 0.75rem;
    }
    .secondary {
      background: var(--surface);
      border: 1px solid var(--line);
      color: var(--text-2);
    }
    .danger {
      background: var(--surface);
      border: 1px solid var(--danger-line);
      color: var(--danger-text);
    }
    .approve,
    .request-form button,
    .admin-form button {
      background: var(--accent);
      border: 1px solid var(--accent);
      color: #fff;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }
    .request-form,
    .admin-form {
      align-items: center;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(120px, 180px) minmax(180px, 1fr);
      max-width: 760px;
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
      min-height: 2.4rem;
      padding: 0.5rem 0.65rem;
      width: 100%;
    }
    textarea {
      resize: vertical;
    }
    .request-form button,
    .admin-form button,
    .day-preview {
      grid-column: 2;
    }
    .day-preview {
      color: var(--text-2);
      margin: 0.2rem 0;
    }
    .table-wrap {
      overflow-x: auto;
    }
    table {
      border-collapse: collapse;
      min-width: 650px;
      width: 100%;
    }
    th,
    td {
      border-bottom: 1px solid var(--divider);
      padding: 0.75rem 0.6rem;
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
    .status {
      border-radius: 999px;
      display: inline-block;
      font-size: 0.75rem;
      padding: 0.25rem 0.55rem;
      white-space: nowrap;
    }
    .pending {
      background: var(--warning-soft);
      color: var(--warning-text);
    }
    .approved {
      background: var(--success-soft);
      color: var(--success-text);
    }
    .rejected,
    .cancelled {
      background: var(--surface-3);
      color: var(--text-3);
    }
    .review-note {
      display: block;
      margin-top: 0.35rem;
    }
    .actions {
      white-space: nowrap;
    }
    .empty-state {
      padding: 0.75rem 0;
    }
    @media (max-width: 650px) {
      .request-form,
      .admin-form {
        grid-template-columns: 1fr;
      }
      .request-form button,
      .admin-form button,
      .day-preview {
        grid-column: 1;
      }
      .panel {
        padding: 0.9rem;
      }
    }
    :host { color: var(--text); display: block; min-width: 0; }
    .leaves-page { display: grid; gap: 1.25rem; width: 100%; }
    .page-heading { align-items: flex-end; gap: 1.5rem; margin: 0 0 0.25rem; }
    .heading-copy { min-width: 0; }
    .eyebrow { align-items: center; color: var(--text-3); display: flex; font-size: 0.7rem; font-weight: 750; gap: 0.55rem; letter-spacing: 0.11em; margin: 0 0 0.6rem; text-transform: uppercase; }
    .eyebrow > span:first-child { background: var(--accent); border-radius: 50%; height: 0.45rem; width: 0.45rem; }
    .eyebrow-divider { color: var(--text-4); font-weight: 500; }
    .page-heading h1 { color: var(--text); font-size: clamp(1.7rem, 2vw, 2.2rem); font-weight: 750; letter-spacing: -0.045em; line-height: 1.12; margin: 0 0 0.55rem; }
    .page-description { color: var(--text-3); font-size: 0.92rem; line-height: 1.55; margin: 0; }
    .heading-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 0.6rem; }
    .button { align-items: center; border: 1px solid transparent; border-radius: 0.7rem; cursor: pointer; display: inline-flex; font: inherit; font-size: 0.86rem; font-weight: 680; gap: 0.55rem; justify-content: center; min-height: 2.75rem; padding: 0.68rem 1rem; transition: background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease, transform 150ms ease; white-space: nowrap; }
    .button svg, .icon-button svg, .summary-icon svg, .dialog-icon svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.1rem; }
    .button-primary { background: var(--accent); box-shadow: 0 5px 12px color-mix(in srgb, var(--accent) 16%, transparent); color: #fff; }
    .button-primary:hover:not(:disabled) { background: var(--accent); box-shadow: 0 7px 16px color-mix(in srgb, var(--accent) 23%, transparent); transform: translateY(-1px); }
    .button-outline { background: var(--surface); border-color: var(--accent-line); color: var(--text-2); }
    .button-outline:hover:not(:disabled), .button-quiet:hover:not(:disabled), .secondary:hover:not(:disabled) { background: var(--surface-2); border-color: var(--accent-line); color: var(--accent-text); }
    .button-quiet { background: transparent; border-color: var(--accent-line); color: var(--text-3); }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 25%, transparent); outline-offset: 2px; }
    .summary-grid { display: grid; gap: 1rem; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .admin-panel-icon { align-items: center; background: var(--accent-soft); border-radius: 0.75rem; color: var(--accent-text); display: inline-flex; flex: 0 0 auto; height: 2.55rem; justify-content: center; width: 2.55rem; }
    .admin-panel-icon svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.2rem; }
    .admin-panel-heading { align-items: center; display: flex; gap: 0.75rem; margin-bottom: 1.1rem; }
    .admin-panel-heading h2 { margin: 0 0 0.25rem; }
    .admin-panel-heading p { color: var(--text-3); font-size: 0.76rem; line-height: 1.45; margin: 0; }
    .admin-panel-icon.icon-violet { background: var(--violet-soft); color: var(--violet-text); }
    .summary-card, .panel { background: var(--surface); border: 1px solid var(--line); border-radius: 1rem; box-shadow: var(--shadow-md); }
    .summary-card { align-items: center; display: flex; gap: 0.9rem; min-width: 0; padding: 1.1rem 1.2rem; }
    .summary-icon, .dialog-icon { align-items: center; border-radius: 0.8rem; display: inline-flex; flex: 0 0 auto; height: 2.7rem; justify-content: center; width: 2.7rem; }
    .summary-icon svg { height: 1.35rem; width: 1.35rem; }
    .icon-blue { background: var(--accent-soft); color: var(--accent-text); }
    .icon-amber { background: var(--warning-soft); color: var(--warning-text); }
    .icon-green { background: var(--success-soft); color: var(--success-text); }
    .summary-content { display: grid; gap: 0.12rem; min-width: 0; }
    .summary-label { color: var(--text-3); font-size: 0.78rem; font-weight: 600; }
    .summary-content strong { color: var(--text); font-size: 1.55rem; font-weight: 750; letter-spacing: -0.04em; line-height: 1.2; }
    .summary-content small { color: var(--text-4); font-size: 0.72rem; }
    .panel { margin: 0; padding: 1.35rem 1.5rem; }
    .panel h2 { color: var(--text); font-size: 1.05rem; letter-spacing: -0.02em; margin: 0; }
    .section-heading { align-items: center; margin-bottom: 1rem; }
    .section-heading > div { display: grid; gap: 0.35rem; }
    .helper-text, .section-heading p { color: var(--text-3); font-size: 0.84rem; line-height: 1.5; margin: 0; }
    .count-badge { background: var(--accent-soft); border-radius: 999px; color: var(--accent-text); display: inline-flex; font-size: 0.75rem; font-weight: 700; padding: 0.3rem 0.6rem; white-space: nowrap; }
    .balance-empty { padding: 1.2rem 1rem 0.25rem; }
    .empty-icon { align-items: center; background: var(--surface-2); border-radius: 0.8rem; color: var(--text-3); display: inline-flex; height: 2.5rem; justify-content: center; margin-bottom: 0.55rem; width: 2.5rem; }
    .empty-icon svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.2rem; }
    .balance-empty h3 { color: var(--text); font-size: 0.92rem; margin: 0 0 0.35rem; }
    .balance-empty p { color: var(--text-3); font-size: 0.8rem; margin: 0 auto 0.75rem; max-width: 470px; }
    .balance-panel .table-wrap { margin: 0 -1.5rem -1.35rem; }
    table { min-width: 700px; }
    th { background: var(--surface-2); color: var(--text-3); font-size: 0.69rem; font-weight: 720; letter-spacing: 0.07em; padding: 0.8rem 1rem; text-transform: uppercase; vertical-align: middle; }
    td { color: var(--text-2); font-size: 0.82rem; padding: 0.85rem 1rem; vertical-align: middle; }
    tbody tr { transition: background-color 130ms ease; }
    tbody tr:hover { background: var(--surface); }
    td strong { color: var(--accent-text); font-weight: 720; }
    .request-toolbar { background: var(--surface-2); border: 1px solid var(--divider); border-radius: 0.75rem; display: flex; flex-wrap: wrap; gap: 0.2rem; margin: 0 0 1rem; padding: 0.25rem; width: fit-content; max-width: 100%; }
    .filter-tab { background: transparent; border: 1px solid transparent; border-radius: 0.55rem; color: var(--text-3); cursor: pointer; font-size: 0.78rem; font-weight: 630; min-height: 2rem; padding: 0.38rem 0.62rem; white-space: nowrap; }
    .filter-tab span { color: var(--text-4); font-size: 0.72rem; margin-left: 0.2rem; }
    .filter-tab.is-selected { background: var(--surface); border-color: var(--line); box-shadow: var(--shadow-xs); color: var(--accent-text); }
    .request-toolbar + .table-wrap { margin: 0 -1.5rem -1.35rem; }
    .request-toolbar + .table-wrap table { min-width: 900px; }
    .request-toolbar + .table-wrap td:nth-child(5) { max-width: 230px; overflow-wrap: anywhere; }
    .status { border-radius: 999px; display: inline-flex; font-size: 0.74rem; font-weight: 650; padding: 0.32rem 0.65rem; white-space: nowrap; }
    .status.pending { background: var(--warning-soft); color: var(--warning-text); }
    .status.approved { background: var(--success-soft); color: var(--success-text); }
    .status.rejected, .status.cancelled { background: var(--surface-3); color: var(--text-3); }
    .review-note { color: var(--text-4); font-size: 0.74rem; line-height: 1.4; max-width: 200px; }
    .secondary, .danger, .approve { border-radius: 0.6rem; font-size: 0.78rem; font-weight: 620; min-height: 2.25rem; padding: 0.45rem 0.65rem; }
    .danger { border-color: var(--danger-line); color: var(--danger-text); }
    .approve { background: var(--success-soft); border: 1px solid var(--success-line); color: var(--success-text); cursor: pointer; }
    .approve:hover:not(:disabled) { background: var(--success-soft); }
    .actions { align-items: center; }
    .leave-dialog { background: var(--surface); border: 0; border-radius: 1rem; box-shadow: var(--shadow-lg); color: inherit; margin: auto; max-height: calc(100dvh - 2rem); max-width: none; overflow: auto; padding: 0; scrollbar-color: var(--surface-4) var(--surface); scrollbar-width: thin; width: min(680px, calc(100vw - 2rem)); }
    .employee-code { background: #eef2fb; border: 1px solid #dce5fb; border-radius: 0.4rem; color: #3b4fd0; display: inline-block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.74rem; font-weight: 700; padding: 0.15rem 0.45rem; white-space: nowrap; }
    .leave-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .leave-admin-dialog { background: var(--surface); border: 0; border-radius: 1rem; box-shadow: var(--shadow-lg); color: inherit; margin: auto; max-height: calc(100dvh - 2rem); max-width: none; overflow: auto; padding: 0; scrollbar-color: var(--surface-4) var(--surface); scrollbar-width: thin; width: min(1040px, calc(100vw - 2rem)); }
    .leave-admin-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .dialog-card { border-radius: inherit; box-shadow: none; padding: 1.5rem; }
    .admin-dialog-card { border-radius: inherit; box-shadow: none; display: grid; gap: 1.1rem; padding: 1.5rem; }
    .admin-dialog-card > .panel { border: 0; box-shadow: none; padding: 0; }
    .admin-dialog-card .admin-panel-heading { margin-bottom: 1rem; }
    .admin-dialog-icon { background: var(--violet-soft); color: var(--violet-text); }
    .admin-tabs { background: var(--surface-2); border: 1px solid var(--divider); border-radius: 0.75rem; display: flex; gap: 0.2rem; padding: 0.22rem; width: fit-content; }
    .admin-tabs button { background: transparent; border: 1px solid transparent; border-radius: 0.55rem; color: var(--text-3); cursor: pointer; font-size: 0.8rem; font-weight: 640; min-height: 2.2rem; padding: 0.45rem 0.8rem; }
    .admin-tabs button.is-active { background: var(--surface); border-color: var(--line); box-shadow: var(--shadow-xs); color: var(--accent-text); }
    .admin-tabs button span { color: var(--text-4); font-size: 0.72rem; margin-left: 0.2rem; }
    .over-tag { background: var(--warning-soft); border-radius: 999px; color: var(--warning-text); display: inline-block; font-size: 0.72rem; font-weight: 700; margin-top: 0.25rem; padding: 0.1rem 0.5rem; white-space: nowrap; }
    .over-balance { background: var(--warning-soft); border: 1px solid var(--warning-line); border-radius: 0.6rem; color: var(--warning-text); font-size: 0.84rem; line-height: 1.45; margin: 0; padding: 0.65rem 0.8rem; }
    .day-preview .available { color: var(--text-2); margin-left: 0.3rem; }
    .approval-box { background: var(--warning-soft); border: 1px solid var(--warning-line); border-radius: 0.9rem; margin-bottom: 1.2rem; padding: 1rem; }
    .config-hint { background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; color: var(--text-2); font-size: 0.8rem; margin: 0; padding: 0.65rem 0.8rem; }
    .dialog-heading { align-items: flex-start; display: flex; gap: 1rem; justify-content: space-between; margin-bottom: 1.2rem; }
    .dialog-heading > div { align-items: center; display: flex; gap: 0.85rem; }
    .dialog-heading h2 { color: var(--text); font-size: 1.05rem; margin: 0 0 0.3rem; }
    .dialog-heading p { color: var(--text-3); font-size: 0.82rem; line-height: 1.45; margin: 0; }
    .dialog-icon { background: var(--accent-soft); color: var(--accent-text); }
    .icon-button { align-items: center; background: var(--surface-2); border: 1px solid var(--line); border-radius: 0.65rem; color: var(--text-3); cursor: pointer; display: inline-flex; flex: 0 0 auto; height: 2.4rem; justify-content: center; padding: 0; width: 2.4rem; }
    .icon-button:hover { background: var(--surface-3); color: var(--accent-text); }
    .request-form, .admin-form { gap: 0.7rem 1rem; grid-template-columns: minmax(135px, 190px) minmax(180px, 1fr); max-width: none; }
    input, select, textarea { border-color: var(--accent-line); border-radius: 0.65rem; min-height: 2.7rem; padding: 0.62rem 0.75rem; transition: border-color 150ms ease, box-shadow 150ms ease; }
    input:focus, select:focus, textarea:focus { border-color: var(--accent-line); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 10%, transparent); outline: 0; }
    label { color: var(--text-2); font-size: 0.82rem; font-weight: 620; }
    textarea { min-height: 5.5rem; }
    .day-preview { align-items: center; background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; display: flex; gap: 0.35rem; min-height: 2.6rem; padding: 0.55rem 0.75rem; }
    .day-preview strong { color: var(--accent-text); }
    .dialog-actions { display: flex; flex-wrap: wrap; gap: 0.55rem; grid-column: 2; }
    .dialog-actions .button { min-height: 2.55rem; }
    .dialog-actions .button-quiet { background: var(--surface); border-color: var(--accent-line); color: var(--text-3); }
    .balance-empty .button { min-height: 2.45rem; }
    .request-form .day-preview { grid-column: 2; }
    .request-form .dialog-actions { grid-column: 2; }
    .admin-form button { border-radius: 0.65rem; font-size: 0.84rem; font-weight: 650; min-height: 2.55rem; padding: 0.58rem 0.85rem; }
    .admin-form .secondary { background: var(--surface); border-color: var(--line); color: var(--text-2); }
    .balance-detail { color: var(--text-3); display: block; font-size: 0.72rem; margin-top: 0.15rem; }
    .balance-deadline { background: color-mix(in srgb, #f59e0b 15%, var(--surface)); border-radius: 999px; color: #b45309; display: inline-block; font-size: 0.7rem; font-weight: 700; margin-top: 0.25rem; padding: 0.1rem 0.5rem; }
    .notice { border-radius: 0.7rem; margin: 0; padding: 0.85rem 1rem; }
    .notice.error { background: var(--danger-soft); border: 1px solid var(--danger-line); color: var(--danger-text); }
    .empty-state { color: var(--text-3); line-height: 1.5; padding: 2rem 1rem; text-align: center; }
    @media (max-width: 780px) {
      .summary-grid { grid-template-columns: 1fr; }
      .summary-card { padding: 0.9rem 1rem; }
      .page-heading { align-items: flex-start; flex-direction: column; }
      .heading-actions { width: 100%; }
      .balance-panel .table-wrap, .request-toolbar + .table-wrap { margin-left: -1rem; margin-right: -1rem; }
      .request-toolbar { overflow-x: auto; width: 100%; }
      .filter-tab { flex: 0 0 auto; }
    }
    @media (max-width: 560px) {
      .panel { padding: 1rem; }
      .heading-actions { align-items: stretch; flex-direction: column-reverse; }
      .heading-actions .button { width: 100%; }
      .dialog-card { padding: 1rem; }
      .admin-dialog-card { padding: 1rem; }
      .leave-admin-dialog { max-height: calc(100dvh - 1rem); width: calc(100vw - 1rem); }
      .admin-tabs { width: 100%; }
      .admin-tabs button { flex: 1; }
      .dialog-heading > div { align-items: flex-start; }
      .request-form, .admin-form { grid-template-columns: 1fr; }
      .request-form button, .admin-form button, .day-preview, .dialog-actions { grid-column: 1; }
      .dialog-actions { flex-direction: column-reverse; }
      .dialog-actions .button { width: 100%; }
      .balance-panel .table-wrap, .request-toolbar + .table-wrap { margin-left: -1rem; margin-right: -1rem; }
      .section-heading { align-items: flex-start; }
    }
  `,
})
export class LeavesComponent implements OnInit {
  /** Pagination du tableau (demandes). */
  readonly toApprovePager = pager(() => this.toApprove());
  /** Pagination du tableau (demandes). */
  readonly requestsPager = pager(() => this.filteredRequests());
  /** Pagination du tableau (soldes). */
  readonly balancesPager = pager(() => this.balances());
  @ViewChild('requestDialog') private requestDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('adminDialog') private adminDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(LeavesApiService);
  readonly auth = inject(AuthService);
  /** Vue RH : demandes, soldes et planning de tous (lecture seule ou gestion, qui l'inclut). */
  readonly isManager = () => this.auth.hasPermission('leave.all.read');
  /** Traiter les demandes et envoyer les rappels d'échéance. */
  readonly canProcess = () => this.auth.hasPermission('leave.manage');
  readonly canManageEvents = () => this.auth.hasPermission('leave.event.manage');
  /** Types, règles de calcul et corrections de soldes (RH ou poste qui a cette responsabilité). */
  readonly canConfigure = () => this.auth.hasPermission('leave.configure');
  readonly seesAllBalances = () => this.isManager() || this.canConfigure();
  readonly formatDays = formatDays;

  readonly types = signal<LeaveType[]>([]);
  readonly balances = signal<LeaveBalance[]>([]);
  readonly employees = signal<LeaveEmployee[]>([]);
  readonly requests = signal<LeaveRequest[]>([]);
  /** Pour un chef d'équipe ou un manager : les demandes qui attendent sa validation. */
  readonly toApprove = signal<LeaveRequest[]>([]);
  /** Demande ouverte dans la fenêtre d’examen (calendrier + décision). */
  readonly reviewing = signal<LeaveRequest | null>(null);
  /** Demande ouverte dans la fenêtre de confirmation d’annulation. */
  readonly cancelling = signal<LeaveRequest | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  /** Demande existante qui chevauche la nouvelle (renvoyée par le serveur), avec lien vers elle. */
  readonly conflict = signal<ConflictingRequest | null>(null);
  readonly highlightedRequestId = signal<string | null>(null);
  private highlightTimer?: ReturnType<typeof setTimeout>;
  readonly selectedYear = signal(new Date().getFullYear());
  readonly requestFilter = signal<'ALL' | LeaveRequest['status']>('ALL');
  readonly adminTab = signal<'balances' | 'types'>('balances');
  readonly pendingCount = computed(
    () => this.requests().filter((request) => request.status === 'PENDING').length,
  );
  readonly approvedCount = computed(
    () => this.requests().filter((request) => request.status === 'APPROVED').length,
  );
  readonly rejectedCount = computed(
    () => this.requests().filter((request) => request.status === 'REJECTED').length,
  );
  readonly cancelledCount = computed(
    () => this.requests().filter((request) => request.status === 'CANCELLED').length,
  );
  readonly remainingDays = computed(
    () => this.balances().reduce((total, balance) => total + balance.entitledDays - balance.usedDays, 0),
  );
  readonly filteredRequests = computed(() => {
    const filter = this.requestFilter();
    return this.requests().filter((request) => filter === 'ALL' || request.status === filter);
  });

  private readonly route = inject(ActivatedRoute);
  private openedFromLink = false;
  private openedExpiry = false;
  private readonly expiryDialog = viewChild(LeaveExpiryDialogComponent);
  private readonly planningDialog = viewChild(LeavePlanningDialogComponent);

  constructor() {
    // Clic sur une notification : la demande (ou le solde) concernée, sur la bonne page du
    // tableau, avec le filtre « Toutes » si le filtre en cours la cache.
    revealFocus((id) => {
      const isRequest = (request: LeaveRequest) => request.id === id;
      if (this.toApprovePager.reveal(isRequest)) return;
      if (this.requests().some(isRequest)) {
        if (!this.filteredRequests().some(isRequest)) untracked(() => this.requestFilter.set('ALL'));
        this.requestsPager.reveal(isRequest);
        return;
      }
      if (!this.seesAllBalances()) {
        this.balancesPager.reveal((balance) => balance.id === id || balance.leaveTypeId === id);
      }
    });
    // Notification d'un événement : le calendrier s'ouvre au mois de l'événement. Une
    // alerte « Soldes à échéance » reçue alors que la page est déjà ouverte rouvre la fenêtre
    // (à l'arrivée sur la page, load() l'ouvre).
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const focus = params.get(FOCUS_PARAM);
      if (!focus) return;
      if (params.has('calendrier')) {
        setTimeout(() => this.planningDialog()?.openOnEvent(focus));
      } else if (params.has('echeances') && this.openedExpiry) {
        setTimeout(() => this.expiryDialog()?.open());
      }
    });
  }

  readonly requestForm = new FormGroup({
    leaveTypeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    startDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    endDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    reason: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(3), Validators.maxLength(1000)],
    }),
  });
  readonly balanceForm = new FormGroup({
    employeeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    leaveTypeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    year: new FormControl(new Date().getFullYear(), {
      nonNullable: true,
      validators: [Validators.required, Validators.min(2000), Validators.max(2100)],
    }),
    entitledDays: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0), Validators.max(732)],
    }),
  });

  ngOnInit(): void {
    this.load();
  }

  openRequestDialog(): void {
    this.error.set('');
    this.conflict.set(null);
    this.refreshEstimate();
    const dialog = this.requestDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  closeRequestDialog(): void {
    const dialog = this.requestDialog?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  onRequestDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.requestDialog?.nativeElement) {
      this.closeRequestDialog();
    }
  }

  setRequestFilter(filter: 'ALL' | LeaveRequest['status']): void {
    this.requestFilter.set(filter);
  }

  setAdminTab(tab: 'balances' | 'types'): void {
    this.adminTab.set(tab);
  }

  openAdminDialog(tab: 'balances' | 'types' = 'balances'): void {
    this.adminTab.set(tab);
    const dialog = this.adminDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  closeAdminDialog(): void {
    const dialog = this.adminDialog?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  onAdminDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.adminDialog?.nativeElement) {
      this.closeAdminDialog();
    }
  }

  isAdminDialogOpen(): boolean {
    return Boolean(this.adminDialog?.nativeElement.open);
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    const manager = this.isManager();
    const allBalances = this.seesAllBalances();
    forkJoin({
      types: this.api.listTypes(),
      balances: allBalances
        ? this.api.listBalances(this.selectedYear())
        : this.api.myBalances(this.selectedYear()),
      requests: manager ? this.api.listRequests() : this.api.myRequests(),
      toApprove: manager ? of([] as LeaveRequest[]) : this.api.requestsToApprove(),
      employees: allBalances ? this.api.listEmployees() : of([] as LeaveEmployee[]),
    }).subscribe({
      next: (result) => {
        this.types.set(result.types);
        // Arrivée depuis l'alerte « Soldes à échéance » : ouvrir la fenêtre des RH une fois.
        if (this.route.snapshot.queryParamMap.has('echeances') && !this.openedExpiry && manager) {
          this.openedExpiry = true;
          setTimeout(() => this.expiryDialog()?.open());
        }
        // Arrivée depuis « Demander un congé » du tableau de bord : ouvrir la fenêtre une fois.
        if (this.route.snapshot.queryParamMap.has('nouvelle') && !this.openedFromLink && this.auth.user()?.hasEmployee) {
          this.openedFromLink = true;
          setTimeout(() => this.openRequestDialog());
        }
        this.balances.set(result.balances);
        this.requests.set(result.requests);
        this.toApprove.set(result.toApprove);
        this.employees.set(result.employees);
      },
      error: () => {
        this.error.set(
          'Impossible de charger les congés. Vérifiez votre profil employé et vos permissions.',
        );
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }

  activeTypes(): LeaveType[] {
    return this.types().filter((type) => type.isActive);
  }

  balanceTypes(): LeaveType[] {
    return this.types().filter((type) => type.isActive && type.tracksBalance);
  }

  /** Durée calculée par le serveur (horaire de l'entreprise de l'employé, jours fériés). */
  readonly previewDays = signal<number | null>(0);
  readonly availableDays = signal<number | null>(null);
  readonly overBalanceDays = signal(0);
  /** Faux si le compte connecté n'a pas de fiche employé active. */
  readonly hasEmployee = signal(true);

  private refreshEstimate(): void {
    const { startDate, endDate, leaveTypeId } = this.requestForm.getRawValue();
    const today = new Date().toISOString().slice(0, 10);
    const complete = Boolean(startDate && endDate && endDate >= startDate);
    if (!complete) this.previewDays.set(0);
    else this.previewDays.set(null);
    this.availableDays.set(null);
    this.overBalanceDays.set(0);
    this.estimate$.next(
      complete ? { startDate, endDate, leaveTypeId } : { startDate: today, endDate: today, ignoreDays: true },
    );
  }

  private readonly estimate$ = new Subject<{
    startDate: string;
    endDate: string;
    leaveTypeId?: string;
    ignoreDays?: boolean;
  }>();
  private readonly estimateSubscription = this.estimate$
    .pipe(
      debounceTime(250),
      switchMap((range) =>
        this.api.estimateRequest(range.startDate, range.endDate, range.leaveTypeId || undefined).pipe(
          map((result) => ({ ...result, ignoreDays: range.ignoreDays })),
          catchError(() => of(null)),
        ),
      ),
      takeUntilDestroyed(),
    )
    .subscribe((result) => {
      if (!result) {
        this.previewDays.set(0);
        return;
      }
      this.hasEmployee.set(result.hasEmployee);
      if (!result.ignoreDays) {
        this.previewDays.set(result.days);
        this.availableDays.set(result.availableDays ?? null);
        this.overBalanceDays.set(result.overBalanceDays ?? 0);
      }
    });

  private readonly estimateOnChange = this.requestForm.valueChanges
    .pipe(takeUntilDestroyed())
    .subscribe(() => this.refreshEstimate());

  submitRequest(): void {
    if (this.requestForm.invalid || this.saving()) {
      this.requestForm.markAllAsTouched();
      return;
    }
    this.conflict.set(null);
    this.run(
      this.api.createRequest(this.requestForm.getRawValue()),
      'La demande n’a pas pu être envoyée. Vérifiez les dates, le solde et le profil employé.',
      () => {
        this.requestForm.reset();
        this.closeRequestDialog();
      },
      (error) => {
        const body = error instanceof HttpErrorResponse ? (error.error as { conflictingRequest?: ConflictingRequest } | null) : null;
        this.conflict.set(body?.conflictingRequest ?? null);
      },
    );
  }

  /**
   * Ferme la fenêtre et amène l'utilisateur sur la demande existante dans le tableau :
   * filtre « Toutes », bonne page, ligne mise en évidence quelques secondes.
   */
  goToRequest(id: string): void {
    this.closeRequestDialog();
    this.error.set('');
    this.conflict.set(null);
    this.requestFilter.set('ALL');
    const index = this.filteredRequests().findIndex((request) => request.id === id);
    this.requestsPager.page();
    if (index >= 0) this.requestsPager.page.set(Math.floor(index / this.requestsPager.size()) + 1);
    this.highlightedRequestId.set(id);
    clearTimeout(this.highlightTimer);
    setTimeout(() =>
      document.getElementById(`leave-request-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    );
    this.highlightTimer = setTimeout(() => this.highlightedRequestId.set(null), 4000);
  }

  saveBalance(): void {
    if (this.balanceForm.invalid || this.saving()) {
      this.balanceForm.markAllAsTouched();
      return;
    }
    const values = this.balanceForm.getRawValue();
    this.selectedYear.set(values.year);
    this.run(
      this.api.setBalance(values),
      'Le solde n’a pas pu être enregistré. Il ne peut pas être inférieur aux jours déjà utilisés.',
      () => this.balanceForm.reset({
        employeeId: '',
        leaveTypeId: '',
        year: this.selectedYear(),
        entitledDays: 0,
      }),
    );
  }

  /**
   * Approuver ou Refuser ouvre d’abord la fenêtre d’examen : calendrier du mois avec la demande,
   * les congés de l’équipe, les événements et les projets ; la décision se prend là.
   */
  decide(request: LeaveRequest): void {
    this.reviewing.set(request);
  }

  /** Ouvre la fenêtre de confirmation (motif facultatif ; les responsables sont prévenus). */
  cancelRequest(request: LeaveRequest): void {
    this.cancelling.set(request);
  }

  /** Règle automatique du type (« 1,5 j / mois »), vide si saisie manuelle. */
  /** « À prendre avant le 31/12/2026 » si le type a une date limite et qu'il reste des jours. */
  deadlineOf(balance: LeaveBalance): string {
    const type = balance.leaveType;
    if (!type.balanceDeadlineDay || !type.balanceDeadlineMonth) return '';
    if (balance.entitledDays - balance.usedDays <= 0) return '';
    const last = new Date(Date.UTC(balance.year, type.balanceDeadlineMonth, 0)).getUTCDate();
    const day = String(Math.min(type.balanceDeadlineDay, last)).padStart(2, '0');
    return `À prendre avant le ${day}/${String(type.balanceDeadlineMonth).padStart(2, '0')}/${balance.year}`;
  }

  ruleLabel(type: LeaveType): string {
    if (!type.tracksBalance || !type.accrualMethod || type.accrualMethod === 'MANUAL') return '';
    return `${formatDays(type.accrualDays)} / ${type.accrualMethod === 'MONTHLY' ? 'mois' : 'an'}`;
  }

  /**
   * Détail d'un droit calculé : « 5 j solde initial + 9 j acquis + 5 j reportés − 1 j ajustés »
   * (vide s'il n'y a que l'acquis).
   */
  balanceDetail(balance: LeaveBalance): string {
    if (!this.ruleLabel(balance.leaveType)) return '';
    const parts = balance.openingDays
      ? [`${formatDays(balance.openingDays)} solde initial`, `+ ${formatDays(balance.accruedDays)} acquis`]
      : [`${formatDays(balance.accruedDays)} acquis`];
    if (balance.carriedOverDays) parts.push(`+ ${formatDays(balance.carriedOverDays)} reportés`);
    if (balance.adjustmentDays) {
      const sign = balance.adjustmentDays > 0 ? '+' : '−';
      parts.push(`${sign} ${formatDays(Math.abs(balance.adjustmentDays))} ajustés`);
    }
    return parts.length > 1 ? parts.join(' ') : '';
  }

  employeeName(employee?: LeaveEmployee): string {
    // Le matricule a sa propre colonne « Code ».
    return employee ? `${employee.firstName} ${employee.lastName}` : 'Mon compte';
  }

  formatDate(date: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(date));
  }

  statusLabel(status: LeaveRequest['status']): string {
    return {
      PENDING: 'En attente',
      APPROVED: 'Approuvée',
      REJECTED: 'Refusée',
      CANCELLED: 'Annulée',
    }[status];
  }

  statusClass(status: LeaveRequest['status']): string {
    return `status ${status.toLowerCase()}`;
  }

  private run(
    request: Observable<unknown>,
    errorMessage: string,
    onSuccess?: () => void,
    onError?: (error: unknown) => void,
  ): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    request.subscribe({
      next: () => {
        onSuccess?.();
        this.load();
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, errorMessage));
        onError?.(error);
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }
}
