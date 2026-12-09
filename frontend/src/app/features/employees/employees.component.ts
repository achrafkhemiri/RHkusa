import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  ContractPayload,
  EmployeeRecord,
  EmployeeStatus,
  EmployeesApiService,
  EmploymentContract,
  EmploymentContractStatus,
} from '../../core/employees/employees-api.service';
import { OrganizationApiService, Position } from '../../core/organization/organization-api.service';
import { ManagedUser, UsersApiService } from '../../core/users/users-api.service';

@Component({
  selector: 'app-employees',
  imports: [ReactiveFormsModule],
  template: `
    <section class="employees-page">
      <header class="page-heading">
        <div class="heading-copy">
          <p class="eyebrow"><span></span> Espace RH <span class="eyebrow-divider">/</span> Administration</p>
          <h1>Gestion des employés</h1>
          <p class="page-description">Centralisez les profils, contrats et documents de vos collaborateurs.</p>
        </div>
        <div class="heading-actions">
          @if (isManager()) {
            <button class="button button-primary" type="button" (click)="newEmployee()" aria-controls="employee-editor" [disabled]="loading()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              Nouvelle fiche
            </button>
          }
          <button class="button button-outline" type="button" (click)="load()" [disabled]="loading()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.8-3L4 10m0-5v5h5m-5 3a8 8 0 0 0 14.8 3L20 14m0 5v-5h-5" /></svg>
            Actualiser
          </button>
        </div>
      </header>

      @if (isManager()) {
      <section class="summary-grid" aria-label="Résumé des employés">
        <article class="summary-card">
          <span class="summary-icon icon-blue" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="7" r="3.5"/><path d="M17 4.2a3.5 3.5 0 0 1 0 6.8M20 20v-1.5a3.5 3.5 0 0 0-2.6-3.4"/></svg></span>
          <div class="summary-content"><span class="summary-label">Effectif total</span><strong>{{ loading() ? '—' : employees().length }}</strong><small>Collaborateurs enregistrés</small></div>
        </article>
        <article class="summary-card">
          <span class="summary-icon icon-green" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.2 4.2L19 7"/><circle cx="12" cy="12" r="9"/></svg></span>
          <div class="summary-content"><span class="summary-label">Employés actifs</span><strong>{{ loading() ? '—' : activeCount() }}</strong><small>Fiches actuellement actives</small></div>
        </article>
        <article class="summary-card">
          <span class="summary-icon icon-violet" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 19.5h16M6 16V9m6 7V4m6 12v-5"/></svg></span>
          <div class="summary-content"><span class="summary-label">Fiches inactives</span><strong>{{ loading() ? '—' : inactiveCount() }}</strong><small>Profils hors effectif actif</small></div>
        </article>
      </section>
      }

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }
    @if (success()) {
      <p class="notice success" role="status">{{ success() }}</p>
    }

    @if (loading() && (!isManager() || !selectedEmployee())) {
      <p class="empty-state">Chargement des dossiers employés...</p>
    } @else {
      @if (isManager()) {
        <dialog #employeeDialog class="employee-dialog" aria-labelledby="employee-dialog-title" (click)="onEmployeeDialogBackdropClick($event)">
        <section class="panel editor-card dialog-card" id="employee-editor">
          <div class="section-title">
            <div>
              <h2 id="employee-dialog-title">{{ editingEmployeeId() ? 'Modifier le profil' : 'Créer une fiche employé' }}</h2>
              <p class="helper-text">
                La suppression définitive est réservée aux fiches sans documents, contrats ni
                congés. Les autres fiches peuvent être désactivées.
              </p>
            </div>
            <button class="modal-close" type="button" (click)="closeEmployeeDialog()" aria-label="Fermer la fenêtre">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>

          <form class="employee-form" [formGroup]="employeeForm" (ngSubmit)="saveEmployee()">
            <label for="employee-number">Matricule</label>
            <input id="employee-number" formControlName="employeeNumber" />
            <label for="employee-first-name">Prénom</label>
            <input id="employee-first-name" formControlName="firstName" />
            <label for="employee-last-name">Nom</label>
            <input id="employee-last-name" formControlName="lastName" />
            <label for="employee-email">Email professionnel</label>
            <input id="employee-email" type="email" formControlName="email" />
            <label for="employee-phone">Téléphone</label>
            <input id="employee-phone" type="tel" formControlName="phone" />
            <label for="employee-address">Adresse</label>
            <input id="employee-address" formControlName="address" />
            <label for="employee-hired-at">Date d’embauche</label>
            <input id="employee-hired-at" type="date" formControlName="hiredAt" />
            <label for="employee-user">Compte utilisateur</label>
            <select id="employee-user" formControlName="userId">
              <option value="">Aucun compte associé</option>
              @for (user of availableUsers(); track user.id) {
                <option [value]="user.id">{{ user.email }}</option>
              }
            </select>
            <label for="employee-position">Poste</label>
            <select id="employee-position" formControlName="positionId">
              <option value="">Aucun poste</option>
              @for (position of positions(); track position.id) {
                <option [value]="position.id">
                  {{ position.title }} — {{ position.department.name }}
                </option>
              }
            </select>
            @if (editingEmployeeId()) {
              <label for="employee-status">Statut</label>
              <select id="employee-status" formControlName="status">
                <option value="ACTIVE">Actif</option>
                <option value="INACTIVE">Inactif</option>
              </select>
            }
            <div class="form-actions">
              <button type="submit" [disabled]="employeeForm.invalid || saving()">
                {{
                  saving()
                    ? 'Enregistrement...'
                    : editingEmployeeId()
                      ? 'Enregistrer'
                      : 'Créer la fiche'
                }}
              </button>
              <button class="secondary" type="button" (click)="closeEmployeeDialog()">
                Annuler
              </button>
              @if (editingEmployeeId()) {
                <button
                  class="danger"
                  type="button"
                  (click)="deleteEmployee()"
                  [disabled]="saving()"
                >
                  Supprimer la fiche
                </button>
              }
            </div>
          </form>
        </section>
        </dialog>

        <section class="panel directory-card" id="employee-directory">
          <header class="directory-heading">
            <div><div class="directory-title-line"><h2>Annuaire des employés</h2><span class="count-badge">{{ employees().length }}</span></div><p>Recherchez et gérez les dossiers de votre équipe.</p></div>
          </header>
          <div class="directory-toolbar">
            <label class="search-field">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg>
              <input type="search" [value]="search()" (input)="onSearch($event)" placeholder="Rechercher par nom, matricule, poste ou e-mail" aria-label="Rechercher les employés" />
            </label>
            <div class="filter-tabs" role="group" aria-label="Filtrer par statut">
              <button type="button" class="filter-tab" [class.is-selected]="statusFilter() === 'ALL'" [attr.aria-pressed]="statusFilter() === 'ALL'" (click)="setStatusFilter('ALL')">Tous <span>{{ employees().length }}</span></button>
              <button type="button" class="filter-tab" [class.is-selected]="statusFilter() === 'ACTIVE'" [attr.aria-pressed]="statusFilter() === 'ACTIVE'" (click)="setStatusFilter('ACTIVE')">Actifs <span>{{ activeCount() }}</span></button>
              <button type="button" class="filter-tab" [class.is-selected]="statusFilter() === 'INACTIVE'" [attr.aria-pressed]="statusFilter() === 'INACTIVE'" (click)="setStatusFilter('INACTIVE')">Inactifs <span>{{ inactiveCount() }}</span></button>
            </div>
          </div>
          @if (employees().length === 0) {
            <div class="empty-state"><h3>Aucun employé enregistré</h3><p>Les nouvelles fiches apparaîtront ici après leur création.</p></div>
          } @else if (filteredEmployees().length === 0) {
            <div class="empty-state"><h3>Aucun résultat</h3><p>Essayez un autre terme ou réinitialisez les filtres.</p><button class="button button-quiet" type="button" (click)="clearFilters()">Effacer les filtres</button></div>
          } @else {
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Nom</th>
                    <th>Matricule</th>
                    <th>Poste</th>
                    <th>Compte</th>
                    <th>Statut</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  @for (employee of filteredEmployees(); track employee.id) {
                    <tr>
                      <td><div class="employee-identity"><span class="avatar" aria-hidden="true">{{ initials(employee.firstName, employee.lastName) }}</span><span class="employee-copy"><strong>{{ employee.firstName }} {{ employee.lastName }}</strong><small>{{ employee.email || 'E-mail non renseigné' }}</small></span></div></td>
                      <td>{{ employee.employeeNumber }}</td>
                      <td>{{ employee.position?.title ?? 'Non affecté' }}</td>
                      <td>{{ employee.user?.email ?? 'Non associé' }}</td>
                      <td>
                        <span [class]="statusClass(employee.status)">{{
                          statusLabel(employee.status)
                        }}</span>
                      </td>
                      <td class="actions">
                        <button
                          class="secondary"
                          type="button"
                          (click)="selectEmployee(employee.id)"
                        >
                          Dossier
                        </button>
                        <button class="secondary" type="button" (click)="editEmployee(employee)">
                          Modifier
                        </button>
                        @if (employee.status === 'ACTIVE') {
                          <button
                            class="danger"
                            type="button"
                            (click)="deactivateEmployee(employee)"
                            [disabled]="saving()"
                          >
                            Désactiver
                          </button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <footer class="directory-footer">Affichage de {{ filteredEmployees().length }} sur {{ employees().length }} employé{{ employees().length === 1 ? '' : 's' }}</footer>
          }
        </section>
      }

      @if (selectedEmployee(); as employee) {
        <dialog #profileDialog class="profile-dialog" [class.is-inline]="!isManager()" [open]="!isManager()" aria-labelledby="profile-dialog-title" (close)="onProfileDialogClosed()" (click)="onProfileDialogBackdropClick($event)">
        <section class="profile-workspace" id="employee-dossier">
          <header class="profile-header">
            <div class="profile-heading-copy">
              <p class="profile-eyebrow">DOSSIER COLLABORATEUR</p>
              <h2 id="profile-dialog-title">{{ employee.firstName }} {{ employee.lastName }}</h2>
              <p>{{ employee.employeeNumber }} <span>·</span> {{ employee.position?.title ?? 'Poste non affecté' }}</p>
            </div>
            <div class="profile-header-actions">
              <span [class]="statusClass(employee.status)">{{ statusLabel(employee.status) }}</span>
              @if (isManager()) {
                <button class="modal-close" type="button" (click)="closeEmployeeDossier()" aria-label="Fermer le dossier">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              }
            </div>
          </header>

          <nav class="profile-tabs" role="tablist" aria-label="Rubriques du dossier employé">
            <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'overview'" [class.is-active]="profileTab() === 'overview'" (click)="setProfileTab('overview')">Profil</button>
            <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'contracts'" [class.is-active]="profileTab() === 'contracts'" (click)="setProfileTab('contracts')">Contrats <span>{{ employee.contracts?.length ?? 0 }}</span></button>
            <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'documents'" [class.is-active]="profileTab() === 'documents'" (click)="setProfileTab('documents')">Documents <span>{{ employee.documents?.length ?? 0 }}</span></button>
            <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'history'" [class.is-active]="profileTab() === 'history'" (click)="setProfileTab('history')">Historique</button>
          </nav>

          @if (profileTab() === 'overview') {
        <section class="panel profile-panel" role="tabpanel">
          <dl class="profile-grid">
            <div>
              <dt>Email professionnel</dt>
              <dd>{{ employee.email || '—' }}</dd>
            </div>
            <div>
              <dt>Téléphone</dt>
              <dd>{{ employee.phone || '—' }}</dd>
            </div>
            <div>
              <dt>Adresse</dt>
              <dd>{{ employee.address || '—' }}</dd>
            </div>
            <div>
              <dt>Date d’embauche</dt>
              <dd>{{ displayDate(employee.hiredAt) }}</dd>
            </div>
            @if (isManager()) {
              <div>
                <dt>Compte associé</dt>
                <dd>{{ employee.user?.email || 'Aucun' }}</dd>
              </div>
            }
          </dl>
        </section>
          }

          @if (profileTab() === 'contracts') {
        <section class="panel" role="tabpanel">
          <div class="section-title">
            <div>
              <h2>Contrats</h2>
              <p class="helper-text">Les informations salariales sont gérées dans la phase Paie.</p>
            </div>
          </div>

          @if (isManager()) {
            <form class="contract-form" [formGroup]="contractForm" (ngSubmit)="saveContract()">
              <label for="contract-reference">Référence</label>
              <input id="contract-reference" formControlName="reference" />
              <label for="contract-type">Type</label>
              <select id="contract-type" formControlName="contractType">
                <option value="CDI">CDI</option>
                <option value="CDD">CDD</option>
                <option value="INTERNSHIP">Stage</option>
                <option value="FREELANCE">Freelance</option>
                <option value="OTHER">Autre</option>
              </select>
              <label for="contract-start">Date de début</label>
              <input id="contract-start" type="date" formControlName="startDate" />
              <label for="contract-end">Date de fin (facultative)</label>
              <input id="contract-end" type="date" formControlName="endDate" />
              <label for="contract-trial">Fin de période d’essai</label>
              <input id="contract-trial" type="date" formControlName="trialPeriodEnd" />
              <label for="contract-hours">Heures hebdomadaires</label>
              <input
                id="contract-hours"
                type="number"
                min="0"
                max="168"
                formControlName="weeklyHours"
              />
              <label for="contract-status">Statut</label>
              <select id="contract-status" formControlName="status">
                <option value="DRAFT">Brouillon</option>
                <option value="ACTIVE">Actif</option>
                <option value="COMPLETED">Terminé</option>
                <option value="TERMINATED">Résilié</option>
              </select>
              <label for="contract-notes">Notes</label>
              <textarea id="contract-notes" rows="2" formControlName="notes"></textarea>
              <div class="form-actions">
                <button type="submit" [disabled]="contractForm.invalid || saving()">
                  {{ editingContractId() ? 'Enregistrer le contrat' : 'Ajouter le contrat' }}
                </button>
                @if (editingContractId()) {
                  <button class="secondary" type="button" (click)="resetContractForm()">
                    Annuler
                  </button>
                }
              </div>
            </form>
          }

          @if (!employee.contracts?.length) {
            <p class="empty-state">Aucun contrat enregistré.</p>
          } @else {
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Référence</th>
                    <th>Type</th>
                    <th>Période</th>
                    <th>Heures/semaine</th>
                    <th>Statut</th>
                    @if (isManager()) {
                      <th>Actions</th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (contract of employee.contracts; track contract.id) {
                    <tr>
                      <td>{{ contract.reference }}</td>
                      <td>{{ contract.contractType }}</td>
                      <td>
                        {{ displayDate(contract.startDate) }} — {{ displayDate(contract.endDate) }}
                      </td>
                      <td>{{ contract.weeklyHours ?? '—' }}</td>
                      <td>{{ contractStatusLabel(contract.status) }}</td>
                      @if (isManager()) {
                        <td class="actions">
                          <button class="secondary" type="button" (click)="editContract(contract)">
                            Modifier
                          </button>
                          <button class="danger" type="button" (click)="deleteContract(contract)">
                            Supprimer
                          </button>
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </section>
          }

          @if (profileTab() === 'documents') {
        <section class="panel" role="tabpanel">
          <div class="section-title">
            <div>
              <h2>Documents</h2>
              <p class="helper-text">
                PDF, JPEG, PNG ou DOCX, 10 Mo maximum. Les fichiers sont privés.
              </p>
            </div>
          </div>
          @if (isManager()) {
            <div class="upload-row">
              <input
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,.docx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                (change)="selectFile($event)"
                aria-label="Choisir un document employé"
              />
              <button
                type="button"
                (click)="uploadDocument()"
                [disabled]="!selectedFile() || saving()"
              >
                Ajouter le document
              </button>
            </div>
          }
          @if (!employee.documents?.length) {
            <p class="empty-state">Aucun document enregistré.</p>
          } @else {
            @for (document of employee.documents; track document.id) {
              <div class="managed-row">
                <span
                  >{{ document.originalName }}
                  <small
                    >({{ formatBytes(document.sizeBytes) }} ·
                    {{ displayDate(document.createdAt) }})</small
                  ></span
                >
                <button
                  class="secondary"
                  type="button"
                  (click)="downloadDocument(document.id, document.originalName)"
                >
                  Télécharger
                </button>
                @if (isManager()) {
                  <button class="danger" type="button" (click)="deleteDocument(document.id)">
                    Supprimer
                  </button>
                }
              </div>
            }
          }
        </section>
          }

          @if (profileTab() === 'history') {
        <section class="panel" role="tabpanel">
          <h2>Historique professionnel</h2>
          @if (!employee.history?.length) {
            <p class="empty-state">Aucun événement enregistré.</p>
          } @else {
            <div class="history-list">
              @for (event of employee.history; track event.id) {
                <article class="history-item">
                  <strong>{{ event.description }}</strong>
                  <span
                    >{{ displayDateTime(event.createdAt) }} ·
                    {{ event.actor?.email || 'Système' }}</span
                  >
                </article>
              }
            </div>
          }
        </section>
          }
        </section>
        </dialog>
      } @else if (!isManager() && !loading()) {
        <section class="panel">
          <p class="empty-state">Aucun profil employé n’est associé à ce compte.</p>
        </section>
      }
    }
    </section>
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
    .employee-form,
    .contract-form {
      align-items: center;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(150px, 210px) minmax(180px, 1fr);
      max-width: 820px;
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
    button {
      border-radius: 0.45rem;
      cursor: pointer;
      font: inherit;
      padding: 0.55rem 0.75rem;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }
    .form-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      grid-column: 2;
    }
    .form-actions button,
    .upload-row button {
      background: #3658d4;
      border: 1px solid #3658d4;
      color: #fff;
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
    .table-wrap {
      overflow-x: auto;
    }
    table {
      border-collapse: collapse;
      min-width: 720px;
      width: 100%;
    }
    th,
    td {
      border-bottom: 1px solid #edf0f5;
      padding: 0.7rem 0.55rem;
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
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .status {
      border-radius: 999px;
      display: inline-block;
      font-size: 0.75rem;
      padding: 0.25rem 0.55rem;
      white-space: nowrap;
    }
    .active {
      background: #e5f7ed;
      color: #167347;
    }
    .inactive {
      background: #f2f3f6;
      color: #697386;
    }
    .profile-grid {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      margin: 1rem 0 0;
    }
    .profile-grid dt {
      color: #6b7488;
      font-size: 0.8rem;
    }
    .profile-grid dd {
      color: #26324b;
      margin: 0.25rem 0 0;
      overflow-wrap: anywhere;
    }
    .upload-row {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 0.65rem;
      margin: 1rem 0;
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
      overflow-wrap: anywhere;
    }
    .managed-row small {
      color: #78839a;
    }
    .history-list {
      border-left: 2px solid #d2d9ec;
      margin-left: 0.4rem;
      padding-left: 1rem;
    }
    .history-item {
      border-bottom: 1px solid #edf0f5;
      display: grid;
      gap: 0.3rem;
      padding: 0.75rem 0;
    }
    .history-item span {
      color: #6b7488;
      font-size: 0.82rem;
    }
    .empty-state {
      padding: 0.75rem 0;
    }
    @media (max-width: 650px) {
      .employee-form,
      .contract-form {
        grid-template-columns: 1fr;
      }
      .form-actions {
        grid-column: 1;
      }
      .page-heading {
        align-items: flex-start;
      }
      .panel {
        padding: 0.9rem;
      }
    }
    :host {
      color: #17233d;
      display: block;
      min-width: 0;
    }
    .employees-page {
      display: grid;
      gap: 1.25rem;
      width: 100%;
    }
    .page-heading {
      align-items: flex-end;
      gap: 1.5rem;
      margin: 0 0 0.25rem;
    }
    .heading-copy { min-width: 0; }
    .eyebrow {
      align-items: center;
      color: #64728a;
      display: flex;
      font-size: 0.7rem;
      font-weight: 750;
      gap: 0.55rem;
      letter-spacing: 0.11em;
      margin: 0 0 0.6rem;
      text-transform: uppercase;
    }
    .eyebrow > span:first-child {
      background: #4769e7;
      border-radius: 50%;
      height: 0.45rem;
      width: 0.45rem;
    }
    .eyebrow-divider { color: #b3bdcc; font-weight: 500; }
    .page-heading h1 {
      color: #17233d;
      font-size: clamp(1.7rem, 2vw, 2.2rem);
      font-weight: 750;
      letter-spacing: -0.045em;
      line-height: 1.12;
      margin: 0 0 0.55rem;
    }
    .page-description,
    .directory-heading p,
    .helper-text,
    .empty-state { color: #738098; }
    .page-description { font-size: 0.92rem; line-height: 1.55; margin: 0; }
    .heading-actions { align-items: center; display: flex; flex-wrap: wrap; gap: 0.6rem; }
    .button {
      align-items: center;
      border: 1px solid transparent;
      border-radius: 0.7rem;
      cursor: pointer;
      display: inline-flex;
      font: inherit;
      font-size: 0.86rem;
      font-weight: 680;
      gap: 0.55rem;
      justify-content: center;
      min-height: 2.75rem;
      padding: 0.68rem 1rem;
      transition: background-color 150ms ease, border-color 150ms ease, box-shadow 150ms ease, transform 150ms ease;
      white-space: nowrap;
    }
    .button svg,
    .search-field svg,
    .summary-icon svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.1rem; }
    .button-primary { background: #3156d3; box-shadow: 0 5px 12px rgb(49 86 211 / 16%); color: #fff; }
    .button-primary:hover:not(:disabled) { background: #2749bd; box-shadow: 0 7px 16px rgb(49 86 211 / 23%); transform: translateY(-1px); }
    .button-outline { background: #fff; border-color: #e2e7f0; color: #526078; }
    .button-outline:hover:not(:disabled), .button-quiet:hover:not(:disabled) { background: #f5f7fc; border-color: #d3dbea; color: #263b73; }
    .button-quiet { background: transparent; border-color: #e2e7f0; color: #596780; }
    .button:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid rgb(71 105 231 / 25%); outline-offset: 2px; }
    .summary-grid { display: grid; gap: 1rem; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .summary-card, .panel { background: #fff; border: 1px solid #e7ebf2; border-radius: 1rem; box-shadow: 0 8px 24px rgb(23 35 61 / 3%); }
    .summary-card { align-items: center; display: flex; gap: 0.9rem; min-width: 0; padding: 1.1rem 1.2rem; }
    .summary-icon { align-items: center; border-radius: 0.8rem; display: inline-flex; flex: 0 0 auto; height: 2.7rem; justify-content: center; width: 2.7rem; }
    .summary-icon svg { height: 1.35rem; width: 1.35rem; }
    .icon-blue { background: #edf2ff; color: #3d5fce; }
    .icon-green { background: #eaf8f1; color: #21825a; }
    .icon-violet { background: #f2edff; color: #7650c7; }
    .summary-content { display: grid; gap: 0.12rem; min-width: 0; }
    .summary-label { color: #718098; font-size: 0.78rem; font-weight: 600; }
    .summary-content strong { color: #1b2943; font-size: 1.55rem; font-weight: 750; letter-spacing: -0.04em; line-height: 1.2; }
    .summary-content small { color: #9aa4b5; font-size: 0.72rem; }
    .panel { margin: 0; padding: 1.35rem 1.5rem; }
    .employee-dialog {
      background: #fff;
      border: 0;
      border-radius: 1rem;
      color: inherit;
      margin: auto;
      max-height: calc(100dvh - 2rem);
      max-width: none;
      overflow-x: hidden;
      overflow-y: auto;
      padding: 0;
      scrollbar-color: #c2cada #fff;
      scrollbar-width: thin;
      width: min(760px, calc(100vw - 2rem));
    }
    .employee-dialog::-webkit-scrollbar { width: 0.65rem; }
    .employee-dialog::-webkit-scrollbar-track { background: #fff; border-radius: 999px; }
    .employee-dialog::-webkit-scrollbar-thumb { background: #c2cada; border: 2px solid #fff; border-radius: 999px; }
    .employee-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .profile-dialog {
      background: #fff;
      border: 0;
      border-radius: 1rem;
      box-shadow: 0 28px 90px rgb(17 28 50 / 28%);
      color: inherit;
      margin: auto;
      max-height: calc(100dvh - 2rem);
      max-width: none;
      overflow-x: hidden;
      overflow-y: auto;
      padding: 0;
      scrollbar-color: #c2cada #fff;
      scrollbar-width: thin;
      width: min(1040px, calc(100vw - 2rem));
    }
    .profile-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .profile-dialog.is-inline {
      background: transparent;
      border: 0;
      border-radius: 0;
      box-shadow: none;
      display: block;
      margin: 0;
      max-height: none;
      overflow: visible;
      padding: 0;
      position: static;
      width: auto;
    }
    .profile-dialog.is-inline::backdrop { display: none; }
    .dialog-card { border-radius: inherit; box-shadow: 0 28px 90px rgb(17 28 50 / 28%); padding: 1.5rem; }
    .modal-close { align-items: center; background: #f5f7fb; border: 1px solid #e7ebf2; border-radius: 0.65rem; color: #64728a; display: inline-flex; flex: 0 0 auto; height: 2.4rem; justify-content: center; padding: 0; width: 2.4rem; }
    .modal-close:hover { background: #edf1f8; color: #263b73; }
    .modal-close svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-width: 1.8; width: 1.1rem; }
    .panel h2 { color: #1b2943; font-size: 1.05rem; letter-spacing: -0.02em; margin: 0; }
    .section-title { align-items: flex-start; margin-bottom: 1.25rem; }
    .section-title > div { display: grid; gap: 0.35rem; }
    .helper-text { font-size: 0.85rem; line-height: 1.5; margin: 0; max-width: 760px; }
    .employee-form, .contract-form { align-items: center; gap: 0.7rem 1rem; grid-template-columns: minmax(135px, 190px) minmax(180px, 1fr); max-width: 900px; }
    input, select, textarea { border-color: #dce3ed; border-radius: 0.65rem; min-height: 2.7rem; padding: 0.62rem 0.75rem; transition: border-color 150ms ease, box-shadow 150ms ease; }
    input:focus, select:focus, textarea:focus { border-color: #8299ef; box-shadow: 0 0 0 3px rgb(71 105 231 / 10%); outline: 0; }
    label { color: #526078; font-size: 0.82rem; font-weight: 620; }
    .form-actions button, .upload-row button { border-radius: 0.65rem; font-size: 0.84rem; font-weight: 650; min-height: 2.55rem; padding: 0.58rem 0.85rem; }
    .form-actions .secondary { background: #fff; border-color: #dce1eb; color: #526078; }
    .secondary, .danger { border-radius: 0.6rem; font-size: 0.78rem; font-weight: 620; min-height: 2.25rem; padding: 0.45rem 0.65rem; }
    .directory-heading { align-items: center; display: flex; justify-content: space-between; }
    .directory-title-line { align-items: center; display: flex; gap: 0.65rem; }
    .directory-heading p { font-size: 0.84rem; line-height: 1.5; margin: 0.35rem 0 0; }
    .count-badge { align-items: center; background: #eff3ff; border-radius: 999px; color: #405ec1; display: inline-flex; font-size: 0.76rem; font-weight: 700; justify-content: center; min-width: 1.75rem; padding: 0.25rem 0.55rem; }
    .directory-toolbar { align-items: center; border-bottom: 1px solid #edf0f5; display: flex; flex-wrap: wrap; gap: 0.85rem; justify-content: space-between; margin: 1rem -1.5rem 0; padding: 0.85rem 1.5rem; }
    .search-field { align-items: center; background: #fff; border: 1px solid #e2e7f0; border-radius: 0.65rem; color: #8792a5; display: flex; gap: 0.6rem; min-height: 2.65rem; padding: 0 0.75rem; width: min(100%, 27rem); }
    .search-field input { background: transparent; border: 0; box-shadow: none; color: #26324b; font-size: 0.84rem; min-height: 2.5rem; outline: 0; padding: 0; }
    .search-field input:focus-visible { outline: 0; }
    .filter-tabs { background: #f4f6fa; border: 1px solid #edf0f5; border-radius: 0.7rem; display: inline-flex; gap: 0.2rem; padding: 0.22rem; }
    .filter-tab { background: transparent; border: 1px solid transparent; border-radius: 0.5rem; color: #748097; font-size: 0.78rem; font-weight: 630; min-height: 2rem; padding: 0.38rem 0.62rem; }
    .filter-tab span { color: #9aa4b5; font-size: 0.72rem; margin-left: 0.2rem; }
    .filter-tab.is-selected { background: #fff; border-color: #e7ebf2; box-shadow: 0 1px 3px rgb(23 35 61 / 7%); color: #263b73; }
    .table-wrap { margin: 0 -1.5rem; }
    table { min-width: 860px; }
    th { background: #fafbfe; color: #758198; font-size: 0.69rem; font-weight: 720; letter-spacing: 0.07em; padding: 0.8rem 1rem; text-transform: uppercase; vertical-align: middle; }
    td { color: #43506a; font-size: 0.82rem; padding: 0.85rem 1rem; vertical-align: middle; }
    tbody tr { transition: background-color 130ms ease; }
    tbody tr:hover { background: #fafbff; }
    .employee-identity { align-items: center; display: flex; gap: 0.7rem; min-width: 180px; }
    .avatar { align-items: center; background: linear-gradient(145deg, #edf2ff, #e4eaff); border: 1px solid #dce5ff; border-radius: 0.7rem; color: #405ec1; display: inline-flex; flex: 0 0 auto; font-size: 0.72rem; font-weight: 750; height: 2.35rem; justify-content: center; width: 2.35rem; }
    .employee-copy { display: grid; gap: 0.2rem; min-width: 0; }
    .employee-copy strong { color: #26324b; font-size: 0.83rem; font-weight: 680; }
    .employee-copy small { color: #8a95a8; font-size: 0.73rem; overflow-wrap: anywhere; }
    .actions { align-items: center; }
    .status { align-items: center; display: inline-flex; font-size: 0.74rem; font-weight: 650; padding: 0.32rem 0.65rem; }
    .status.active { background: #eaf8f1; color: #21825a; }
    .status.inactive { background: #f1f3f7; color: #697386; }
    .directory-footer { border-top: 1px solid #edf0f5; color: #8994a6; font-size: 0.76rem; padding: 0.8rem 0 0; }
    .empty-state { line-height: 1.5; padding: 2.5rem 1rem; text-align: center; }
    .empty-state h3 { color: #27354e; font-size: 0.98rem; margin: 0 0 0.35rem; }
    .empty-state p { font-size: 0.84rem; margin: 0 0 0.9rem; }
    .notice { border-radius: 0.7rem; margin: 0; padding: 0.85rem 1rem; }
    .profile-panel { border-color: #dce5fb; }
    .profile-grid { gap: 1rem 1.5rem; }
    .profile-grid > div { background: #f8f9fc; border: 1px solid #eef1f6; border-radius: 0.7rem; padding: 0.85rem; }
    .profile-grid dt { color: #8190a6; font-size: 0.72rem; font-weight: 650; }
    .profile-grid dd { color: #27354e; font-size: 0.86rem; font-weight: 570; }
    .profile-workspace { display: grid; min-width: 0; }
    .profile-header { align-items: center; background: #fff; border: 1px solid #e7ebf2; border-radius: 1rem 1rem 0 0; box-shadow: 0 8px 24px rgb(23 35 61 / 3%); display: flex; gap: 1rem; justify-content: space-between; padding: 1.2rem 1.5rem; }
    .profile-eyebrow { color: #64728a; font-size: 0.66rem; font-weight: 750; letter-spacing: 0.11em; margin: 0 0 0.35rem; }
    .profile-heading-copy h2 { color: #1b2943; font-size: 1.1rem; letter-spacing: -0.025em; margin: 0; }
    .profile-heading-copy > p:last-child { color: #7b879b; font-size: 0.82rem; margin: 0.35rem 0 0; }
    .profile-heading-copy > p:last-child span { color: #b3bdcc; padding: 0 0.2rem; }
    .profile-header-actions { align-items: center; display: flex; gap: 0.65rem; }
    .profile-tabs { background: #fff; border: 1px solid #e7ebf2; border-top: 0; display: flex; gap: 0.25rem; overflow-x: auto; padding: 0.55rem 1.25rem; }
    .profile-tabs button { background: transparent; border: 1px solid transparent; border-radius: 0.55rem; color: #758198; cursor: pointer; flex: 0 0 auto; font-size: 0.8rem; font-weight: 650; min-height: 2.3rem; padding: 0.48rem 0.8rem; }
    .profile-tabs button:hover { background: #f7f8fc; color: #405ec1; }
    .profile-tabs button.is-active { background: #eff3ff; border-color: #e2e9ff; color: #3658c5; }
    .profile-tabs button span { background: rgb(255 255 255 / 75%); border-radius: 999px; font-size: 0.7rem; margin-left: 0.25rem; padding: 0.1rem 0.35rem; }
    .profile-workspace > .panel { border-radius: 0 0 1rem 1rem; border-top: 0; }
    .profile-workspace .contract-form { max-width: none; }
    .managed-row, .history-item { border-color: #edf0f5; }
    @media (max-width: 780px) {
      .summary-grid { grid-template-columns: 1fr; }
      .summary-card { padding: 0.9rem 1rem; }
      .page-heading { align-items: flex-start; flex-direction: column; }
      .heading-actions { width: 100%; }
      .directory-toolbar { align-items: stretch; flex-direction: column; }
      .search-field { width: 100%; }
      .filter-tabs { align-self: flex-start; max-width: 100%; overflow-x: auto; }
    }
    @media (max-width: 520px) {
      .panel { padding: 1rem; }
      .employee-dialog { max-height: calc(100dvh - 1rem); padding: 0; width: calc(100vw - 1rem); }
      .profile-dialog { max-height: calc(100dvh - 1rem); width: calc(100vw - 1rem); }
      .dialog-card { padding: 1rem; }
      .directory-toolbar { margin-left: -1rem; margin-right: -1rem; padding-left: 1rem; padding-right: 1rem; }
      .table-wrap { margin-left: -1rem; margin-right: -1rem; }
      .page-heading h1 { font-size: 1.7rem; }
      .profile-header { align-items: flex-start; padding: 1rem; }
      .profile-header-actions { flex-direction: column-reverse; }
      .profile-tabs { padding-left: 0.55rem; padding-right: 0.55rem; }
      .profile-tabs button { padding-left: 0.6rem; padding-right: 0.6rem; }
      .heading-actions { align-items: stretch; flex-direction: column; }
      .heading-actions .button { width: 100%; }
      .filter-tab { padding-left: 0.48rem; padding-right: 0.48rem; }
    }
  `,
})
export class EmployeesComponent implements OnInit {
  @ViewChild('employeeDialog') private employeeDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('profileDialog') private profileDialog?: ElementRef<HTMLDialogElement>;

