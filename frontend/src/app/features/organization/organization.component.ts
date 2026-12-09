import { Component, OnInit, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Observable } from 'rxjs';
import {
  Branch,
  Company,
  Department,
  Employee,
  OrganizationApiService,
  OrganizationChart,
  Position,
  Team,
} from '../../core/organization/organization-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { ManagedUser, UsersApiService } from '../../core/users/users-api.service';

type EditableEntityType = 'company' | 'branch' | 'department' | 'team' | 'position';

@Component({
  selector: 'app-organization',
  imports: [NgTemplateOutlet, ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">STRUCTURE DE L’ENTREPRISE</p>
        <h1>Organisation</h1>
        <p>Gérez les entités et consultez l’organigramme par poste.</p>
      </div>
      <button class="secondary" type="button" (click)="load()">Actualiser</button>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }

    @if (auth.hasPermission('organization.manage')) {
      <section class="panel">
        <h2>Ajouter une entité</h2>
        <p class="helper-text">
          Créez d’abord l’entreprise, puis ses branches, départements, équipes et postes.
        </p>
        <div class="form-grid">
          <form [formGroup]="companyForm" (ngSubmit)="saveCompany()">
            <h3>{{ isEditing('company') ? 'Modifier l’entreprise' : 'Entreprise' }}</h3>
            <label for="company-code">Code</label>
            <input id="company-code" formControlName="code" placeholder="ACME" />
            <label for="company-name">Nom</label>
            <input id="company-name" formControlName="name" placeholder="Acme" />
            <label for="company-address">Adresse (facultative)</label>
            <input id="company-address" formControlName="address" />
            <label for="company-phone">Téléphone (facultatif)</label>
            <input id="company-phone" formControlName="phone" />
            <button type="submit" [disabled]="companyForm.invalid || saving()">
              {{ isEditing('company') ? 'Enregistrer' : 'Créer l’entreprise' }}
            </button>
            @if (isEditing('company')) {
              <button class="secondary" type="button" (click)="cancelEdit()">Annuler</button>
            }
          </form>

          <form [formGroup]="branchForm" (ngSubmit)="saveBranch()">
            <h3>{{ isEditing('branch') ? 'Modifier la branche' : 'Branche' }}</h3>
            <label for="branch-company">Entreprise</label>
            <select id="branch-company" formControlName="companyId">
              <option value="">Choisir une entreprise</option>
              @for (company of companies(); track company.id) {
                <option [value]="company.id">{{ company.name }}</option>
              }
            </select>
            <label for="branch-code">Code</label>
            <input id="branch-code" formControlName="code" placeholder="PARIS" />
            <label for="branch-name">Nom</label>
            <input id="branch-name" formControlName="name" placeholder="Agence Paris" />
            <label for="branch-address">Adresse (facultative)</label>
            <input id="branch-address" formControlName="address" />
            <button type="submit" [disabled]="branchForm.invalid || saving()">
              {{ isEditing('branch') ? 'Enregistrer' : 'Créer la branche' }}
            </button>
            @if (isEditing('branch')) {
              <button class="secondary" type="button" (click)="cancelEdit()">Annuler</button>
            }
          </form>

          <form [formGroup]="departmentForm" (ngSubmit)="saveDepartment()">
            <h3>{{ isEditing('department') ? 'Modifier le département' : 'Département' }}</h3>
            <label for="department-company">Entreprise</label>
            <select id="department-company" formControlName="companyId">
              <option value="">Choisir une entreprise</option>
              @for (company of companies(); track company.id) {
                <option [value]="company.id">{{ company.name }}</option>
              }
            </select>
            <label for="department-branch">Branche (facultative)</label>
            <select id="department-branch" formControlName="branchId">
              <option value="">Aucune branche</option>
              @for (branch of branches(); track branch.id) {
                <option [value]="branch.id">{{ branch.name }} — {{ branch.company.name }}</option>
              }
            </select>
            <label for="department-code">Code</label>
            <input id="department-code" formControlName="code" placeholder="RH" />
            <label for="department-name">Nom</label>
            <input id="department-name" formControlName="name" placeholder="Ressources humaines" />
            <button type="submit" [disabled]="departmentForm.invalid || saving()">
              {{ isEditing('department') ? 'Enregistrer' : 'Créer le département' }}
            </button>
            @if (isEditing('department')) {
              <button class="secondary" type="button" (click)="cancelEdit()">Annuler</button>
            }
          </form>

          <form [formGroup]="teamForm" (ngSubmit)="saveTeam()">
            <h3>{{ isEditing('team') ? 'Modifier l’équipe' : 'Équipe' }}</h3>
            <label for="team-department">Département</label>
            <select id="team-department" formControlName="departmentId">
              <option value="">Choisir un département</option>
              @for (department of departments(); track department.id) {
                <option [value]="department.id">
                  {{ department.name }} — {{ department.company.name }}
                </option>
              }
            </select>
            <label for="team-code">Code</label>
            <input id="team-code" formControlName="code" placeholder="RECRUTEMENT" />
            <label for="team-name">Nom</label>
            <input id="team-name" formControlName="name" placeholder="Recrutement" />
            <button type="submit" [disabled]="teamForm.invalid || saving()">
              {{ isEditing('team') ? 'Enregistrer' : 'Créer l’équipe' }}
            </button>
            @if (isEditing('team')) {
              <button class="secondary" type="button" (click)="cancelEdit()">Annuler</button>
            }
          </form>

          <form [formGroup]="positionForm" (ngSubmit)="savePosition()">
            <h3>{{ isEditing('position') ? 'Modifier le poste' : 'Poste' }}</h3>
            <label for="position-department">Département</label>
            <select id="position-department" formControlName="departmentId">
              <option value="">Choisir un département</option>
              @for (department of departments(); track department.id) {
                <option [value]="department.id">{{ department.name }}</option>
              }
            </select>
            <label for="position-team">Équipe (facultative)</label>
            <select id="position-team" formControlName="teamId">
              <option value="">Aucune équipe</option>
              @for (team of teams(); track team.id) {
                <option [value]="team.id">{{ team.name }} — {{ team.department.name }}</option>
              }
            </select>
            <label for="position-manager">Rattaché au poste (facultatif)</label>
            <select id="position-manager" formControlName="parentPositionId">
              <option value="">Aucun responsable hiérarchique</option>
              @for (position of positions(); track position.id) {
                <option [value]="position.id">{{ position.title }} — {{ position.department.name }}</option>
              }
            </select>
            <label for="position-code">Code</label>
            <input id="position-code" formControlName="code" placeholder="HR_MANAGER" />
            <label for="position-title">Intitulé</label>
            <input id="position-title" formControlName="title" placeholder="Responsable RH" />
            <button type="submit" [disabled]="positionForm.invalid || saving()">
              {{ isEditing('position') ? 'Enregistrer' : 'Créer le poste' }}
            </button>
            @if (isEditing('position')) {
              <button class="secondary" type="button" (click)="cancelEdit()">Annuler</button>
            }
          </form>

          <form [formGroup]="employeeForm" (ngSubmit)="saveEmployee()">
            <h3>Fiche employé</h3>
            <label for="employee-number">Matricule</label>
            <input id="employee-number" formControlName="employeeNumber" placeholder="EMP-001" />
            <label for="employee-first-name">Prénom</label>
            <input id="employee-first-name" formControlName="firstName" />
            <label for="employee-last-name">Nom</label>
            <input id="employee-last-name" formControlName="lastName" />
            <label for="employee-user">Compte utilisateur (facultatif)</label>
            <select id="employee-user" formControlName="userId">
              <option value="">Aucun compte associé</option>
              @for (user of availableUsers(); track user.id) {
                <option [value]="user.id">{{ user.email }}</option>
              }
            </select>
            <label for="employee-hired-at">Date d’embauche (facultative)</label>
            <input id="employee-hired-at" type="date" formControlName="hiredAt" />
            <label for="employee-position">Poste (facultatif)</label>
            <select id="employee-position" formControlName="positionId">
              <option value="">Aucun poste</option>
              @for (position of positions(); track position.id) {
                <option [value]="position.id">
                  {{ position.title }} — {{ position.department.name }}
                </option>
              }
            </select>
            <button type="submit" [disabled]="employeeForm.invalid || saving()">
              Créer la fiche
            </button>
          </form>
        </div>
      </section>
    }

    @if (auth.hasPermission('organization.manage')) {
      <section class="panel">
        <h2>Modifier ou supprimer les entités</h2>
        <p class="helper-text">
          La suppression est refusée tant que l’entité contient des éléments liés.
        </p>
        @for (company of companies(); track company.id) {
          <div class="managed-row">
            <span>Entreprise : {{ company.name }} ({{ company.code }})</span>
            <button class="secondary" type="button" (click)="editCompany(company)">Modifier</button>
            <button class="danger" type="button" (click)="deleteCompany(company)">Supprimer</button>
          </div>
        }
        @for (branch of branches(); track branch.id) {
          <div class="managed-row">
            <span>Branche : {{ branch.name }} — {{ branch.company.name }}</span>
            <button class="secondary" type="button" (click)="editBranch(branch)">Modifier</button>
            <button class="danger" type="button" (click)="deleteBranch(branch)">Supprimer</button>
          </div>
        }
        @for (department of departments(); track department.id) {
          <div class="managed-row">
            <span>Département : {{ department.name }} — {{ department.company.name }}</span>
            <button class="secondary" type="button" (click)="editDepartment(department)">Modifier</button>
            <button class="danger" type="button" (click)="deleteDepartment(department)">Supprimer</button>
          </div>
        }
        @for (team of teams(); track team.id) {
          <div class="managed-row">
            <span>Équipe : {{ team.name }} — {{ team.department.name }}</span>
            <button class="secondary" type="button" (click)="editTeam(team)">Modifier</button>
            <button class="danger" type="button" (click)="deleteTeam(team)">Supprimer</button>
          </div>
        }
        @for (position of positions(); track position.id) {
          <div class="managed-row">
            <span>Poste : {{ position.title }} — {{ position.department.name }}</span>
            <button class="secondary" type="button" (click)="editPosition(position)">Modifier</button>
            <button class="danger" type="button" (click)="deletePosition(position)">Supprimer</button>
          </div>
        }
      </section>

      <section class="panel">
        <h2>Employés et affectations</h2>
        @if (employees().length === 0) {
          <p class="empty-state">Aucun employé enregistré.</p>
        } @else {
          @for (employee of employees(); track employee.id) {
            <div class="managed-row employee-row">
              <span>{{ employee.employeeNumber }} — {{ employee.firstName }} {{ employee.lastName }}</span>
              <select [formControl]="employeePositionControl(employee.id)" aria-label="Poste de l’employé">
                <option value="">Aucun poste</option>
                @for (position of positions(); track position.id) {
                  <option [value]="position.id">{{ position.title }} — {{ position.department.name }}</option>
                }
              </select>
              <button class="secondary" type="button" (click)="saveEmployeePosition(employee)" [disabled]="saving()">
                Affecter
              </button>
            </div>
          }
        }
      </section>
    }

    <section class="panel">
      <div class="section-title">
        <div>
          <h2>Organigramme</h2>
          <p>Les postes sont regroupés par entreprise, branche, département et équipe.</p>
        </div>
      </div>

      @if (loading()) {
        <p class="empty-state">Chargement de l’organisation...</p>
      } @else if (companies().length === 0) {
        <p class="empty-state">Aucune entreprise. Ajoutez-en une pour commencer.</p>
      } @else {
        @for (company of companies(); track company.id) {
          <section class="company-tree">
            <h3>{{ company.name }} <small>{{ company.code }}</small></h3>
            @if (company.address) {
              <p class="muted">{{ company.address }}</p>
            }

            @for (branch of branchesForCompany(company.id); track branch.id) {
              <div class="branch-node">
                <h4>Branche : {{ branch.name }} <small>{{ branch.code }}</small></h4>
                @for (department of departmentsForBranch(branch.id); track department.id) {
                  <ng-container
                    *ngTemplateOutlet="departmentTree; context: { $implicit: department }"
                  />
                }
              </div>
            }

            @for (department of departmentsForCompany(company.id); track department.id) {
              @if (!department.branchId) {
                <ng-container
                  *ngTemplateOutlet="departmentTree; context: { $implicit: department }"
                />
              }
            }
          </section>
        }
      }

      <ng-template #departmentTree let-department>
        <div class="department-node">
          <h4>Département : {{ department.name }} <small>{{ department.code }}</small></h4>
          @for (team of teamsForDepartment(department.id); track team.id) {
            <div class="team-node">
              <h5>Équipe : {{ team.name }} <small>{{ team.code }}</small></h5>
              @for (position of positionsForTeam(team.id); track position.id) {
                <div class="position-node">
                  <strong>{{ position.title }}</strong>
                  <span>{{ position.code }}</span>
                  @if (position.parentPosition) {
                    <small>Rattaché à : {{ position.parentPosition.title }}</small>
                  }
                  @if (position.employees.length > 0) {
                    <small>
                      Occupant(s) : {{ employeeNames(position) }}
                    </small>
                  }
                </div>
              }
            </div>
          }
          @for (position of positionsForDepartment(department.id); track position.id) {
            @if (!position.teamId) {
              <div class="position-node">
                <strong>{{ position.title }}</strong>
                <span>{{ position.code }}</span>
                @if (position.parentPosition) {
                  <small>Rattaché à : {{ position.parentPosition.title }}</small>
                }
                @if (position.employees.length > 0) {
                  <small>Occupant(s) : {{ employeeNames(position) }}</small>
                }
              </div>
            }
          }
        </div>
      </ng-template>
    </section>
  `,
  styles: `
    .page-heading,
    .section-title {
      align-items: center;
      display: flex;
      justify-content: space-between;
      gap: 1rem;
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
    .muted {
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
    .form-grid {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    }
    form {
      align-content: start;
      background: #f8f9fc;
      border: 1px solid #e8ebf2;
      border-radius: 0.7rem;
      display: grid;
      gap: 0.55rem;
      padding: 1rem;
    }
    form h3 {
      margin: 0 0 0.35rem;
    }
    label,
    .position-node span {
      color: #56617a;
      font-size: 0.82rem;
    }
    input,
    select {
      background: #fff;
      border: 1px solid #dce1eb;
      border-radius: 0.45rem;
      color: #17213a;
      font: inherit;
      min-height: 2.45rem;
      padding: 0.5rem 0.65rem;
      width: 100%;
    }
    form button {
      background: #3658d4;
      border: 0;
      border-radius: 0.45rem;
      color: white;
      cursor: pointer;
      font: inherit;
      font-weight: 650;
      margin-top: 0.4rem;
      min-height: 2.5rem;
      padding: 0.5rem;
    }
    form button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }
    .secondary {
      background: #fff;
      border: 1px solid #dce1eb;
      border-radius: 0.5rem;
      color: #34405a;
      cursor: pointer;
      font: inherit;
      padding: 0.6rem 0.8rem;
    }
    .danger {
      background: #fff;
      border: 1px solid #efc7c4;
      border-radius: 0.5rem;
      color: #b42318;
      cursor: pointer;
      font: inherit;
      padding: 0.55rem 0.75rem;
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
    .employee-row select {
      flex: 1 1 230px;
      width: auto;
    }
    .company-tree {
      border-top: 1px solid #e8ebf2;
      margin-top: 1rem;
      padding: 1rem 0;
    }
    .company-tree > h3 {
      color: #263b78;
      margin: 0;
    }
    small {
      color: #78839a;
      font-size: 0.78rem;
      font-weight: 400;
    }
    .branch-node {
      border-left: 2px solid #9aabe8;
      margin: 1rem 0 0 0.4rem;
      padding: 0.2rem 0 0.2rem 1rem;
    }
    .branch-node > h4,
    .department-node > h4 {
      margin: 0 0 0.7rem;
    }
    .department-node {
      background: #f8f9fc;
      border-radius: 0.55rem;
      margin: 0.55rem 0 0.55rem 0.5rem;
      padding: 0.8rem;
    }
    .team-node {
      border-left: 2px solid #d2d9ec;
      margin: 0.65rem 0 0 0.4rem;
      padding: 0.1rem 0 0.1rem 0.8rem;
    }
    .team-node h5 {
      margin: 0 0 0.45rem;
    }
    .position-node {
      align-items: baseline;
      background: #fff;
      border: 1px solid #e8ebf2;
      border-radius: 0.45rem;
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem 0.8rem;
      margin: 0.35rem 0;
      padding: 0.55rem 0.7rem;
    }
    .position-node strong {
      color: #26324b;
    }
    .position-node small {
      width: 100%;
    }
    .empty-state {
      color: #6b7488;
      padding: 1rem 0;
    }
    @media (max-width: 600px) {
      .page-heading {
        align-items: flex-start;
      }
      .panel {
        padding: 0.9rem;
      }
    }
  `,
})
export class OrganizationComponent implements OnInit {
  private readonly api = inject(OrganizationApiService);
  private readonly usersApi = inject(UsersApiService);
  readonly auth = inject(AuthService);

  readonly companies = signal<Company[]>([]);
  readonly branches = signal<Branch[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly teams = signal<Team[]>([]);
  readonly positions = signal<Position[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly activeUsers = signal<ManagedUser[]>([]);
  readonly employeePositionControls = signal<Record<string, FormControl<string>>>({});
  readonly editingEntity = signal<{ type: EditableEntityType; id: string } | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');

  readonly companyForm = new FormGroup({
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
    address: new FormControl('', { nonNullable: true }),
    phone: new FormControl('', { nonNullable: true }),
  });
  readonly branchForm = new FormGroup({
    companyId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
    address: new FormControl('', { nonNullable: true }),
  });
  readonly departmentForm = new FormGroup({
    companyId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    branchId: new FormControl('', { nonNullable: true }),
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
  });
  readonly teamForm = new FormGroup({
    departmentId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
  });
  readonly positionForm = new FormGroup({
    departmentId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    teamId: new FormControl('', { nonNullable: true }),
    parentPositionId: new FormControl('', { nonNullable: true }),
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    title: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
  });
  readonly employeeForm = new FormGroup({
    employeeNumber: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    firstName: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    lastName: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    userId: new FormControl('', { nonNullable: true }),
    hiredAt: new FormControl('', { nonNullable: true }),
    positionId: new FormControl('', { nonNullable: true }),
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.getOrgChart().subscribe({
      next: (chart: OrganizationChart) => {
        this.companies.set(chart.companies);
        this.branches.set(chart.branches);
        this.departments.set(chart.departments);
        this.teams.set(chart.teams);
        this.positions.set(chart.positions);
        this.employees.set(chart.employees);
        this.employeePositionControls.set(
          Object.fromEntries(
            chart.employees.map((employee) => [
              employee.id,
              new FormControl(employee.positionId ?? '', { nonNullable: true }),
            ]),
          ),
        );
        if (this.auth.hasPermission('user.read')) {
          this.usersApi.listUsers().subscribe({
            next: (users) =>
              this.activeUsers.set(users.filter((user) => user.status === 'ACTIVE')),
            error: () =>
              this.error.set('Impossible de charger les comptes pour les associer aux employés.'),
          });
        }
      },
      error: () => {
        this.error.set('Impossible de charger l’organisation. Vérifiez vos permissions.');
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }

  saveCompany(): void {
    const editing = this.editingEntity();
    if (editing && editing.type !== 'company') return;
    const values = this.companyForm.getRawValue();
    this.submit(
      this.companyForm,
      editing
        ? this.api.updateCompany(editing.id, values)
        : this.api.createCompany(values),
    );
  }

  saveBranch(): void {
    const editing = this.editingEntity();
    if (editing && editing.type !== 'branch') return;
    const values = this.branchForm.getRawValue();
    this.submit(
      this.branchForm,
      editing
        ? this.api.updateBranch(editing.id, {
            code: values.code,
            name: values.name,
            address: values.address,
          })
        : this.api.createBranch(values),
    );
  }

  saveDepartment(): void {
    const editing = this.editingEntity();
    if (editing && editing.type !== 'department') return;
    const { branchId, ...values } = this.departmentForm.getRawValue();
    this.submit(
      this.departmentForm,
      editing
        ? this.api.updateDepartment(editing.id, {
            code: values.code,
            name: values.name,
          })
        : this.api.createDepartment({
            ...values,
            ...(branchId ? { branchId } : {}),
          }),
    );
  }

  saveTeam(): void {
    const editing = this.editingEntity();
    if (editing && editing.type !== 'team') return;
    const values = this.teamForm.getRawValue();
    this.submit(
      this.teamForm,
      editing
        ? this.api.updateTeam(editing.id, { code: values.code, name: values.name })
        : this.api.createTeam(values),
    );
  }

  savePosition(): void {
    const editing = this.editingEntity();
    if (editing && editing.type !== 'position') return;
    const { teamId, parentPositionId, ...values } = this.positionForm.getRawValue();
    this.submit(
      this.positionForm,
      editing
        ? this.api.updatePosition(editing.id, {
            code: values.code,
            title: values.title,
          })
        : this.api.createPosition({
            ...values,
            ...(teamId ? { teamId } : {}),
            ...(parentPositionId ? { parentPositionId } : {}),
          }),
    );
  }

  saveEmployee(): void {
    const { hiredAt, positionId, userId, ...values } = this.employeeForm.getRawValue();
    this.submit(
      this.employeeForm,
      this.api.createEmployee({
        ...values,
        ...(userId ? { userId } : {}),
        ...(hiredAt ? { hiredAt } : {}),
        ...(positionId ? { positionId } : {}),
      }),
    );
  }

  isEditing(type: EditableEntityType): boolean {
    return this.editingEntity()?.type === type;
  }

  editCompany(company: Company): void {
    this.cancelEdit();
    this.editingEntity.set({ type: 'company', id: company.id });
    this.companyForm.reset({
      code: company.code,
      name: company.name,
      address: company.address ?? '',
      phone: company.phone ?? '',
    });
  }

  editBranch(branch: Branch): void {
    this.cancelEdit();
    this.editingEntity.set({ type: 'branch', id: branch.id });
    this.branchForm.reset({
      companyId: branch.companyId,
      code: branch.code,
      name: branch.name,
      address: branch.address ?? '',
    });
  }

  editDepartment(department: Department): void {
    this.cancelEdit();
    this.editingEntity.set({ type: 'department', id: department.id });
    this.departmentForm.reset({
      companyId: department.companyId,
      branchId: department.branchId ?? '',
      code: department.code,
      name: department.name,
    });
  }

  editTeam(team: Team): void {
    this.cancelEdit();
    this.editingEntity.set({ type: 'team', id: team.id });
    this.teamForm.reset({
      departmentId: team.departmentId,
      code: team.code,
      name: team.name,
    });
  }

  editPosition(position: Position): void {
    this.cancelEdit();
    this.editingEntity.set({ type: 'position', id: position.id });
    this.positionForm.reset({
      departmentId: position.departmentId,
      teamId: position.teamId ?? '',
      parentPositionId: position.parentPositionId ?? '',
      code: position.code,
      title: position.title,
    });
  }

  cancelEdit(): void {
    this.editingEntity.set(null);
    this.companyForm.reset();
    this.branchForm.reset();
    this.departmentForm.reset();
    this.teamForm.reset();
    this.positionForm.reset();
  }

  deleteCompany(company: Company): void {
    this.deleteEntity(
      `Supprimer l’entreprise « ${company.name} » ?`,
      this.api.deleteCompany(company.id),
    );
  }

  deleteBranch(branch: Branch): void {
    this.deleteEntity(
      `Supprimer la branche « ${branch.name} » ?`,
      this.api.deleteBranch(branch.id),
    );
  }

  deleteDepartment(department: Department): void {
    this.deleteEntity(
      `Supprimer le département « ${department.name} » ?`,
      this.api.deleteDepartment(department.id),
    );
  }

  deleteTeam(team: Team): void {
    this.deleteEntity(
      `Supprimer l’équipe « ${team.name} » ?`,
      this.api.deleteTeam(team.id),
    );
  }

  deletePosition(position: Position): void {
    this.deleteEntity(
      `Supprimer le poste « ${position.title} » ?`,
      this.api.deletePosition(position.id),
    );
  }

  employeePositionControl(employeeId: string): FormControl<string> {
    return (
      this.employeePositionControls()[employeeId] ??
      new FormControl('', { nonNullable: true })
    );
  }

  availableUsers(): ManagedUser[] {
    const linkedUserIds = new Set(
      this.employees()
        .map((employee) => employee.userId)
        .filter((userId): userId is string => Boolean(userId)),
    );
    return this.activeUsers().filter((user) => !linkedUserIds.has(user.id));
  }

  saveEmployeePosition(employee: Employee): void {
    const positionId = this.employeePositionControl(employee.id).value;
    this.saving.set(true);
    this.error.set('');
    this.api.assignEmployeePosition(employee.id, positionId || null).subscribe({
      next: () => this.load(),
      error: () => {
        this.error.set('Impossible de modifier l’affectation de cet employé.');
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }

  branchesForCompany(companyId: string): Branch[] {
    return this.branches().filter((branch) => branch.companyId === companyId);
  }

  departmentsForBranch(branchId: string): Department[] {
    return this.departments().filter((department) => department.branchId === branchId);
  }

  departmentsForCompany(companyId: string): Department[] {
    return this.departments().filter((department) => department.companyId === companyId);
  }

  teamsForDepartment(departmentId: string): Team[] {
    return this.teams().filter((team) => team.departmentId === departmentId);
  }

  positionsForTeam(teamId: string): Position[] {
    return this.positions().filter((position) => position.teamId === teamId);
  }

  positionsForDepartment(departmentId: string): Position[] {
    return this.positions().filter((position) => position.departmentId === departmentId);
  }

  employeeNames(position: Position): string {
    return position.employees
      .map((employee) => `${employee.firstName} ${employee.lastName}`)
      .join(', ');
  }

  private submit(form: FormGroup, request: Observable<unknown>): void {
    if (form.invalid || this.saving()) {
      form.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    this.error.set('');
    request.subscribe({
      next: () => {
        form.reset();
        this.editingEntity.set(null);
        this.load();
      },
      error: () => {
        this.error.set(
          'L’opération a échoué. Vérifiez les associations, les permissions et l’unicité du code.',
        );
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }

  private deleteEntity(confirmation: string, request: Observable<unknown>): void {
    if (this.saving() || !window.confirm(confirmation)) {
      return;
    }

    this.saving.set(true);
    this.error.set('');
    request.subscribe({
      next: () => {
        this.editingEntity.set(null);
        this.load();
      },
      error: () => {
        this.error.set(
          'Suppression refusée. Vérifiez que cette entité ne contient aucun élément lié.',
        );
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }
}
