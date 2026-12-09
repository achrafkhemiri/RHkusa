import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  LeaveBalance,
  LeaveEmployee,
  LeavesApiService,
  LeaveRequest,
  LeaveType,
} from '../../core/leaves/leaves-api.service';

interface CalendarCell {
  day: number | null;
  date: string | null;
}

@Component({
  selector: 'app-leaves',
  imports: [ReactiveFormsModule],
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
          @if (isManager()) {
            <button class="button button-outline" type="button" (click)="openAdminDialog()" [disabled]="loading()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8.2 8.2 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8.2 8.2 0 0 1-1.5-.9l-1.7.6-1.4-2.4 1.4-1.1a7.6 7.6 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8.2 8.2 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8.2 8.2 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a7.6 7.6 0 0 1 0 1.8Z"/></svg>
              Administration
            </button>
          }
          <button class="button button-primary" type="button" (click)="openRequestDialog()" [disabled]="loading() || activeTypes().length === 0" aria-controls="leave-request-dialog">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Nouvelle demande
          </button>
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
          <div class="summary-content"><span class="summary-label">{{ isManager() ? 'Collaborateurs' : 'Jours disponibles' }}</span><strong>{{ isManager() ? employees().length : remainingDays() }}</strong><small>{{ isManager() ? 'Dans votre espace RH' : 'Sur les soldes de ' + selectedYear() }}</small></div>
        </article>
      </section>

      <dialog #requestDialog class="leave-dialog" id="leave-request-dialog" aria-labelledby="leave-dialog-title" (click)="onRequestDialogBackdropClick($event)">
      <section class="panel dialog-card">
        <header class="dialog-heading">
          <div><span class="dialog-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/><path d="M12 12v5m-2.5-2.5h5"/></svg></span><div><h2 id="leave-dialog-title">Nouvelle demande de congé</h2><p>Les jours sont comptés du lundi au vendredi, hors jours fériés.</p></div></div>
          <button class="icon-button" type="button" (click)="closeRequestDialog()" aria-label="Fermer la fenêtre"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        </header>
        @if (error()) { <p class="notice error" role="alert">{{ error() }}</p> }
        <form class="request-form" [formGroup]="requestForm" (ngSubmit)="submitRequest()">
          <label for="request-type">Type de congé</label>
          <select id="request-type" formControlName="leaveTypeId">
            <option value="">Choisir un type</option>
            @for (type of activeTypes(); track type.id) { <option [value]="type.id">{{ type.name }}</option> }
          </select>
          <label for="request-start">Date de début</label><input id="request-start" type="date" formControlName="startDate" />
          <label for="request-end">Date de fin</label><input id="request-end" type="date" formControlName="endDate" />
          <label for="request-reason">Motif</label><textarea id="request-reason" formControlName="reason" rows="3" placeholder="Ajoutez un motif ou une précision utile"></textarea>
          <p class="day-preview">Durée estimée <strong>{{ previewDays() }} jour(s) ouvré(s)</strong></p>
          <div class="dialog-actions">
            <button class="button button-primary" type="submit" [disabled]="requestForm.invalid || saving()">{{ saving() ? 'Envoi…' : 'Envoyer la demande' }}</button>
            <button class="button button-quiet" type="button" (click)="closeRequestDialog()">Annuler</button>
          </div>
        </form>
      </section>
      </dialog>

      <section class="panel balance-panel">
        <header class="section-heading">
          <div><h2>Soldes disponibles</h2><p class="helper-text">Droits de congé pour l’année {{ selectedYear() }}.</p></div>
          <span class="count-badge">{{ balances().length }} solde{{ balances().length === 1 ? '' : 's' }}</span>
        </header>
        @if (balances().length === 0) {
          <div class="empty-state balance-empty">
            <span class="empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8v8m-4-4h8"/><circle cx="12" cy="12" r="9"/></svg></span>
            <h3>Aucun solde configuré pour {{ selectedYear() }}</h3>
            <p>{{ isManager() ? 'Ajoutez les droits annuels de vos collaborateurs pour commencer le suivi.' : 'Contactez votre responsable RH pour configurer vos droits de congé.' }}</p>
            @if (isManager()) {
              <button class="button button-primary" type="button" (click)="openAdminDialog('balances')">Configurer les soldes</button>
            }
          </div>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  @if (isManager()) { <th>Employé</th> }
                  <th>Type</th>
                  <th>Droit annuel</th>
                  <th>Utilisé</th>
                  <th>Disponible</th>
                </tr>
              </thead>
              <tbody>
                @for (balance of balances(); track balance.id) {
                  <tr>
                    @if (isManager()) {
                      <td>{{ employeeName(balance.employee) }}</td>
                    }
                    <td>{{ balance.leaveType.name }}</td>
                    <td>{{ balance.entitledDays }} j</td>
                    <td>{{ balance.usedDays }} j</td>
                    <td><strong>{{ balance.entitledDays - balance.usedDays }} j</strong></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>

      <section class="panel">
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
                  @if (isManager()) { <th>Employé</th> }
                  <th>Type</th>
                  <th>Période</th>
                  <th>Durée</th>
                  <th>Motif</th>
                  <th>Statut</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                @for (request of filteredRequests(); track request.id) {
                  <tr>
                    @if (isManager()) {
                      <td>{{ employeeName(request.employee) }}</td>
                    }
                    <td>{{ request.leaveType.name }}</td>
                    <td>{{ formatDate(request.startDate) }} — {{ formatDate(request.endDate) }}</td>
                    <td>{{ request.requestedDays }} j</td>
                    <td>{{ request.reason }}</td>
                    <td>
                      <span [class]="statusClass(request.status)">
                        {{ statusLabel(request.status) }}
                      </span>
                      @if (request.reviewerNote) {
                        <small class="review-note">{{ request.reviewerNote }}</small>
                      }
                    </td>
                    <td class="actions">
                      @if (isManager() && request.status === 'PENDING' && request.employee.userId !== auth.user()?.id) {
                        <button class="approve" type="button" (click)="decide(request, 'APPROVE')" [disabled]="saving()">
                          Approuver
                        </button>
                        <button class="danger" type="button" (click)="decide(request, 'REJECT')" [disabled]="saving()">
                          Refuser
                        </button>
                      } @else if (
                        request.employee.userId === auth.user()?.id &&
                        (request.status === 'PENDING' || request.status === 'APPROVED')
                      ) {
                        <button class="danger" type="button" (click)="cancelRequest(request)" [disabled]="saving()">
                          Annuler
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>

      <section class="panel">
        <div class="section-heading">
          <div>
            <h2>Calendrier des congés</h2>
            <p class="helper-text">{{ calendarLabel() }}</p>
          </div>
          <div class="calendar-controls">
            <button class="secondary" type="button" (click)="changeMonth(-1)" aria-label="Mois précédent">
              ‹
            </button>
            <button class="secondary" type="button" (click)="changeMonth(1)" aria-label="Mois suivant">
              ›
            </button>
          </div>
        </div>
        <div class="calendar-grid">
          @for (weekday of weekdays; track weekday) {
            <strong class="weekday">{{ weekday }}</strong>
          }
          @for (cell of calendarCells(); track $index) {
            <div class="calendar-cell" [class.outside]="cell.day === null">
              @if (cell.day !== null) {
                <strong>{{ cell.day }}</strong>
                @for (request of requestsForDate(cell.date!); track request.id) {
                  <span class="calendar-event" [title]="request.reason">
                    {{ isManager() ? request.employee.firstName : request.leaveType.name }}
                    @if (isManager()) { {{ request.employee.lastName }} }
                    · {{ request.leaveType.name }}
                  </span>
                }
              }
            </div>
          }
        </div>
      </section>
      @if (isManager()) {
        <dialog #adminDialog class="leave-admin-dialog" aria-labelledby="admin-dialog-title" (click)="onAdminDialogBackdropClick($event)">
          <section class="panel admin-dialog-card">
            <header class="dialog-heading">
              <div><span class="dialog-icon admin-dialog-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8.2 8.2 0 0 1-1.5.9l-.3 1.8h-2.8l-.3-1.8a8.2 8.2 0 0 1-1.5-.9l-1.7.6-1.4-2.4 1.4-1.1a7.6 7.6 0 0 1 0-1.8l-1.4-1.1 1.4-2.4 1.7.6a8.2 8.2 0 0 1 1.5-.9l.3-1.8h2.8l.3 1.8a8.2 8.2 0 0 1 1.5.9l1.7-.6 1.4 2.4-1.4 1.1a7.6 7.6 0 0 1 0 1.8Z"/></svg></span><div><h2 id="admin-dialog-title">Administration des congés</h2><p>Gérez les droits annuels et les catégories proposées à l’équipe.</p></div></div>
              <button class="icon-button" type="button" (click)="closeAdminDialog()" aria-label="Fermer la fenêtre"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
            </header>
            @if (error()) { <p class="notice error" role="alert">{{ error() }}</p> }
            <nav class="admin-tabs" role="tablist" aria-label="Paramètres des congés">
              <button type="button" role="tab" [attr.aria-selected]="adminTab() === 'balances'" [class.is-active]="adminTab() === 'balances'" (click)="setAdminTab('balances')">Soldes</button>
              <button type="button" role="tab" [attr.aria-selected]="adminTab() === 'types'" [class.is-active]="adminTab() === 'types'" (click)="setAdminTab('types')">Types de congés <span>{{ types().length }}</span></button>
            </nav>
            @if (adminTab() === 'balances') {
            <section class="panel">
              <header class="admin-panel-heading"><span class="admin-panel-icon icon-blue" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/></svg></span><div><h2>Configurer un solde</h2><p>Saisissez le droit annuel initial ou corrigez le solde d’un employé.</p></div></header>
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
                <label for="balance-entitlement">Jours accordés</label><input id="balance-entitlement" type="number" formControlName="entitledDays" min="0" max="366" />
                <button class="button button-primary" type="submit" [disabled]="balanceForm.invalid || saving()">Enregistrer le solde</button>
              </form>
            </section>
            }
            @if (adminTab() === 'types') {
            <section class="panel">
              <header class="admin-panel-heading"><span class="admin-panel-icon icon-violet" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3.5 19 7v5c0 4.2-2.8 7-7 8.5C7.8 19 5 16.2 5 12V7l7-3.5Z"/><path d="m9 12 2 2 4-4"/></svg></span><div><h2>{{ editingType() ? 'Modifier le type' : 'Types de congés' }}</h2><p>Définissez les catégories proposées lors d’une demande.</p></div></header>
              <form class="admin-form" [formGroup]="typeForm" (ngSubmit)="saveType()">
                <label for="type-code">Code</label><input id="type-code" formControlName="code" [readonly]="editingType() !== null" />
                <label for="type-name">Nom</label><input id="type-name" formControlName="name" />
                <label for="type-description">Description (facultative)</label><input id="type-description" formControlName="description" />
                <label class="checkbox-label"><input type="checkbox" formControlName="isPaid" />Rémunéré</label>
                <label class="checkbox-label"><input type="checkbox" formControlName="tracksBalance" [disabled]="editingType() !== null" />Déduit d’un solde</label>
                <button class="button button-primary" type="submit" [disabled]="typeForm.invalid || saving()">{{ editingType() ? 'Enregistrer' : 'Créer le type' }}</button>
                @if (editingType()) { <button class="button button-quiet" type="button" (click)="cancelTypeEdit()">Annuler</button> }
              </form>
              <div class="type-list">
                @for (type of types(); track type.id) {
                  <div class="managed-row">
                    <span class="type-copy"><strong>{{ type.name }}</strong><small>{{ type.code }} · {{ type.tracksBalance ? 'Avec solde' : 'Sans solde' }} · {{ type.isPaid ? 'Rémunéré' : 'Non rémunéré' }}</small></span>
                    <span class="type-status" [class.is-inactive]="!type.isActive">{{ type.isActive ? 'Actif' : 'Inactif' }}</span>
                    <button class="secondary" type="button" (click)="editType(type)">Modifier</button>
                    <button class="secondary" type="button" (click)="setTypeActive(type, !type.isActive)" [disabled]="saving()">{{ type.isActive ? 'Désactiver' : 'Réactiver' }}</button>
                    <button class="danger" type="button" (click)="deleteType(type)">Supprimer</button>
                  </div>
                }
              </div>
            </section>
            }
          </section>
        </dialog>
      }
    }
    </section>
  `,
  styles: `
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
      color: #17213a;
      font-size: 2rem;
      margin: 0.35rem 0;
    }
    .page-heading p:last-child,
    .helper-text,
    .empty-state {
      color: #6b7488;
    }
    .eyebrow {
      color: #64708a;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
    .panel {
      background: #fff;
      border: 1px solid #e8ebf2;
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
      background: #fff;
      border: 1px solid #dce1eb;
      color: #34405a;
    }
    .danger {
      background: #fff;
      border: 1px solid #efc7c4;
      color: #b42318;
    }
    .approve,
    .request-form button,
    .admin-form button {
      background: #3658d4;
      border: 1px solid #3658d4;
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
      color: #56617a;
      font-size: 0.85rem;
    }
    input,
    select,
    textarea {
      background: #fff;
      border: 1px solid #dce1eb;
      border-radius: 0.45rem;
      color: #17213a;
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
      color: #56617a;
      margin: 0.2rem 0;
    }
    .checkbox-label {
      align-items: center;
      display: flex;
      gap: 0.55rem;
    }
    .checkbox-label input {
      min-height: 0;
      width: auto;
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
      border-bottom: 1px solid #edf0f5;
      padding: 0.75rem 0.6rem;
      text-align: left;
      vertical-align: top;
    }
    th {
      color: #56617a;
      font-size: 0.8rem;
    }
    td {
      color: #26324b;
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
      background: #fff4d8;
      color: #875d00;
    }
    .approved {
      background: #e5f7ed;
      color: #167347;
    }
    .rejected,
    .cancelled {
      background: #f2f3f6;
      color: #697386;
    }
    .review-note {
      display: block;
      margin-top: 0.35rem;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .managed-row {
      align-items: center;
      border-top: 1px solid #edf0f5;
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem;
      justify-content: space-between;
      padding: 0.7rem 0;
    }
    .managed-row > span {
      flex: 1 1 260px;
    }
    .type-list {
      margin-top: 1rem;
    }
    .calendar-controls {
      display: flex;
      gap: 0.4rem;
    }
    .calendar-controls button {
      font-size: 1.15rem;
      min-width: 2.5rem;
    }
    .calendar-grid {
      display: grid;
      gap: 1px;
      grid-template-columns: repeat(7, minmax(90px, 1fr));
      overflow-x: auto;
    }
    .weekday {
      color: #56617a;
      font-size: 0.78rem;
      padding: 0.5rem;
      text-align: center;
    }
    .calendar-cell {
      background: #fbfcfe;
      border: 1px solid #edf0f5;
      min-height: 100px;
      padding: 0.4rem;
    }
    .calendar-cell.outside {
      background: #f5f7fb;
    }
    .calendar-cell > strong {
      color: #34405a;
      display: block;
      font-size: 0.8rem;
      margin-bottom: 0.3rem;
    }
    .calendar-event {
      background: #e9efff;
      border-radius: 0.25rem;
      color: #263b78;
      display: block;
      font-size: 0.68rem;
      margin-top: 0.25rem;
      overflow: hidden;
      padding: 0.2rem;
      text-overflow: ellipsis;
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
    :host { color: #17233d; display: block; min-width: 0; }
    .leaves-page { display: grid; gap: 1.25rem; width: 100%; }
    .page-heading { align-items: flex-end; gap: 1.5rem; margin: 0 0 0.25rem; }
    .heading-copy { min-width: 0; }
    .eyebrow { align-items: center; color: #64728a; display: flex; font-size: 0.7rem; font-weight: 750; gap: 0.55rem; letter-spacing: 0.11em; margin: 0 0 0.6rem; text-transform: uppercase; }
    .eyebrow > span:first-child { background: #4769e7; border-radius: 50%; height: 0.45rem; width: 0.45rem; }
    .eyebrow-divider { color: #b3bdcc; font-weight: 500; }
    .page-heading h1 { color: #17233d; font-size: clamp(1.7rem, 2vw, 2.2rem); font-weight: 750; letter-spacing: -0.045em; line-height: 1.12; margin: 0 0 0.55rem; }
    .page-description { color: #738098; font-size: 0.92rem; line-height: 1.55; margin: 0; }
    .heading-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 0.6rem; }
    .button { align-items: center; border: 1px solid transparent; border-radius: 0.7rem; cursor: pointer; display: inline-flex; font: inherit; font-size: 0.86rem; font-weight: 680; gap: 0.55rem; justify-content: center; min-height: 2.75rem; padding: 0.68rem 1rem; transition: background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease, transform 150ms ease; white-space: nowrap; }
    .button svg, .icon-button svg, .summary-icon svg, .dialog-icon svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.1rem; }
    .button-primary { background: #3156d3; box-shadow: 0 5px 12px rgb(49 86 211 / 16%); color: #fff; }
    .button-primary:hover:not(:disabled) { background: #2749bd; box-shadow: 0 7px 16px rgb(49 86 211 / 23%); transform: translateY(-1px); }
    .button-outline { background: #fff; border-color: #e2e7f0; color: #526078; }
    .button-outline:hover:not(:disabled), .button-quiet:hover:not(:disabled), .secondary:hover:not(:disabled) { background: #f5f7fc; border-color: #d3dbea; color: #263b73; }
    .button-quiet { background: transparent; border-color: #e2e7f0; color: #596780; }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid rgb(71 105 231 / 25%); outline-offset: 2px; }
    .summary-grid { display: grid; gap: 1rem; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .admin-panel-icon { align-items: center; background: #edf2ff; border-radius: 0.75rem; color: #3d5fce; display: inline-flex; flex: 0 0 auto; height: 2.55rem; justify-content: center; width: 2.55rem; }
    .admin-panel-icon svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.2rem; }
    .admin-panel-heading { align-items: center; display: flex; gap: 0.75rem; margin-bottom: 1.1rem; }
    .admin-panel-heading h2 { margin: 0 0 0.25rem; }
    .admin-panel-heading p { color: #8390a4; font-size: 0.76rem; line-height: 1.45; margin: 0; }
    .admin-panel-icon.icon-violet { background: #f2edff; color: #7650c7; }
    .summary-card, .panel { background: #fff; border: 1px solid #e7ebf2; border-radius: 1rem; box-shadow: 0 8px 24px rgb(23 35 61 / 3%); }
    .summary-card { align-items: center; display: flex; gap: 0.9rem; min-width: 0; padding: 1.1rem 1.2rem; }
    .summary-icon, .dialog-icon { align-items: center; border-radius: 0.8rem; display: inline-flex; flex: 0 0 auto; height: 2.7rem; justify-content: center; width: 2.7rem; }
    .summary-icon svg { height: 1.35rem; width: 1.35rem; }
    .icon-blue { background: #edf2ff; color: #3d5fce; }
    .icon-amber { background: #fff5df; color: #b87a08; }
    .icon-green { background: #eaf8f1; color: #21825a; }
    .summary-content { display: grid; gap: 0.12rem; min-width: 0; }
    .summary-label { color: #718098; font-size: 0.78rem; font-weight: 600; }
    .summary-content strong { color: #1b2943; font-size: 1.55rem; font-weight: 750; letter-spacing: -0.04em; line-height: 1.2; }
    .summary-content small { color: #9aa4b5; font-size: 0.72rem; }
    .panel { margin: 0; padding: 1.35rem 1.5rem; }
    .panel h2 { color: #1b2943; font-size: 1.05rem; letter-spacing: -0.02em; margin: 0; }
    .section-heading { align-items: center; margin-bottom: 1rem; }
    .section-heading > div { display: grid; gap: 0.35rem; }
    .helper-text, .section-heading p { color: #738098; font-size: 0.84rem; line-height: 1.5; margin: 0; }
    .count-badge { background: #eff3ff; border-radius: 999px; color: #405ec1; display: inline-flex; font-size: 0.75rem; font-weight: 700; padding: 0.3rem 0.6rem; white-space: nowrap; }
    .balance-empty { padding: 1.2rem 1rem 0.25rem; }
    .empty-icon { align-items: center; background: #f3f5fa; border-radius: 0.8rem; color: #748097; display: inline-flex; height: 2.5rem; justify-content: center; margin-bottom: 0.55rem; width: 2.5rem; }
    .empty-icon svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.2rem; }
    .balance-empty h3 { color: #27354e; font-size: 0.92rem; margin: 0 0 0.35rem; }
    .balance-empty p { color: #738098; font-size: 0.8rem; margin: 0 auto 0.75rem; max-width: 470px; }
    .balance-panel .table-wrap { margin: 0 -1.5rem -1.35rem; }
    table { min-width: 700px; }
    th { background: #fafbfe; color: #758198; font-size: 0.69rem; font-weight: 720; letter-spacing: 0.07em; padding: 0.8rem 1rem; text-transform: uppercase; vertical-align: middle; }
    td { color: #43506a; font-size: 0.82rem; padding: 0.85rem 1rem; vertical-align: middle; }
    tbody tr { transition: background-color 130ms ease; }
    tbody tr:hover { background: #fafbff; }
    td strong { color: #263b73; font-weight: 720; }
    .request-toolbar { background: #f4f6fa; border: 1px solid #edf0f5; border-radius: 0.75rem; display: flex; flex-wrap: wrap; gap: 0.2rem; margin: 0 0 1rem; padding: 0.25rem; width: fit-content; max-width: 100%; }
    .filter-tab { background: transparent; border: 1px solid transparent; border-radius: 0.55rem; color: #748097; cursor: pointer; font-size: 0.78rem; font-weight: 630; min-height: 2rem; padding: 0.38rem 0.62rem; white-space: nowrap; }
    .filter-tab span { color: #9aa4b5; font-size: 0.72rem; margin-left: 0.2rem; }
    .filter-tab.is-selected { background: #fff; border-color: #e7ebf2; box-shadow: 0 1px 3px rgb(23 35 61 / 7%); color: #263b73; }
    .request-toolbar + .table-wrap { margin: 0 -1.5rem -1.35rem; }
    .request-toolbar + .table-wrap table { min-width: 900px; }
    .request-toolbar + .table-wrap td:nth-child(5) { max-width: 230px; overflow-wrap: anywhere; }
    .status { border-radius: 999px; display: inline-flex; font-size: 0.74rem; font-weight: 650; padding: 0.32rem 0.65rem; white-space: nowrap; }
    .status.pending { background: #fff5df; color: #9b6808; }
    .status.approved { background: #eaf8f1; color: #21825a; }
    .status.rejected, .status.cancelled { background: #f1f3f7; color: #697386; }
    .review-note { color: #8591a5; font-size: 0.74rem; line-height: 1.4; max-width: 200px; }
    .secondary, .danger, .approve { border-radius: 0.6rem; font-size: 0.78rem; font-weight: 620; min-height: 2.25rem; padding: 0.45rem 0.65rem; }
    .danger { border-color: #efc7c4; color: #b42318; }
    .approve { background: #eaf8f1; border: 1px solid #d6f0e2; color: #21825a; cursor: pointer; }
    .approve:hover:not(:disabled) { background: #dcf3e6; }
    .actions { align-items: center; }
    .leave-dialog { background: #fff; border: 0; border-radius: 1rem; box-shadow: 0 28px 90px rgb(17 28 50 / 28%); color: inherit; margin: auto; max-height: calc(100dvh - 2rem); max-width: none; overflow: auto; padding: 0; scrollbar-color: #c2cada #fff; scrollbar-width: thin; width: min(680px, calc(100vw - 2rem)); }
    .leave-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .leave-admin-dialog { background: #fff; border: 0; border-radius: 1rem; box-shadow: 0 28px 90px rgb(17 28 50 / 28%); color: inherit; margin: auto; max-height: calc(100dvh - 2rem); max-width: none; overflow: auto; padding: 0; scrollbar-color: #c2cada #fff; scrollbar-width: thin; width: min(900px, calc(100vw - 2rem)); }
    .leave-admin-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .dialog-card { border-radius: inherit; box-shadow: none; padding: 1.5rem; }
    .admin-dialog-card { border-radius: inherit; box-shadow: none; display: grid; gap: 1.1rem; padding: 1.5rem; }
    .admin-dialog-card > .panel { border: 0; box-shadow: none; padding: 0; }
    .admin-dialog-card .admin-panel-heading { margin-bottom: 1rem; }
    .admin-dialog-icon { background: #f2edff; color: #7650c7; }
    .admin-tabs { background: #f4f6fa; border: 1px solid #edf0f5; border-radius: 0.75rem; display: flex; gap: 0.2rem; padding: 0.22rem; width: fit-content; }
    .admin-tabs button { background: transparent; border: 1px solid transparent; border-radius: 0.55rem; color: #748097; cursor: pointer; font-size: 0.8rem; font-weight: 640; min-height: 2.2rem; padding: 0.45rem 0.8rem; }
    .admin-tabs button.is-active { background: #fff; border-color: #e7ebf2; box-shadow: 0 1px 3px rgb(23 35 61 / 7%); color: #263b73; }
    .admin-tabs button span { color: #8994a6; font-size: 0.72rem; margin-left: 0.2rem; }
    .dialog-heading { align-items: flex-start; display: flex; gap: 1rem; justify-content: space-between; margin-bottom: 1.2rem; }
    .dialog-heading > div { align-items: center; display: flex; gap: 0.85rem; }
    .dialog-heading h2 { color: #1b2943; font-size: 1.05rem; margin: 0 0 0.3rem; }
    .dialog-heading p { color: #738098; font-size: 0.82rem; line-height: 1.45; margin: 0; }
    .dialog-icon { background: #edf2ff; color: #3d5fce; }
    .icon-button { align-items: center; background: #f5f7fb; border: 1px solid #e7ebf2; border-radius: 0.65rem; color: #64728a; cursor: pointer; display: inline-flex; flex: 0 0 auto; height: 2.4rem; justify-content: center; padding: 0; width: 2.4rem; }
    .icon-button:hover { background: #edf1f8; color: #263b73; }
    .request-form, .admin-form { gap: 0.7rem 1rem; grid-template-columns: minmax(135px, 190px) minmax(180px, 1fr); max-width: none; }
    input, select, textarea { border-color: #dce3ed; border-radius: 0.65rem; min-height: 2.7rem; padding: 0.62rem 0.75rem; transition: border-color 150ms ease, box-shadow 150ms ease; }
    input:focus, select:focus, textarea:focus { border-color: #8299ef; box-shadow: 0 0 0 3px rgb(71 105 231 / 10%); outline: 0; }
    label { color: #526078; font-size: 0.82rem; font-weight: 620; }
    textarea { min-height: 5.5rem; }
    .day-preview { align-items: center; background: #f7f8fc; border: 1px solid #eef1f6; border-radius: 0.65rem; display: flex; gap: 0.35rem; min-height: 2.6rem; padding: 0.55rem 0.75rem; }
    .day-preview strong { color: #3658c5; }
    .dialog-actions { display: flex; flex-wrap: wrap; gap: 0.55rem; grid-column: 2; }
    .dialog-actions .button { min-height: 2.55rem; }
    .dialog-actions .button-quiet { background: #fff; border-color: #e2e7f0; color: #596780; }
    .balance-empty .button { min-height: 2.45rem; }
    .request-form .day-preview { grid-column: 2; }
    .request-form .dialog-actions { grid-column: 2; }
    .admin-form button { border-radius: 0.65rem; font-size: 0.84rem; font-weight: 650; min-height: 2.55rem; padding: 0.58rem 0.85rem; }
    .admin-form .secondary { background: #fff; border-color: #dce1eb; color: #526078; }
    .checkbox-label { background: #f8f9fc; border: 1px solid #edf0f5; border-radius: 0.65rem; min-height: 2.7rem; padding: 0.55rem 0.75rem; }
    .managed-row { border-color: #edf0f5; padding: 0.8rem 0; }
    .type-copy { display: grid; flex: 1 1 180px; gap: 0.2rem; min-width: 0; }
    .type-copy strong { color: #26324b; font-size: 0.82rem; }
    .type-copy small { color: #8390a4; font-size: 0.72rem; }
    .type-status { background: #eaf8f1; border-radius: 999px; color: #21825a; font-size: 0.7rem; font-weight: 650; padding: 0.25rem 0.55rem; }
    .type-status.is-inactive { background: #f1f3f7; color: #697386; }
    .calendar-controls button { border-radius: 0.6rem; color: #526078; font-size: 1.1rem; height: 2.35rem; min-width: 2.35rem; }
    .calendar-controls { align-items: center; flex-direction: row; flex: 0 0 auto; white-space: nowrap; }
    .calendar-grid { border: 1px solid #edf0f5; border-radius: 0.8rem; gap: 1px; overflow: auto; }
    .weekday { background: #fafbfe; color: #758198; font-size: 0.68rem; font-weight: 720; letter-spacing: 0.06em; padding: 0.7rem 0.4rem; text-transform: uppercase; }
    .calendar-cell { background: #fff; min-height: 112px; padding: 0.5rem; }
    .calendar-cell.outside { background: #f8f9fc; }
    .calendar-cell > strong { align-items: center; background: #f4f6fa; border-radius: 999px; color: #526078; display: inline-flex; height: 1.65rem; justify-content: center; margin-bottom: 0.35rem; width: 1.65rem; }
    .calendar-event { background: #eff3ff; border: 1px solid #e2e9ff; border-radius: 0.45rem; color: #405ec1; font-size: 0.67rem; line-height: 1.35; padding: 0.25rem 0.35rem; }
    .notice { border-radius: 0.7rem; margin: 0; padding: 0.85rem 1rem; }
    .notice.error { background: #fff1f0; border: 1px solid #fee4e2; color: #b42318; }
    .empty-state { color: #738098; line-height: 1.5; padding: 2rem 1rem; text-align: center; }
    @media (max-width: 780px) {
      .summary-grid { grid-template-columns: 1fr; }
      .summary-card { padding: 0.9rem 1rem; }
      .page-heading { align-items: flex-start; flex-direction: column; }
      .heading-actions { width: 100%; }
      .balance-panel .table-wrap, .request-toolbar + .table-wrap { margin-left: -1rem; margin-right: -1rem; }
      .request-toolbar { overflow-x: auto; width: 100%; }
      .filter-tab { flex: 0 0 auto; }
      .calendar-grid { grid-template-columns: repeat(7, minmax(92px, 1fr)); }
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
  @ViewChild('requestDialog') private requestDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('adminDialog') private adminDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(LeavesApiService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('leave.manage');
  readonly weekdays = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

  readonly types = signal<LeaveType[]>([]);
  readonly balances = signal<LeaveBalance[]>([]);
  readonly employees = signal<LeaveEmployee[]>([]);
  readonly requests = signal<LeaveRequest[]>([]);
  readonly calendarRequests = signal<LeaveRequest[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly editingType = signal<LeaveType | null>(null);
  readonly calendarYear = signal(new Date().getFullYear());
  readonly calendarMonth = signal(new Date().getMonth() + 1);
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
      validators: [Validators.required, Validators.min(0), Validators.max(366)],
    }),
  });
  readonly typeForm = new FormGroup({
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
    description: new FormControl('', { nonNullable: true }),
    isPaid: new FormControl(true, { nonNullable: true }),
    tracksBalance: new FormControl(true, { nonNullable: true }),
  });

  ngOnInit(): void {
    this.load();
  }

  openRequestDialog(): void {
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
    forkJoin({
      types: this.api.listTypes(),
      balances: manager
        ? this.api.listBalances(this.selectedYear())
        : this.api.myBalances(this.selectedYear()),
      requests: manager ? this.api.listRequests() : this.api.myRequests(),
      employees: manager ? this.api.listEmployees() : of([] as LeaveEmployee[]),
      calendar: this.api.calendar(this.calendarYear(), this.calendarMonth()),
    }).subscribe({
      next: (result) => {
        this.types.set(result.types);
        this.balances.set(result.balances);
        this.requests.set(result.requests);
        this.employees.set(result.employees);
        this.calendarRequests.set(result.calendar);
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

  previewDays(): number {
    const { startDate, endDate } = this.requestForm.getRawValue();
    if (!startDate || !endDate || endDate < startDate) return 0;
    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    let days = 0;
    for (let date = start; date <= end; date = new Date(date.getTime() + 86400000)) {
      const weekday = date.getUTCDay();
      if (weekday !== 0 && weekday !== 6) days += 1;
    }
    return days;
  }

  submitRequest(): void {
    if (this.requestForm.invalid || this.saving()) {
      this.requestForm.markAllAsTouched();
      return;
    }
    this.run(
      this.api.createRequest(this.requestForm.getRawValue()),
      'La demande n’a pas pu être envoyée. Vérifiez les dates, le solde et le profil employé.',
      () => {
        this.requestForm.reset();
        this.closeRequestDialog();
      },
    );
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

  saveType(): void {
    if (this.typeForm.invalid || this.saving()) {
      this.typeForm.markAllAsTouched();
      return;
    }
    const editing = this.editingType();
    const { code, ...values } = this.typeForm.getRawValue();
    const request = editing
      ? this.api.updateType(editing.id, {
          name: values.name,
          description: values.description,
          isPaid: values.isPaid,
        })
      : this.api.createType({ code, ...values });
    this.run(request, 'Le type de congé n’a pas pu être enregistré.', () => {
      this.cancelTypeEdit();
    });
  }

  editType(type: LeaveType): void {
    this.editingType.set(type);
    this.typeForm.reset({
      code: type.code,
      name: type.name,
      description: type.description ?? '',
      isPaid: type.isPaid,
      tracksBalance: type.tracksBalance,
    });
  }

  cancelTypeEdit(): void {
    this.editingType.set(null);
    this.typeForm.reset({
      code: '',
      name: '',
      description: '',
      isPaid: true,
      tracksBalance: true,
    });
  }

  setTypeActive(type: LeaveType, isActive: boolean): void {
    this.run(
      this.api.updateType(type.id, {
        name: type.name,
        description: type.description ?? '',
        isPaid: type.isPaid,
        isActive,
      }),
      'Impossible de modifier l’état du type de congé.',
    );
  }

  deleteType(type: LeaveType): void {
    if (!window.confirm(`Supprimer le type de congé « ${type.name} » ?`)) return;
    this.run(
      this.api.deleteType(type.id),
      'Ce type ne peut pas être supprimé car il est déjà utilisé. Désactivez-le plutôt.',
    );
  }

  decide(request: LeaveRequest, decision: 'APPROVE' | 'REJECT'): void {
    const action = decision === 'APPROVE' ? 'approuver' : 'refuser';
    if (!window.confirm(`Confirmer : ${action} cette demande de congé ?`)) return;
    this.run(
      this.api.decideRequest(request.id, decision),
      'La décision a échoué. Vérifiez le solde et assurez-vous que la demande est encore en attente.',
    );
  }

  cancelRequest(request: LeaveRequest): void {
    if (!window.confirm('Annuler cette demande de congé ?')) return;
    this.run(
      this.api.cancelRequest(request.id),
      'La demande ne peut pas être annulée.',
    );
  }

  changeMonth(offset: number): void {
    const date = new Date(
      Date.UTC(this.calendarYear(), this.calendarMonth() - 1 + offset, 1),
    );
    this.calendarYear.set(date.getUTCFullYear());
    this.calendarMonth.set(date.getUTCMonth() + 1);
    this.loadCalendar();
  }

  calendarLabel(): string {
    return new Intl.DateTimeFormat('fr-FR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(this.calendarYear(), this.calendarMonth() - 1, 1)));
  }

  calendarCells(): CalendarCell[] {
    const year = this.calendarYear();
    const month = this.calendarMonth();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
    const cells: CalendarCell[] = Array.from({ length: firstWeekday }, () => ({
      day: null,
      date: null,
    }));
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({
        day,
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      });
    }
    while (cells.length % 7 !== 0) cells.push({ day: null, date: null });
    return cells;
  }

  requestsForDate(date: string | null): LeaveRequest[] {
    if (!date) return [];
    return this.calendarRequests().filter(
      (request) => request.startDate.slice(0, 10) <= date && request.endDate.slice(0, 10) >= date,
    );
  }

  employeeName(employee?: LeaveEmployee): string {
    return employee
      ? `${employee.firstName} ${employee.lastName} (${employee.employeeNumber})`
      : 'Mon compte';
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

  private loadCalendar(): void {
    this.api.calendar(this.calendarYear(), this.calendarMonth()).subscribe({
      next: (requests) => this.calendarRequests.set(requests),
      error: () => this.error.set('Impossible de charger le calendrier des congés.'),
    });
  }

  private run(
    request: Observable<unknown>,
    errorMessage: string,
    onSuccess?: () => void,
  ): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    request.subscribe({
      next: () => {
        onSuccess?.();
        this.load();
      },
      error: () => {
        this.error.set(errorMessage);
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }
}