  private readonly api = inject(EmployeesApiService);
  private readonly organizationApi = inject(OrganizationApiService);
  private readonly usersApi = inject(UsersApiService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('employee.manage');

  readonly employees = signal<EmployeeRecord[]>([]);
  readonly positions = signal<Position[]>([]);
  readonly users = signal<ManagedUser[]>([]);
  readonly selectedEmployee = signal<EmployeeRecord | null>(null);
  readonly profileTab = signal<'overview' | 'contracts' | 'documents' | 'history'>('overview');
  readonly editingEmployeeId = signal<string | null>(null);
  readonly editingContractId = signal<string | null>(null);
  readonly selectedFile = signal<File | null>(null);
  readonly search = signal('');
  readonly statusFilter = signal<'ALL' | EmployeeStatus>('ALL');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly activeCount = computed(
    () => this.employees().filter((employee) => employee.status === 'ACTIVE').length,
  );
  readonly inactiveCount = computed(() => this.employees().length - this.activeCount());
  readonly filteredEmployees = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const status = this.statusFilter();
    return this.employees().filter((employee) => {
      const matchesStatus = status === 'ALL' || employee.status === status;
      const searchableText = [
        employee.employeeNumber,
        employee.firstName,
        employee.lastName,
        employee.email ?? '',
        employee.user?.email ?? '',
        employee.position?.title ?? '',
        employee.position?.department.name ?? '',
      ]
        .join(' ')
        .toLocaleLowerCase();
      return matchesStatus && (!query || searchableText.includes(query));
    });
  });

  readonly employeeForm = new FormGroup({
    employeeNumber: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    firstName: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    lastName: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    email: new FormControl('', { nonNullable: true, validators: [Validators.email] }),
    phone: new FormControl('', { nonNullable: true }),
    address: new FormControl('', { nonNullable: true }),
    hiredAt: new FormControl('', { nonNullable: true }),
    userId: new FormControl('', { nonNullable: true }),
    positionId: new FormControl('', { nonNullable: true }),
    status: new FormControl<EmployeeStatus>('ACTIVE', { nonNullable: true }),
  });

  readonly contractForm = new FormGroup({
    reference: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    contractType: new FormControl('CDI', { nonNullable: true, validators: [Validators.required] }),
    startDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    endDate: new FormControl('', { nonNullable: true }),
    trialPeriodEnd: new FormControl('', { nonNullable: true }),
    weeklyHours: new FormControl<number | null>(null, [Validators.min(0), Validators.max(168)]),
    status: new FormControl<EmploymentContractStatus>('DRAFT', { nonNullable: true }),
    notes: new FormControl('', { nonNullable: true }),
  });

  ngOnInit(): void {
    this.load();
  }

  initials(firstName: string, lastName: string): string {
    return `${firstName.trim().charAt(0)}${lastName.trim().charAt(0)}`.toLocaleUpperCase();
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  setStatusFilter(status: 'ALL' | EmployeeStatus): void {
    this.statusFilter.set(status);
  }

  clearFilters(): void {
    this.search.set('');
    this.statusFilter.set('ALL');
  }

  load(selectId = this.selectedEmployee()?.id): void {
    this.loading.set(true);
    this.error.set('');
    if (!this.isManager()) {
      this.api.ownProfile().subscribe({
        next: (employee) => this.selectedEmployee.set(employee),
        error: () => this.error.set('Impossible de charger votre dossier employé.'),
        complete: () => this.loading.set(false),
      });
      return;
    }
    forkJoin({
      employees: this.api.list(),
      positions: this.auth.hasPermission('organization.read')
        ? this.organizationApi.getOrgChart()
        : of({ positions: [] as Position[] }),
      users: this.auth.hasPermission('user.read')
        ? this.usersApi.listUsers()
        : of([] as ManagedUser[]),
    }).subscribe({
      next: (result) => {
        this.employees.set(result.employees);
        this.positions.set(result.positions.positions);
        this.users.set(result.users.filter((user) => user.status === 'ACTIVE'));
        if (selectId && result.employees.some((employee) => employee.id === selectId)) {
          this.selectEmployee(selectId, false);
        } else if (selectId) {
          this.selectedEmployee.set(null);
        }
      },
      error: () => this.error.set('Impossible de charger les employés et leurs affectations.'),
      complete: () => this.loading.set(false),
    });
  }

  availableUsers(): ManagedUser[] {
    const currentEmployeeId = this.editingEmployeeId();
    const linkedUserIds = new Set(
      this.employees()
        .filter((employee) => employee.id !== currentEmployeeId)
        .map((employee) => employee.userId)
        .filter((userId): userId is string => Boolean(userId)),
    );
    return this.users().filter(
      (user) => !linkedUserIds.has(user.id) || user.id === this.selectedEmployee()?.userId,
    );
  }

  newEmployee(): void {
    this.editingEmployeeId.set(null);
    this.employeeForm.reset({
      employeeNumber: '',
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      address: '',
      hiredAt: '',
      userId: '',
      positionId: '',
      status: 'ACTIVE',
    });
    this.success.set('');
    this.error.set('');
    this.openEmployeeDialog();
  }

  editEmployee(employee: EmployeeRecord): void {
    this.selectedEmployee.set(employee);
    this.editingEmployeeId.set(employee.id);
    this.employeeForm.reset({
      employeeNumber: employee.employeeNumber,
      firstName: employee.firstName,
      lastName: employee.lastName,
      email: employee.email ?? '',
      phone: employee.phone ?? '',
      address: employee.address ?? '',
      hiredAt: this.dateInput(employee.hiredAt),
      userId: employee.userId ?? '',
      positionId: employee.positionId ?? '',
      status: employee.status,
    });
    this.error.set('');
    this.openEmployeeDialog();
  }

  closeEmployeeDialog(): void {
    const dialog = this.employeeDialog?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    }
  }

  onEmployeeDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.employeeDialog?.nativeElement) {
      this.closeEmployeeDialog();
    }
  }

  private openEmployeeDialog(): void {
    const dialog = this.employeeDialog?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  saveEmployee(): void {
    if (this.employeeForm.invalid || this.saving()) {
      this.employeeForm.markAllAsTouched();
      return;
    }
    const value = this.employeeForm.getRawValue();
    const { status, ...profile } = value;
    const payload = {
      ...profile,
      employeeNumber: profile.employeeNumber.trim(),
      firstName: profile.firstName.trim(),
      lastName: profile.lastName.trim(),
      email: profile.email.trim() || null,
      phone: profile.phone.trim() || null,
      address: profile.address.trim() || null,
      hiredAt: profile.hiredAt || null,
      userId: profile.userId || null,
      positionId: profile.positionId || null,
    };
    const currentId = this.editingEmployeeId();
    const request = currentId
      ? this.api.update(currentId, { ...payload, status })
      : this.api.create(payload);
    this.run(
      request,
      'Le profil n’a pas pu être enregistré. Vérifiez le matricule, l’email et les associations.',
      (employee) => {
        this.editingEmployeeId.set(null);
        this.closeEmployeeDialog();
        this.success.set('Le profil employé a été enregistré.');
        this.load(employee.id);
      },
    );
  }

  setProfileTab(tab: 'overview' | 'contracts' | 'documents' | 'history'): void {
    this.profileTab.set(tab);
  }

  closeEmployeeDossier(): void {
    const dialog = this.profileDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.selectedEmployee.set(null);
    this.resetContractForm();
  }

  onProfileDialogClosed(): void {
    if (this.isManager()) {
      this.selectedEmployee.set(null);
      this.resetContractForm();
    }
  }

  onProfileDialogBackdropClick(event: MouseEvent): void {
    if (this.isManager() && event.target === this.profileDialog?.nativeElement) {
      this.closeEmployeeDossier();
    }
  }

  private openProfileDialog(): void {
    const dialog = this.profileDialog?.nativeElement;
    if (this.isManager() && dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  selectEmployee(employeeId: string, focusDossier = true): void {
    this.api.get(employeeId).subscribe({
      next: (employee) => {
        this.selectedEmployee.set(employee);
        if (focusDossier) {
          this.profileTab.set('overview');
          requestAnimationFrame(() => this.openProfileDialog());
        }
      },
      error: () => this.error.set('Impossible de charger le dossier de cet employé.'),
    });
  }

  deactivateEmployee(employee: EmployeeRecord): void {
    if (!window.confirm(`Désactiver la fiche de ${employee.firstName} ${employee.lastName} ?`)) {
      return;
    }
    this.run(
      this.api.update(employee.id, { status: 'INACTIVE' }),
      'La fiche employé n’a pas pu être désactivée.',
      () => {
        this.success.set('La fiche employé a été désactivée.');
        this.load(employee.id);
      },
    );
  }

  deleteEmployee(): void {
    const employee = this.selectedEmployee();
    if (!employee || !this.editingEmployeeId()) return;
    if (!window.confirm(`Supprimer définitivement la fiche ${employee.employeeNumber} ?`)) {
      return;
    }
    this.run(
      this.api.delete(employee.id),
      'Cette fiche contient des éléments liés; désactivez-la plutôt que de la supprimer.',
      () => {
        this.selectedEmployee.set(null);
        this.editingEmployeeId.set(null);
        this.closeEmployeeDialog();
        this.success.set('La fiche employé a été supprimée.');
        this.load();
      },
    );
  }

  saveContract(): void {
    const employee = this.selectedEmployee();
    if (!employee || this.contractForm.invalid || this.saving()) {
      this.contractForm.markAllAsTouched();
      return;
    }
    const value = this.contractForm.getRawValue();
    const payload: ContractPayload = {
      ...value,
      endDate: value.endDate || null,
      trialPeriodEnd: value.trialPeriodEnd || null,
      notes: value.notes.trim() || null,
    };
    const contractId = this.editingContractId();
    const request = contractId
      ? this.api.updateContract(employee.id, contractId, payload)
      : this.api.createContract(employee.id, payload);
    this.run(
      request,
      'Le contrat n’a pas pu être enregistré. Vérifiez les références et les dates.',
      () => {
        this.resetContractForm();
        this.success.set('Le contrat a été enregistré.');
        this.load(employee.id);
      },
    );
  }

  editContract(contract: EmploymentContract): void {
    this.editingContractId.set(contract.id);
    this.contractForm.reset({
      reference: contract.reference,
      contractType: contract.contractType,
      startDate: this.dateInput(contract.startDate),
      endDate: this.dateInput(contract.endDate),
      trialPeriodEnd: this.dateInput(contract.trialPeriodEnd),
      weeklyHours: contract.weeklyHours ?? null,
      status: contract.status,
      notes: contract.notes ?? '',
    });
  }

  resetContractForm(): void {
    this.editingContractId.set(null);
    this.contractForm.reset({
      reference: '',
      contractType: 'CDI',
      startDate: '',
      endDate: '',
      trialPeriodEnd: '',
      weeklyHours: null,
      status: 'DRAFT',
      notes: '',
    });
  }

  deleteContract(contract: EmploymentContract): void {
    const employee = this.selectedEmployee();
    if (!employee || !window.confirm(`Supprimer le contrat ${contract.reference} ?`)) return;
    this.run(
      this.api.deleteContract(employee.id, contract.id),
      'Le contrat n’a pas pu être supprimé.',
      () => {
        this.success.set('Le contrat a été supprimé; l’action reste dans l’historique.');
        this.load(employee.id);
      },
    );
  }

  selectFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.selectedFile.set(input.files?.[0] ?? null);
    this.error.set('');
  }

  uploadDocument(): void {
    const employee = this.selectedEmployee();
    const file = this.selectedFile();
    if (!employee || !file || this.saving()) return;
    this.run(
      this.api.uploadDocument(employee.id, file),
      'Le document n’a pas été téléversé. Vérifiez son format (PDF/JPEG/PNG/DOCX) et sa taille (10 Mo maximum).',
      () => {
        this.selectedFile.set(null);
        this.success.set('Le document a été ajouté au dossier.');
        this.load(employee.id);
      },
    );
  }

  downloadDocument(documentId: string, fileName: string): void {
    const employee = this.selectedEmployee();
    if (!employee) return;
    this.api.downloadDocument(employee.id, documentId).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        link.click();
        URL.revokeObjectURL(url);
      },
      error: () => this.error.set('Le téléchargement du document a échoué.'),
    });
  }

  deleteDocument(documentId: string): void {
    const employee = this.selectedEmployee();
    if (!employee || !window.confirm('Supprimer ce document du dossier ?')) return;
    this.run(
      this.api.deleteDocument(employee.id, documentId),
      'Le document n’a pas pu être supprimé.',
      () => {
        this.success.set('Le document a été supprimé.');
        this.load(employee.id);
      },
    );
  }

  statusLabel(status: EmployeeStatus): string {
    return status === 'ACTIVE' ? 'Actif' : 'Inactif';
  }

  statusClass(status: EmployeeStatus): string {
    return `status ${status.toLowerCase()}`;
  }

  contractStatusLabel(status: EmploymentContractStatus): string {
    return {
      DRAFT: 'Brouillon',
      ACTIVE: 'Actif',
      COMPLETED: 'Terminé',
      TERMINATED: 'Résilié',
    }[status];
  }

  displayDate(value?: string | null): string {
    if (!value) return '—';
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(value),
    );
  }

  displayDateTime(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  formatBytes(size: number): string {
    return size < 1024 * 1024
      ? `${Math.max(1, Math.round(size / 1024))} Ko`
      : `${(size / (1024 * 1024)).toFixed(1)} Mo`;
  }

  private dateInput(value?: string | null): string {
    return value ? value.slice(0, 10) : '';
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
