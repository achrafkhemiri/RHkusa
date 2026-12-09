import { Component, OnInit, inject, signal } from '@angular/core';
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
    <section class="page-heading">
      <div>
        <p class="eyebrow">DOSSIERS RH</p>
        <h1>Gestion des employés</h1>
        <p>Profils, contrats, documents et historique professionnel.</p>
      </div>
      <button class="secondary" type="button" (click)="load()">Actualiser</button>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }
    @if (success()) {
      <p class="notice success" role="status">{{ success() }}</p>
    }

    @if (loading()) {
      <p class="empty-state">Chargement des dossiers employés...</p>
    } @else {
      @if (isManager()) {
        <section class="panel">
          <div class="section-title">
            <div>
              <h2>{{ editingEmployeeId() ? 'Modifier le profil' : 'Créer une fiche employé' }}</h2>
              <p class="helper-text">
                La suppression définitive est réservée aux fiches sans documents, contrats ni
                congés. Les autres fiches peuvent être désactivées.
              </p>
            </div>
            @if (editingEmployeeId()) {
              <button class="secondary" type="button" (click)="newEmployee()">
                Nouvelle fiche
              </button>
            }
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

        <section class="panel">
          <h2>Employés</h2>
          @if (employees().length === 0) {
            <p class="empty-state">Aucun employé enregistré.</p>
          } @else {
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Matricule</th>
                    <th>Nom</th>
                    <th>Poste</th>
                    <th>Compte</th>
                    <th>Statut</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  @for (employee of employees(); track employee.id) {
                    <tr>
                      <td>{{ employee.employeeNumber }}</td>
                      <td>{{ employee.firstName }} {{ employee.lastName }}</td>
                      <td>{{ employee.position?.title ?? '—' }}</td>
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
          }
        </section>
      }

      @if (selectedEmployee(); as employee) {
        <section class="panel profile-panel">
          <div class="section-title">
            <div>
              <h2>{{ employee.firstName }} {{ employee.lastName }}</h2>
              <p class="helper-text">
                {{ employee.employeeNumber }} ·
                {{ employee.position?.title ?? 'Poste non affecté' }}
              </p>
            </div>
            <span [class]="statusClass(employee.status)">{{ statusLabel(employee.status) }}</span>
          </div>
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

        <section class="panel">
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

        <section class="panel">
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

        <section class="panel">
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
      } @else if (!isManager() && !loading()) {
        <section class="panel">
          <p class="empty-state">Aucun profil employé n’est associé à ce compte.</p>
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
  `,
})
export class EmployeesComponent implements OnInit {
  private readonly api = inject(EmployeesApiService);
  private readonly organizationApi = inject(OrganizationApiService);
  private readonly usersApi = inject(UsersApiService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('employee.manage');

  readonly employees = signal<EmployeeRecord[]>([]);
  readonly positions = signal<Position[]>([]);
  readonly users = signal<ManagedUser[]>([]);
  readonly selectedEmployee = signal<EmployeeRecord | null>(null);
  readonly editingEmployeeId = signal<string | null>(null);
  readonly editingContractId = signal<string | null>(null);
  readonly selectedFile = signal<File | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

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
          this.selectEmployee(selectId);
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
        this.success.set('Le profil employé a été enregistré.');
        this.load(employee.id);
      },
    );
  }

  selectEmployee(employeeId: string): void {
    this.api.get(employeeId).subscribe({
      next: (employee) => this.selectedEmployee.set(employee),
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
        this.newEmployee();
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
