import { AccountEventsService } from '../../core/auth/account-events.service';
import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FocusTargetDirective, revealFocus } from '../../shared/focus-target';
import {
  OriginRoleAlertComponent,
  OriginRoleHolder,
  lacksOriginRole,
} from '../../shared/origin-role-alert/origin-role-alert.component';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FormErrorService } from '../../shared/form-error/form-error.service';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  catchError,
  debounceTime,
  distinctUntilChanged,
  finalize,
  forkJoin,
  map,
  merge,
  Observable,
  of,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import {
  ContractPayload,
  CreatedAccount,
  EmployeeCreatePayload,
  EmployeeInterim,
  EmployeeRecord,
  EmployeeReferenceData,
  EmployeeStatus,
  EmployeesApiService,
  EmployeeUpdatePayload,
  EmploymentContract,
  EmploymentContractStatus,
  IdentityField,
  LeadershipCode,
  LeadershipPermissionMode,
  ReferenceKind,
  ReferenceValue,
  RoleOption,
  SavedEmployee,
} from '../../core/employees/employees-api.service';
import {
  JobSheet,
  JobSheetsApiService,
  SheetTarget,
  suggestionReasons,
} from '../../core/job-sheets/job-sheets-api.service';

/** Âge accepté à l'embauche (mêmes bornes que kusa-erp et que le backend). */
const MIN_AGE = 18;
/** Identifiants uniques vérifiés par le serveur dès l'étape « Identité », dans l'ordre du formulaire. */
const IDENTITY_FIELDS: readonly IdentityField[] = ['username', 'cin', 'email', 'phone'];
const MAX_AGE = 70;
/** Image choisie avant recadrage ; la photo recadrée (512 px, JPEG) reste bien sous les 2 Mo du serveur. */
const PHOTO_SOURCE_MAX_BYTES = 10 * 1024 * 1024;
/** Même règle que le backend (src/common/username.ts). */
const USERNAME_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;

type ReferenceControl =
  | 'degreeLevelId'
  | 'degreeNameId'
  | 'institutionId'
  | 'skillDomainId'
  | 'skillCategoryIds'
  | 'experienceId'
  | 'contractTypeId';

interface ReferenceField {
  control: Exclude<ReferenceControl, 'skillCategoryIds' | 'skillDomainId'>;
  kind: ReferenceKind;
  label: string;
  placeholder: string;
  required?: boolean;
}

type EmployeeFormControlName =
  | 'lastName' | 'firstName' | 'username' | 'birthDate' | 'cin' | 'address' | 'email' | 'phone'
  | 'gender' | 'birthPlace' | 'nationality' | 'maritalStatus' | 'childrenCount' | 'cinIssuedAt' | 'cinIssuedPlace'
  | 'passportNumber' | 'passportExpiresAt' | 'cnssNumber' | 'rib' | 'monthlyGrossSalary'
  | 'degreeLevelId' | 'degreeNameId' | 'institutionId' | 'roleId' | 'skillDomainId' | 'skillCategoryIds'
  | 'hiredAt' | 'experienceId' | 'contractTypeId' | 'qualificationIds'
  | 'companyId' | 'branchId' | 'departmentId' | 'teamId' | 'status'
  | 'isCompanyDirector' | 'isBranchDirector' | 'isDepartmentManager' | 'isTeamLead' | 'teamMember' | 'post' | 'leadershipMode';

/**
 * Postes de responsabilité proposés dans la liste « Poste » (valeur « LEAD:<code> ») : chacun rend
 * obligatoire l'unité qu'il dirige et coche la responsabilité correspondante.
 */
const LEADERSHIP_PREFIX = 'LEAD:';
const LEADERSHIP_POSTS: readonly {
  code: LeadershipCode;
  label: string;
  unit: 'companyId' | 'branchId' | 'departmentId' | 'teamId';
  flag: 'isCompanyDirector' | 'isBranchDirector' | 'isDepartmentManager' | 'isTeamLead';
  unitLabel: string;
}[] = [
  { code: 'COMPANY_DIRECTOR', label: 'Directeur d’entreprise', unit: 'companyId', flag: 'isCompanyDirector', unitLabel: 'l’entreprise' },
  { code: 'BRANCH_DIRECTOR', label: 'Directeur de branche', unit: 'branchId', flag: 'isBranchDirector', unitLabel: 'la branche' },
  { code: 'DEPARTMENT_HEAD', label: 'Chef de département', unit: 'departmentId', flag: 'isDepartmentManager', unitLabel: 'le département' },
  { code: 'TEAM_LEAD', label: 'Chef d’équipe', unit: 'teamId', flag: 'isTeamLead', unitLabel: 'l’équipe' },
];

/** Code du poste de responsabilité choisi dans la liste « Poste », sinon null. */
function leadershipCodeOf(post: string): LeadershipCode | null {
  if (!post.startsWith(LEADERSHIP_PREFIX)) return null;
  const code = post.slice(LEADERSHIP_PREFIX.length);
  return LEADERSHIP_POSTS.some((item) => item.code === code) ? (code as LeadershipCode) : null;
}

/**
 * Création depuis l'organigramme (popup) : affectation et poste imposés par le contexte,
 * non modifiables.
 */
export interface EmployeePreset {
  companyId: string;
  /** Champs fournis (même null) : préremplis et verrouillés ; absents : libres. */
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  /** Poste de responsabilité imposé ; absent : simple membre, poste au choix. */
  leadership?: LeadershipCode | null;
}

type ProfileTab = 'overview' | 'contracts' | 'documents' | 'jobSheets' | 'history';

interface FormStep {
  title: string;
  controls: readonly EmployeeFormControlName[];
}

const REFERENCE_KIND_LABELS: Record<ReferenceKind, string> = {
  degreeLevels: 'Niveau d’études',
  degreeNames: 'Spécialité (diplôme)',
  institutions: 'Établissement',
  skillDomains: 'Domaine',
  skillCategories: 'Spécialité du domaine',
  experiences: 'Expérience',
  contractTypes: 'Type de contrat',
  qualifications: 'Spécialité du poste',
};

/** Texte sans accents ni majuscules, pour comparer des libellés. */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/** Spécialités typiques, reconnues d'après des mots du nom du poste. */
const SPECIALTY_CATALOG: { keywords: string[]; labels: string[] }[] = [
  {
    keywords: ['devops', 'cloud', 'infra', 'reseau', 'systeme', 'securite'],
    labels: ['Ingénieur DevOps', 'Ingénieur Cloud', 'Administrateur systèmes', 'Administrateur réseaux', 'Ingénieur sécurité'],
  },
  {
    keywords: ['dev', 'logiciel', 'informatique', 'programm', 'ingenieur'],
    labels: [
      'Développeur Front-End',
      'Développeur Back-End',
      'Développeur Full-Stack',
      'Développeur Mobile',
      'Ingénieur assurance qualité / Testeur logiciel',
      'Architecte logiciel',
      'Ingénieur DevOps',
      'Data Engineer',
      'Designer UI/UX',
    ],
  },
  {
    keywords: ['test', 'qa', 'qualite'],
    labels: ['Ingénieur assurance qualité / Testeur logiciel', 'Testeur automatisation', 'Testeur fonctionnel', 'Responsable qualité logicielle'],
  },
  {
    keywords: ['rh', 'ressources humaines', 'personnel', 'recrut', 'paie'],
    labels: [
      'Chargé(e) de recrutement',
      'Gestionnaire de paie',
      'Chargé(e) de formation',
      'Gestionnaire administration du personnel',
      'HR Business Partner',
      'Chargé(e) des relations sociales',
    ],
  },
  {
    keywords: ['compta', 'financ', 'gestion'],
    labels: ['Comptable', 'Contrôleur de gestion', 'Trésorier(ère)', 'Auditeur interne'],
  },
  {
    keywords: ['commercial', 'vente', 'marketing', 'client'],
    labels: ['Commercial(e)', 'Business developer', 'Chargé(e) marketing', 'Chargé(e) de clientèle'],
  },
  {
    keywords: ['chef', 'manager', 'responsable', 'directeur', 'lead'],
    labels: ['Chef de projet', 'Team leader', 'Scrum Master', 'Product Owner'],
  },
];

function suggestSpecialties(posteName: string): string[] {
  const name = normalize(posteName);
  if (!name) return [];
  const labels = SPECIALTY_CATALOG.filter((entry) => entry.keywords.some((keyword) => name.includes(keyword))).flatMap(
    (entry) => entry.labels,
  );
  return [...new Set(labels)].slice(0, 12);
}

const EMPTY_REFERENCE_DATA: EmployeeReferenceData = {
  degreeLevels: [],
  degreeNames: [],
  institutions: [],
  skillDomains: [],
  skillCategories: [],
  experiences: [],
  contractTypes: [],
  qualifications: [],
  roles: [],
  companies: [],
  branches: [],
  departments: [],
  teams: [],
};

const EMPTY_EMPLOYEE_FORM = {
  lastName: '',
  firstName: '',
  username: '',
  birthDate: '',
  cin: '',
  address: '',
  email: '',
  phone: '',
  gender: '',
  birthPlace: '',
  nationality: '',
  maritalStatus: '',
  childrenCount: '',
  cinIssuedAt: '',
  cinIssuedPlace: '',
  passportNumber: '',
  passportExpiresAt: '',
  cnssNumber: '',
  rib: '',
  monthlyGrossSalary: '',
  degreeLevelId: '',
  degreeNameId: '',
  institutionId: '',
  roleId: '',
  skillDomainId: '',
  skillCategoryIds: [] as string[],
  hiredAt: '',
  experienceId: '',
  contractTypeId: '',
  qualificationIds: [] as string[],
  companyId: '',
  branchId: '',
  departmentId: '',
  teamId: '',
  isCompanyDirector: false,
  isBranchDirector: false,
  isDepartmentManager: false,
  isTeamLead: false,
  teamMember: true,
  status: 'ACTIVE' as EmployeeStatus,
  post: '',
  leadershipMode: 'MERGE' as LeadershipPermissionMode,
};

/** Champs imposés par la popup de l'organigramme. */
const PRESET_CONTROLS = ['companyId', 'branchId', 'departmentId', 'teamId', 'post'] as const;

/** Date du jour moins N années, au format AAAA-MM-JJ (bornes du champ date). */
function isoDateYearsAgo(years: number): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
}

/** Date du jour (heure locale) au format AAAA-MM-JJ. */
function localIsoToday(): string {
  const today = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
}

/** Âge révolu à la date du jour, à partir d'une date AAAA-MM-JJ. */
function ageFrom(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  const today = new Date();
  let age = today.getFullYear() - year;
  const beforeBirthday =
    today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

function ageValidator(min: number, max: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const value = control.value as string;
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const age = ageFrom(value);
    return age < min || age > max ? { age: { min, max, actual: age } } : null;
  };
}

/** Garde le « + » initial et les chiffres : « +216 22 333 444 » devient « +21622333444 ». */
function normalizePhone(value: string): string {
  const trimmed = value.trim();
  return (trimmed.startsWith('+') ? '+' : '') + trimmed.replace(/\D/g, '');
}

function phoneValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value as string;
  if (!value) return null;
  return /^\+?\d{8,15}$/.test(normalizePhone(value)) && /^[+\d\s.\-()]+$/.test(value.trim())
    ? null
    : { phone: true };
}

function hiredAfterBirthValidator(group: AbstractControl): ValidationErrors | null {
  const birthDate = group.get('birthDate')?.value as string | undefined;
  const hiredAt = group.get('hiredAt')?.value as string | undefined;
  return birthDate && hiredAt && hiredAt <= birthDate ? { hiredBeforeBirth: true } : null;
}


import { findDuplicate, sameText } from '../../shared/duplicates';
import { PaginatorComponent, pager } from '../../shared/pagination';
import { PhotoCropperComponent } from '../../shared/photo-cropper/photo-cropper.component';
import { InterimDialogComponent } from './interim-dialog/interim-dialog.component';
import { ReinstateDialogComponent } from './reinstate-dialog/reinstate-dialog.component';
import { applyInterims } from './interim-dialog/interims';
import { EmployeeJobSheetsComponent } from './job-sheets/employee-job-sheets.component';
import { JobSheetPickerComponent } from './job-sheets/job-sheet-picker.component';
import { OpeningBalancesStepComponent, openingStartError } from './opening-balances/opening-balances-step.component';
import {
  EffectiveOpeningType,
  OpeningValues,
  openingTypesFor,
  openingValueDays,
  openingValueError,
} from './opening-balances/opening-balances';

@Component({
  selector: 'app-employees',
  imports: [
    EmployeeJobSheetsComponent,
    FocusTargetDirective,
    InterimDialogComponent,
    JobSheetPickerComponent,
    OpeningBalancesStepComponent,
    NgTemplateOutlet,
    OriginRoleAlertComponent,
    ReinstateDialogComponent,
    PaginatorComponent,
    PhotoCropperComponent,
    ReactiveFormsModule,
  ],
  styleUrls: ['./employee-form.css'],
  template: `
    @if (preset()) {
      <!-- Popup de l'organigramme : seul le formulaire de création est affiché. -->
      <ng-container [ngTemplateOutlet]="employeeEditor" />
    } @else {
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

      @if (canViewAll()) {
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
    @if (createdAccount(); as account) {
      <section class="account-notice" role="status" aria-labelledby="account-notice-title">
        <div>
          <h2 id="account-notice-title">Compte créé pour {{ account.fullName }}</h2>
          <p>Transmettez ces identifiants à l’employé. Il devra choisir son propre mot de passe dès sa première connexion.</p>
          <dl>
            <div><dt>Nom d’utilisateur</dt><dd><code>{{ account.username }}</code></dd></div>
            <div><dt>Mot de passe par défaut</dt><dd><code>{{ account.temporaryPassword }}</code></dd></div>
          </dl>
        </div>
        <div class="account-notice-actions">
          <button class="button button-outline" type="button" (click)="copyTemporaryPassword()">
            {{ passwordCopied() ? 'Copié' : 'Copier les identifiants' }}
          </button>
          <button class="button button-quiet" type="button" (click)="dismissCreatedAccount()">Fermer</button>
        </div>
      </section>
    }

    @if (loading() && (!canViewAll() || !selectedEmployee())) {
      <p class="empty-state">Chargement des dossiers employés...</p>
    } @else {
      @if (canViewAll()) {
        @if (isManager()) {
          <ng-container [ngTemplateOutlet]="employeeEditor" />
        }

        <section class="panel directory-card" id="employee-directory">
          <header class="directory-heading">
            <div><div class="directory-title-line"><h2>Annuaire des employés</h2><span class="count-badge">{{ employees().length }}</span></div><p>Recherchez et gérez les dossiers de votre équipe.</p></div>
          </header>
          <div class="directory-toolbar">
            <label class="search-field">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/></svg>
              <input type="search" [value]="search()" (input)="onSearch($event)" placeholder="Rechercher par nom, matricule, poste, e-mail, CIN ou nom d’utilisateur" aria-label="Rechercher les employés" />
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
                    <th>Code</th>
                    <th>Nom</th>
                    <th>Poste</th>
                    <th>Département</th>
                    <th>Nom d’utilisateur</th>
                    <th>Statut</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  @for (employee of employeesPager.items(); track employee.id) {
                    <tr [appFocusTarget]="employee.id">
                      <td><span class="employee-code">{{ employee.employeeNumber }}</span></td>
                      <td><div class="employee-identity"><span class="employee-copy"><strong>{{ employee.firstName }} {{ employee.lastName }}</strong><small>{{ employee.email || 'E-mail non renseigné' }}</small></span></div></td>
                      <td>{{ roleName(employee) }}</td>
                      <td>{{ employee.department?.name ?? '—' }}</td>
                      <td>{{ employee.user?.username ?? 'Aucun compte' }}</td>
                      <td>
                        <span [class]="statusClass(employee.status)">{{
                          statusLabel(employee.status)
                        }}</span>
                      </td>
                      <td class="actions">
                        <span class="action-icons">
                          <button class="action-icon" type="button" (click)="selectEmployee(employee.id)" [attr.aria-label]="'Dossier de ' + employee.firstName + ' ' + employee.lastName" title="Dossier">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16a3 3 0 0 1 6 0M15 10h3M15 14h2" /></svg>
                          </button>
                          @if (isManager()) {
                          <button class="action-icon" type="button" (click)="editEmployee(employee)" [attr.aria-label]="'Modifier ' + employee.firstName + ' ' + employee.lastName" title="Modifier">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                          </button>
                          @if (employee.status === 'ACTIVE') {
                            <button class="action-icon" type="button" [class.has-interim]="!!employee.interims?.length" (click)="interimFor.set(employee)" [attr.aria-label]="'Intérimaires de ' + employee.firstName + ' ' + employee.lastName" [title]="interimTitle(employee)">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="8" r="3" /><circle cx="16.5" cy="9.5" r="2.5" /><path d="M2.5 19a5.5 5.5 0 0 1 11 0M13.5 15.3a4.5 4.5 0 0 1 8 3.7" /></svg>
                            </button>
                            <button class="action-icon is-danger" type="button" (click)="deactivateEmployee(employee)" [disabled]="saving()" [attr.aria-label]="'Désactiver ' + employee.firstName + ' ' + employee.lastName" title="Désactiver">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></svg>
                            </button>
                          } @else {
                            <button class="action-icon is-success" type="button" (click)="reinstateFor.set(employee)" [disabled]="saving()" [attr.aria-label]="'Réactiver ' + employee.firstName + ' ' + employee.lastName" title="Réactiver">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
                            </button>
                          }
                          }
                        </span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginator [pager]="employeesPager" label="employés" />
            <footer class="directory-footer">Affichage de {{ filteredEmployees().length }} sur {{ employees().length }} employé{{ employees().length === 1 ? '' : 's' }}</footer>
          }
        </section>
      }

      @if (selectedEmployee(); as employee) {
        <dialog #profileDialog class="profile-dialog" [class.is-inline]="!canViewAll()" [open]="!canViewAll()" aria-labelledby="profile-dialog-title" (close)="onProfileDialogClosed()" (click)="onProfileDialogBackdropClick($event)">
        <section class="profile-workspace" id="employee-dossier">
          <header class="profile-header">
            <div class="profile-identity">
            @if (dossierPhoto()) {
              <img class="profile-photo" [src]="dossierPhoto()" alt="Photo de {{ employee.firstName }} {{ employee.lastName }}" />
            } @else {
              <span class="profile-photo profile-photo-empty" aria-hidden="true">{{ initials(employee.firstName, employee.lastName) }}</span>
            }
            <div class="profile-heading-copy">
              <p class="profile-eyebrow">DOSSIER COLLABORATEUR</p>
              <h2 id="profile-dialog-title">{{ employee.firstName }} {{ employee.lastName }}</h2>
              <p>{{ employee.employeeNumber }} <span>·</span> {{ roleName(employee) }}@if (employee.interims?.length) { <span>·</span> {{ employee.interims!.length > 1 ? 'Intérimaires' : 'Intérimaire' }} : {{ interimNames(employee) }} }</p>
            </div>
            </div>
            <div class="profile-header-actions">
              <span [class]="statusClass(employee.status)">{{ statusLabel(employee.status) }}</span>
              @if (isManager() && employee.user) {
                <button class="button button-outline" type="button" (click)="resetPassword(employee)" [disabled]="saving()" title="Remet le mot de passe par défaut ; l’employé devra le changer à sa connexion">Réinitialiser le mot de passe</button>
              }
              @if (canViewAll()) {
                <button class="modal-close" type="button" (click)="closeEmployeeDossier()" aria-label="Fermer le dossier">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                </button>
              }
            </div>
          </header>

          <nav class="profile-tabs" role="tablist" aria-label="Rubriques du dossier employé">
            <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'overview'" [class.is-active]="profileTab() === 'overview'" (click)="setProfileTab('overview')">Profil</button>
            @if (employee.contracts) {
              <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'contracts'" [class.is-active]="profileTab() === 'contracts'" (click)="setProfileTab('contracts')">Contrats <span>{{ employee.contracts.length }}</span></button>
            }
            @if (employee.documents) {
              <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'documents'" [class.is-active]="profileTab() === 'documents'" (click)="setProfileTab('documents')">Documents <span>{{ employee.documents.length }}</span></button>
            }
            @if (canReadJobSheets()) {
              <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'jobSheets'" [class.is-active]="profileTab() === 'jobSheets'" (click)="setProfileTab('jobSheets')">Fiches</button>
            }
            <button type="button" role="tab" [attr.aria-selected]="profileTab() === 'history'" [class.is-active]="profileTab() === 'history'" (click)="setProfileTab('history')">Historique</button>
          </nav>

          @if (profileTab() === 'jobSheets' && canReadJobSheets()) {
            <section class="panel" role="tabpanel">
              <app-employee-job-sheets
                [employeeId]="employee.id"
                [employeeName]="employee.firstName + ' ' + employee.lastName"
                [canManage]="canManageJobSheets()"
                [target]="{ roleId: employee.user?.roles?.[0]?.role?.id, departmentId: employee.departmentId, qualificationIds: employee.qualificationIds ?? [] }"
              />
            </section>
          }

          @if (profileTab() === 'overview') {
        <section class="panel profile-panel" role="tabpanel">
          <h3 class="profile-section-title">Informations personnelles</h3>
          <dl class="profile-grid">
            <div><dt>Nom</dt><dd>{{ employee.lastName }}</dd></div>
            <div><dt>Prénom</dt><dd>{{ employee.firstName }}</dd></div>
            <div><dt>Nom d’utilisateur</dt><dd>{{ employee.user?.username || 'Aucun compte' }}</dd></div>
            <div><dt>Date de naissance</dt><dd>{{ displayDate(employee.birthDate) }}</dd></div>
            <div><dt>CIN</dt><dd>{{ employee.cin || '—' }}@if (employee.cinIssuedAt) { · délivrée le {{ displayDate(employee.cinIssuedAt) }} } @if (employee.cinIssuedPlace) { à {{ employee.cinIssuedPlace }} }</dd></div>
            <div><dt>Naissance</dt><dd>{{ displayDate(employee.birthDate) }}@if (employee.birthPlace) { à {{ employee.birthPlace }} }</dd></div>
            <div><dt>Passeport</dt><dd>{{ employee.passportNumber || '—' }}@if (employee.passportExpiresAt) { · valable jusqu’au {{ displayDate(employee.passportExpiresAt) }} }</dd></div>
            <div><dt>Nationalité</dt><dd>{{ employee.nationality || '—' }}</dd></div>
            <div><dt>Adresse</dt><dd>{{ employee.address || '—' }}</dd></div>
            <div><dt>E-mail</dt><dd>{{ employee.email || '—' }}</dd></div>
            <div><dt>Téléphone</dt><dd>{{ employee.phone || '—' }}</dd></div>
          </dl>
          <h3 class="profile-section-title">Formation</h3>
          <dl class="profile-grid">
            <div><dt>Niveau d’études</dt><dd>{{ employee.degreeLevel?.label || '—' }}</dd></div>
            <div><dt>Spécialité</dt><dd>{{ employee.degreeName?.label || '—' }}</dd></div>
            <div><dt>Établissement</dt><dd>{{ employee.institution?.label || '—' }}</dd></div>
          </dl>
          <h3 class="profile-section-title">Compte et compétences</h3>
          <dl class="profile-grid">
            <div><dt>Domaine</dt><dd>{{ employee.skillDomain?.label || '—' }}</dd></div>
            <div><dt>Spécialités</dt><dd>{{ categoryNames(employee) }}</dd></div>
          </dl>
          <h3 class="profile-section-title">Informations professionnelles</h3>
          <dl class="profile-grid">
            <div><dt>Date d’embauche</dt><dd>{{ displayDate(employee.hiredAt) }}</dd></div>
            <div><dt>Salaire brut</dt><dd>{{ employee.salarySettings?.[0] ? (employee.salarySettings![0].monthlyGrossSalaryMillimes / 1000).toFixed(3) + ' TND' : '—' }}</dd></div>
            <div><dt>CNSS</dt><dd>{{ employee.cnssNumber || '—' }}</dd></div>
            <div><dt>RIB</dt><dd>{{ employee.rib || '—' }}</dd></div>
            <div><dt>Expérience</dt><dd>{{ employee.experience?.label || '—' }}</dd></div>
            <div><dt>Type de contrat</dt><dd>{{ employee.contractType?.label || '—' }}</dd></div>
            <div><dt>Poste</dt><dd>{{ roleName(employee) }}</dd></div>
            <div><dt>Spécialités du poste</dt><dd>{{ specialtiesOf(employee) }}</dd></div>
          </dl>
          <h3 class="profile-section-title">Affectation</h3>
          <dl class="profile-grid">
            <div><dt>Entreprise</dt><dd>{{ employee.company?.name || '—' }}</dd></div>
            <div><dt>Branche</dt><dd>{{ employee.branch?.name || '—' }}</dd></div>
            <div><dt>Département</dt><dd>{{ employee.department?.name || '—' }}</dd></div>
            <div><dt>Équipe</dt><dd>{{ employee.team?.name || '—' }}</dd></div>
            @if (responsibilitiesOf(employee); as roles) {
              @if (roles.length) { <div><dt>Responsabilités</dt><dd>{{ roles.join(' · ') }}</dd></div> }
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

          @if (canEditContracts()) {
            <form class="contract-form" [formGroup]="contractForm" (ngSubmit)="saveContract()">
              <label for="contract-reference">Référence <small class="auto-code-hint">{{ editingContractId() ? '(fixe)' : '(automatique)' }}</small></label>
              <input id="contract-reference" class="auto-code" [value]="contractReference()" readonly title="Attribuée automatiquement à l’enregistrement" />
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
                    @if (canEditContracts()) {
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
                      @if (canEditContracts()) {
                        <td class="actions">
                          <span class="action-icons">
                            <button class="action-icon" type="button" (click)="editContract(contract)" [attr.aria-label]="'Modifier le contrat ' + contract.reference" title="Modifier">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                            </button>
                            <button class="action-icon is-danger" type="button" (click)="deleteContract(contract)" [attr.aria-label]="'Supprimer le contrat ' + contract.reference" title="Supprimer">
                              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                            </button>
                          </span>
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
          @if (canEditDocuments()) {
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
                <span class="action-icons">
                  <button class="action-icon" type="button" (click)="downloadDocument(document.id, document.originalName)" [attr.aria-label]="'Télécharger ' + document.originalName" title="Télécharger">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>
                  </button>
                  @if (canEditDocuments()) {
                    <button class="action-icon is-danger" type="button" (click)="deleteDocument(document.id)" [attr.aria-label]="'Supprimer ' + document.originalName" title="Supprimer">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                    </button>
                  }
                </span>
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
      } @else if (!canViewAll() && !loading()) {
        <section class="panel">
          <p class="empty-state">Aucun profil employé n’est associé à ce compte.</p>
        </section>
      }
    }
    @if (reinstateFor(); as target) {
      <app-reinstate-dialog [employeeId]="target.id" [employeeName]="target.firstName + ' ' + target.lastName" (reinstated)="onReinstated(target)" (closed)="reinstateFor.set(null)" />
    }
    @if (interimFor(); as target) {
      <app-interim-dialog [employee]="target" [colleagues]="employees()" (saved)="onInterimsSaved(target, $event)" (closed)="interimFor.set(null)" />
    }
    </section>
    }
        <ng-template #employeeEditor>
        <dialog #employeeDialog class="employee-dialog" aria-labelledby="employee-dialog-title" (click)="onEmployeeDialogBackdropClick($event)" (close)="onEmployeeDialogClosed()">
        <section class="dialog-card wizard-card" id="employee-editor">
          <header class="wizard-header">
            <div>
              <h2 id="employee-dialog-title">{{ editingEmployeeId() ? 'Modifier l’employé' : 'Ajouter un employé' }}</h2>
              <p class="helper-text">
                {{ editingEmployeeId() ? 'Modifiez les informations, étape par étape.' : 'Complétez les étapes pour créer l’employé et son compte.' }}
              </p>
            </div>
            <div class="wizard-header-actions">
              @if (editingEmployeeId()) {
                <button class="danger" type="button" (click)="deleteEmployee()" [disabled]="saving()">Supprimer la fiche</button>
              }
              <button class="modal-close" type="button" (click)="closeEmployeeDialog()" aria-label="Fermer la fenêtre">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
              </button>
            </div>
          </header>

          <ol class="stepper" aria-label="Étapes du formulaire">
            @for (step of formSteps; track step.title; let index = $index; let last = $last) {
              <li class="stepper-item" [class.is-active]="currentStep() === index" [class.is-done]="index < currentStep()">
                <button type="button" class="step-pill" (click)="goToStep(index)" [attr.aria-current]="currentStep() === index ? 'step' : null">
                  <span class="step-number">
                    @if (index < currentStep()) {
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" /></svg>
                    } @else {
                      {{ index + 1 }}
                    }
                  </span>
                  <span class="step-title">{{ step.title }}</span>
                </button>
                @if (!last) { <span class="step-line" aria-hidden="true"></span> }
              </li>
            }
          </ol>

          <form class="employee-form" [formGroup]="employeeForm" (ngSubmit)="submitStep()" novalidate>
            <div class="step-body">
              @switch (currentStep()) {
                @case (0) {
                  <div class="form-grid">
                    <div class="field field-wide photo-field">
                      <span class="label-text">Photo</span>
                      <div class="photo-picker">
                        <div class="photo-preview" aria-hidden="true">
                          @if (photoPreview()) {
                            <img [src]="photoPreview()" alt="" />
                          } @else {
                            <span>{{ initials(employeeForm.controls.firstName.value || '?', employeeForm.controls.lastName.value || '') }}</span>
                          }
                        </div>
                        <div class="photo-actions">
                          <label class="button-like secondary">
                            {{ photoPreview() ? 'Changer la photo' : 'Choisir une photo' }}
                            <input type="file" accept="image/png,image/jpeg,image/webp" (change)="onPhotoSelected($event)" hidden />
                          </label>
                          @if (photoPreview()) {
                            <button type="button" class="secondary" (click)="adjustPhoto()">Ajuster</button>
                            <button type="button" class="secondary" (click)="removePhoto()">Retirer</button>
                          }
                          @if (photoError()) {
                            <small class="field-error">{{ photoError() }}</small>
                          } @else {
                            <small class="field-hint">PNG, JPEG ou WebP, 10 Mo maximum (facultative). Vous pourrez la recadrer avant de l’enregistrer.</small>
                          }
                        </div>
                      </div>
                      <app-photo-cropper (confirmed)="onPhotoCropped($event)" />
                    </div>
                    <div class="field">
                      <label for="employee-last-name">Nom <span class="required">*</span></label>
                      <input id="employee-last-name" formControlName="lastName" autocomplete="family-name" placeholder="Saisir le nom" />
                      @if (fieldError('lastName'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-first-name">Prénom <span class="required">*</span></label>
                      <input id="employee-first-name" formControlName="firstName" autocomplete="given-name" placeholder="Saisir le prénom" />
                      @if (fieldError('firstName'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-username">Nom d’utilisateur @if (usernameRequired()) { <span class="required">*</span> }</label>
                      <div class="input-with-action">
                        <input id="employee-username" formControlName="username" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="nom.prenom" (input)="onUsernameTyped()" />
                        <button class="secondary icon-button" type="button" (click)="regenerateUsername()" [disabled]="!canSuggestUsername()" title="Proposer à partir du nom et du prénom" aria-label="Proposer un nom d’utilisateur">
                          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.8-3L4 10m0-5v5h5m-5 3a8 8 0 0 0 14.8 3L20 14m0 5v-5h-5" /></svg>
                        </button>
                      </div>
                      @if (fieldError('username'); as message) {
                        <small class="field-error">{{ message }}</small>
                      } @else {
                        @switch (usernameState()) {
                          @case ('checking') { <small class="field-hint">Vérification…</small> }
                          @case ('available') { <small class="field-ok">Disponible</small> }
                          @case ('taken') { <small class="field-error">Déjà utilisé</small> }
                          @case ('invalid') { <small class="field-error">Minuscules, chiffres et . _ - uniquement</small> }
                          @default { <small class="field-hint">Généré à partir du nom et du prénom</small> }
                        }
                      }
                    </div>
                    <div class="field">
                      <label for="employee-birth-date">Date de naissance <span class="required">*</span></label>
                      <input id="employee-birth-date" type="date" formControlName="birthDate" [max]="maxBirthDate" [min]="minBirthDate" />
                      @if (fieldError('birthDate'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-birth-place">Lieu de naissance</label>
                      <input id="employee-birth-place" formControlName="birthPlace" maxlength="120" placeholder="Ex : Tunis" />
                    </div>
                    <div class="field">
                      <label for="employee-gender">Sexe</label>
                      <select id="employee-gender" formControlName="gender">
                        <option value="">Non précisé</option>
                        <option value="MALE">Masculin</option>
                        <option value="FEMALE">Féminin</option>
                      </select>
                    </div>
                    <div class="field">
                      <label for="employee-nationality">Nationalité</label>
                      <input id="employee-nationality" formControlName="nationality" maxlength="80" placeholder="Ex : Tunisienne" />
                    </div>
                    <div class="field">
                      <label for="employee-marital-status">Situation familiale</label>
                      <select id="employee-marital-status" formControlName="maritalStatus">
                        <option value="">Non précisée</option>
                        <option value="SINGLE">Célibataire</option>
                        <option value="MARRIED">Marié(e)</option>
                        <option value="DIVORCED">Divorcé(e)</option>
                        <option value="WIDOWED">Veuf / veuve</option>
                      </select>
                    </div>
                    <div class="field">
                      <label for="employee-children">Nombre d’enfants</label>
                      <input id="employee-children" type="number" min="0" max="30" formControlName="childrenCount" placeholder="0" />
                      @if (fieldError('childrenCount'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>

                    <p class="form-section-title field-wide">Pièces d’identité</p>
                    <div class="field">
                      <label for="employee-cin">CIN <span class="required">*</span></label>
                      <input id="employee-cin" formControlName="cin" inputmode="numeric" maxlength="8" placeholder="00000000" (blur)="checkIdentityField('cin')" />
                      @if (fieldError('cin'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-cin-issued-at">CIN délivrée le</label>
                      <input id="employee-cin-issued-at" type="date" formControlName="cinIssuedAt" [max]="today" />
                      @if (fieldError('cinIssuedAt'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-cin-issued-place">CIN délivrée à</label>
                      <input id="employee-cin-issued-place" formControlName="cinIssuedPlace" maxlength="120" placeholder="Ex : Tunis" />
                    </div>
                    <div class="field">
                      <label for="employee-passport">Numéro de passeport</label>
                      <input id="employee-passport" formControlName="passportNumber" maxlength="20" placeholder="Ex : A1234567" />
                      @if (fieldError('passportNumber'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-passport-expires">Passeport valable jusqu’au</label>
                      <input id="employee-passport-expires" type="date" formControlName="passportExpiresAt" />
                    </div>

                    <p class="form-section-title field-wide">Coordonnées</p>
                    <div class="field">
                      <label for="employee-address">Adresse <span class="required">*</span></label>
                      <input id="employee-address" formControlName="address" autocomplete="street-address" placeholder="Saisir l’adresse" />
                      @if (fieldError('address'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-email">E-mail <span class="required">*</span></label>
                      <input id="employee-email" type="email" formControlName="email" autocomplete="email" placeholder="exemple@domaine.com" (blur)="checkIdentityField('email')" />
                      @if (fieldError('email'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-phone">Téléphone <span class="required">*</span></label>
                      <input id="employee-phone" type="tel" formControlName="phone" autocomplete="tel" placeholder="+216 XX XXX XXX" (blur)="checkIdentityField('phone')" />
                      @if (fieldError('phone'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                  </div>
                }

                @case (1) {
                  <div class="form-grid">
                    @for (item of educationFields; track item.control) {
                      <div class="field">
                        <label [for]="'employee-' + item.control">{{ item.label }}</label>
                        <div class="input-with-action">
                          <select [id]="'employee-' + item.control" [formControlName]="item.control">
                            <option value="">{{ item.placeholder }}</option>
                            @for (option of referenceList(item.kind); track option.id) {
                              <option [value]="option.id">{{ option.label }}</option>
                            }
                          </select>
                          <button class="secondary icon-button" type="button" (click)="startAddingValue(item.kind, item.control)" [attr.aria-label]="'Ajouter une valeur à la liste ' + item.label" title="Ajouter une valeur">+</button>
                        </div>
                      </div>
                    }
                    <div class="field">
                      <label for="employee-skillDomainId">Domaine</label>
                      <div class="input-with-action">
                        <select id="employee-skillDomainId" formControlName="skillDomainId" (change)="onDomainChange()">
                          <option value="">Sélectionner un domaine…</option>
                          @for (domain of referenceData().skillDomains; track domain.id) {
                            <option [value]="domain.id">{{ domain.label }}</option>
                          }
                        </select>
                        <button class="secondary icon-button" type="button" (click)="startAddingValue('skillDomains', 'skillDomainId')" aria-label="Ajouter un domaine" title="Ajouter une valeur">+</button>
                      </div>
                    </div>
                    <div class="field field-wide">
                      <span class="label-text" id="employee-specialities-label">Spécialités</span>
                      @if (!selectedDomainId()) {
                        <p class="field-hint">Choisissez d’abord un domaine.</p>
                      } @else {
                        <div class="chip-list" role="group" aria-labelledby="employee-specialities-label">
                          @for (category of domainCategories(); track category.id) {
                            <label class="chip">
                              <input type="checkbox" [checked]="selectedCategoryIds().includes(category.id)" (change)="toggleCategory(category.id, $event)" />
                              <span>{{ category.label }}</span>
                            </label>
                          } @empty {
                            <p class="field-hint">Aucune spécialité pour ce domaine.</p>
                          }
                          <button class="secondary chip-add" type="button" (click)="startAddingValue('skillCategories', 'skillCategoryIds')">+ Ajouter</button>
                        </div>
                      }
                    </div>
                  </div>
                }

                @case (2) {
                  <div class="form-grid">
                    <div class="field">
                      <label for="employee-hired-at">Date d’embauche <span class="required">*</span></label>
                      <input id="employee-hired-at" type="date" formControlName="hiredAt" />
                      @if (fieldError('hiredAt'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    @for (item of professionalFields; track item.control) {
                      <div class="field">
                        <label [for]="'employee-' + item.control">{{ item.label }} @if (item.required) { <span class="required">*</span> }</label>
                        <div class="input-with-action">
                          <select [id]="'employee-' + item.control" [formControlName]="item.control">
                            <option value="">{{ item.placeholder }}</option>
                            @for (option of referenceList(item.kind); track option.id) {
                              <option [value]="option.id">{{ option.label }}</option>
                            }
                          </select>
                          <button class="secondary icon-button" type="button" (click)="startAddingValue(item.kind, item.control)" [attr.aria-label]="'Ajouter une valeur à la liste ' + item.label" title="Ajouter une valeur">+</button>
                        </div>
                        @if (fieldError(item.control); as message) { <small class="field-error">{{ message }}</small> }
                      </div>
                    }
                    <div class="field">
                      <label for="employee-post">Poste @if (roleRequired() || postLeadership()) { <span class="required">*</span> }</label>
                      <select id="employee-post" formControlName="post" (change)="onPostChange()">
                        <option value="">{{ roleRequired() ? 'Sélectionner un poste…' : 'Pas de compte de connexion' }}</option>
                        <optgroup label="Postes">
                          @for (role of referenceData().roles; track role.id) {
                            <option [value]="role.id">{{ role.name }}</option>
                          }
                        </optgroup>
                        <optgroup label="Responsabilités">
                          @for (post of leadershipPostOptions(); track post.value) {
                            <option [value]="post.value">{{ post.label }}</option>
                          }
                        </optgroup>
                      </select>
                      @if (!postLeadership() && fieldError('roleId'); as message) {
                        <small class="field-error">{{ message }}</small>
                      } @else if (postLeadershipInfo(); as info) {
                        <small class="field-hint">{{ info.label }} : {{ info.unitLabel }} dirigé{{ info.code === 'DEPARTMENT_HEAD' ? '' : 'e' }} devient obligatoire à l’étape « Affectation ».</small>
                      } @else if (referenceData().roles.length === 0) {
                        <small class="field-hint">Créez d’abord des postes dans « Rôles et permissions ».</small>
                      } @else {
                        <small class="field-hint">Les postes viennent de « Rôles et permissions » et définissent les accès de l’employé.</small>
                      }
                    </div>
                    @if (postLeadership()) {
                      <div class="field">
                        <label for="employee-role">Rôle d’origine <span class="optional-tag">(facultatif)</span></label>
                        <select id="employee-role" formControlName="roleId" (change)="onRoleChange()">
                          <option value="">Aucun pour le moment</option>
                          @for (role of referenceData().roles; track role.id) {
                            <option [value]="role.id">{{ role.name }}</option>
                          }
                        </select>
                        @if (fieldError('roleId'); as message) {
                          <small class="field-error">{{ message }}</small>
                        } @else {
                          <small class="field-hint">Son rôle habituel (ex. Développeur) : sauvegardé à la nomination et rétabli quand il quitte le poste. Sans rôle d’origine, il faudra lui en attribuer un avant de le remplacer.</small>
                        }
                      </div>
                    }
                    <div class="field">
                      <label for="employee-salary">Salaire mensuel brut (TND)</label>
                      <input id="employee-salary" type="number" min="0" step="0.001" formControlName="monthlyGrossSalary" placeholder="Ex : 1850.000" />
                      @if (fieldError('monthlyGrossSalary'); as message) { <small class="field-error">{{ message }}</small> } @else { <small class="field-hint">Repris par la paie et les attestations.</small> }
                    </div>
                    <div class="field">
                      <label for="employee-cnss">Numéro CNSS</label>
                      <input id="employee-cnss" formControlName="cnssNumber" maxlength="20" placeholder="Ex : 12345678-01" />
                      @if (fieldError('cnssNumber'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-rib">RIB bancaire</label>
                      <input id="employee-rib" formControlName="rib" inputmode="numeric" maxlength="20" placeholder="20 chiffres" />
                      @if (fieldError('rib'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field field-wide specialty-field">
                      <span class="label-text" id="specialty-label">Spécialité du poste</span>
                      @if (!selectedRoleId()) {
                        <small class="field-hint">Choisissez d’abord le poste : ses spécialités s’afficheront ici.</small>
                      } @else {
                        <div class="specialty-box" role="group" aria-labelledby="specialty-label">
                          <p class="specialty-group-title">Spécialités du poste « {{ selectedRoleName() }} » <span>· cochez une ou plusieurs</span></p>
                          <div class="chip-list">
                            @for (option of posteQualifications().own; track option.id) {
                              <label class="chip">
                                <input type="checkbox" [checked]="selectedQualificationIds().includes(option.id)" (change)="toggleSpecialty(option.id, $event)" />
                                {{ option.label }}
                              </label>
                            }
                            @for (suggestion of specialtySuggestions(); track suggestion) {
                              <button type="button" class="chip chip-suggestion" (click)="addSpecialty(suggestion)" [disabled]="savingSpecialty()" [title]="'Ajouter « ' + suggestion + ' » à la liste du poste et la cocher'">
                                <span aria-hidden="true">+</span> {{ suggestion }}
                              </button>
                            }
                            @if (!posteQualifications().own.length && !specialtySuggestions().length) {
                              <small class="field-hint">Aucune spécialité pour ce poste : ajoutez-en une ci-dessous.</small>
                            }
                          </div>

                          <div class="input-with-action specialty-add">
                            <input [value]="newSpecialty()" (input)="newSpecialty.set($any($event.target).value); specialtyError.set('')" (keydown.enter)="$event.preventDefault(); addSpecialty(newSpecialty())" placeholder="Nouvelle spécialité (ex : Développeur Mobile)…" aria-label="Nouvelle spécialité du poste" maxlength="120" />
                            <button type="button" class="primary-small" (click)="addSpecialty(newSpecialty())" [disabled]="savingSpecialty()">{{ savingSpecialty() ? 'Ajout…' : 'Ajouter' }}</button>
                          </div>
                          @if (specialtyError()) { <small class="field-error">{{ specialtyError() }}</small> }
                        </div>

                        <div class="specialty-selected" aria-live="polite">
                          <strong>Spécialités choisies ({{ selectedQualificationIds().length }})</strong>
                          @if (selectedQualificationIds().length) {
                            <div class="chip-list">
                              @for (id of selectedQualificationIds(); track id; let first = $first) {
                                <span class="selected-chip">
                                  ✓ {{ specialtyLabel(id) }}@if (first && selectedQualificationIds().length > 1) { <em>principale</em> }
                                  <button type="button" (click)="removeSpecialty(id)" [attr.aria-label]="'Retirer ' + specialtyLabel(id)">×</button>
                                </span>
                              }
                            </div>
                          } @else {
                            <small class="field-hint">Aucune spécialité cochée. Elles seront proposées comme rôle de l’employé dans les projets.</small>
                          }
                        </div>
                      }
                    </div>
                  </div>
                }

                @case (3) {
                  <div class="form-grid">
                    <div class="field">
                      <label for="employee-company">Entreprise <span class="required">*</span></label>
                      <select id="employee-company" formControlName="companyId" (change)="onCompanyChange()">
                        <option value="">Sélectionner une entreprise…</option>
                        @for (company of referenceData().companies; track company.id) {
                          <option [value]="company.id">{{ company.name }}</option>
                        }
                      </select>
                      @if (fieldError('companyId'); as message) { <small class="field-error">{{ message }}</small> } @else if (referenceData().companies.length === 0) { <small class="field-hint">Créez d’abord une entreprise dans « Organisation ».</small> }
                    </div>
                    <div class="field">
                      <label for="employee-branch">Branche@if (postLeadership() === 'BRANCH_DIRECTOR') {&nbsp;<span class="required">*</span> } @else { (optionnelle)}</label>
                      <select id="employee-branch" formControlName="branchId" (change)="onBranchChange()">
                        <option value="">{{ postLeadership() === 'BRANCH_DIRECTOR' ? 'Sélectionner la branche dirigée…' : 'Sans branche' }}</option>
                        @for (branch of companyBranches(); track branch.id) {
                          <option [value]="branch.id">{{ branch.name }}</option>
                        }
                      </select>
                      @if (fieldError('branchId'); as message) { <small class="field-error">{{ message }}</small> }
                    </div>
                    <div class="field">
                      <label for="employee-department">Département@if (postLeadership() === 'DEPARTMENT_HEAD') {&nbsp;<span class="required">*</span> } @else { (optionnel)}</label>
                      <select id="employee-department" formControlName="departmentId" (change)="onDepartmentChange()">
                        <option value="">Aucun — rattaché à l’entreprise{{ selectedBranchId() ? ' (branche)' : '' }} seulement</option>
                        @for (department of availableDepartments(); track department.id) {
                          <option [value]="department.id">{{ department.name }}</option>
                        }
                      </select>
                      @if (fieldError('departmentId'); as message) { <small class="field-error">{{ message }}</small> } @else if (selectedCompanyId() && availableDepartments().length === 0) { <small class="field-hint">Aucun département {{ selectedBranchId() ? 'dans cette branche' : 'sans branche' }} pour cette entreprise : l’employé peut être rattaché à l’entreprise seulement.</small> } @else if (!selectedDepartmentId()) { <small class="field-hint">Il pourra être placé plus tard, par exemple en le nommant chef d’un nouveau département.</small> }
                    </div>
                    <div class="field">
                      <label for="employee-team">Équipe@if (postLeadership() === 'TEAM_LEAD') {&nbsp;<span class="required">*</span> } @else { (optionnelle)}</label>
                      <select id="employee-team" formControlName="teamId" (change)="onTeamChange()">
                        <option value="">{{ postLeadership() === 'TEAM_LEAD' ? 'Sélectionner l’équipe dirigée…' : 'Sans équipe' }}</option>
                        @for (team of departmentTeams(); track team.id) {
                          <option [value]="team.id">{{ team.name }}</option>
                        }
                      </select>
                      @if (fieldError('teamId'); as message) { <small class="field-error">{{ message }}</small> } @else { <small class="field-hint">L’employé apparaîtra automatiquement dans l’organigramme.</small> }
                    </div>
                    <fieldset class="field field-wide leadership">
                      <legend class="label-text">Responsabilités <span class="optional-tag">(facultatif)</span></legend>
                      <p class="field-hint">Un employé peut être membre d’une équipe et chef ou directeur, ou seulement chef ou directeur.</p>

                      <label class="leadership-option" [class.is-disabled]="!selectedCompany()">
                        <input type="checkbox" formControlName="isCompanyDirector" [attr.disabled]="selectedCompany() && postLeadership() !== 'COMPANY_DIRECTOR' ? null : true" />
                        <span>
                          <strong>Directeur d’entreprise</strong>
                          @if (selectedCompany(); as company) {
                            <small>Dirige l’entreprise « {{ company.name }} »@if (otherHolder(company.directorEmployeeId); as holder) { · remplace {{ holder }} }</small>
                          } @else {
                            <small>Choisissez d’abord une entreprise.</small>
                          }
                        </span>
                      </label>

                      <label class="leadership-option" [class.is-disabled]="!selectedBranch()">
                        <input type="checkbox" formControlName="isBranchDirector" [attr.disabled]="selectedBranch() && postLeadership() !== 'BRANCH_DIRECTOR' ? null : true" />
                        <span>
                          <strong>Directeur de branche</strong>
                          @if (selectedBranch(); as branch) {
                            <small>Dirige la branche « {{ branch.name }} »@if (otherHolder(branch.directorEmployeeId); as holder) { · remplace {{ holder }} }</small>
                          } @else {
                            <small>Choisissez d’abord une branche.</small>
                          }
                        </span>
                      </label>

                      <label class="leadership-option" [class.is-disabled]="!selectedDepartment()">
                        <input type="checkbox" formControlName="isDepartmentManager" [attr.disabled]="selectedDepartment() && postLeadership() !== 'DEPARTMENT_HEAD' ? null : true" />
                        <span>
                          <strong>Chef de département</strong>
                          @if (selectedDepartment(); as department) {
                            <small>Dirige le département « {{ department.name }} » et valide l’étape « Manager »@if (otherHolder(department.managerEmployeeId); as holder) { · remplace {{ holder }} }</small>
                          } @else {
                            <small>Choisissez d’abord un département.</small>
                          }
                        </span>
                      </label>

                      <label class="leadership-option" [class.is-disabled]="!selectedTeam()">
                        <input type="checkbox" formControlName="isTeamLead" [attr.disabled]="selectedTeam() && postLeadership() !== 'TEAM_LEAD' ? null : true" />
                        <span>
                          <strong>Chef d’équipe</strong>
                          @if (selectedTeam(); as team) {
                            <small>Dirige l’équipe « {{ team.name }} » et valide l’étape « Chef d’équipe »@if (otherHolder(team.leadEmployeeId); as holder) { · remplace {{ holder }} }</small>
                          } @else {
                            <small>Choisissez d’abord une équipe.</small>
                          }
                        </span>
                      </label>
                      @if (teamLead() && selectedTeam()) {
                        <div class="membership-choice" role="radiogroup" aria-label="Place dans l’équipe">
                          <label><input type="radio" formControlName="teamMember" [value]="true" /> Membre de l’équipe et chef</label>
                          <label><input type="radio" formControlName="teamMember" [value]="false" /> Chef uniquement (ne fait pas partie de l’équipe)</label>
                        </div>
                      }
                      @if (anyLeadership()) {
                        <div class="permission-mode" role="radiogroup" aria-labelledby="permission-mode-label">
                          <span class="label-text" id="permission-mode-label">Permissions du responsable</span>
                          <label class="leadership-option">
                            <input type="radio" formControlName="leadershipMode" value="MERGE" />
                            <span>
                              <strong>Fusionner les permissions</strong>
                              <small>Il garde les permissions de son rôle d’origine{{ selectedRoleName() ? ' « ' + selectedRoleName() + ' »' : '' }} et reçoit en plus celles du poste.</small>
                            </span>
                          </label>
                          <label class="leadership-option">
                            <input type="radio" formControlName="leadershipMode" value="REPLACE" />
                            <span>
                              <strong>Remplacer les permissions</strong>
                              <small>Seules les permissions du poste comptent tant qu’il dirige.</small>
                            </span>
                          </label>
                          <small class="field-hint">Son rôle d’origine et ses permissions sont sauvegardés à la nomination et rétablis automatiquement, tels quels, quand il quitte le poste.</small>
                        </div>
                      }
                    </fieldset>
                    @if (editingEmployeeId()) {
                      <div class="field">
                        <label for="employee-status">Statut de la fiche</label>
                        <select id="employee-status" formControlName="status">
                          <option value="ACTIVE">Actif</option>
                          <option value="INACTIVE">Inactif</option>
                        </select>
                      </div>
                    }
                  </div>
                }

                @default {
                  @if (isBalanceStep()) {
                    <app-opening-balances-step
                      [types]="openingTypes()"
                      [hiredAt]="balanceHiredAt()"
                      [(startDate)]="balanceStartDate"
                      [(values)]="openingValues"
                    />
                  } @else if (isJobSheetStep()) {
                    <div class="job-sheet-step">
                      <h3 class="form-section-title">Affectation des fiches <small>(facultatif)</small></h3>
                      <p class="field-hint">
                        Choisissez les fiches fonctionnelles de l’employé : elles lui seront attribuées dès la création.
                        @if (wizardSuggestedCount()) {
                          Les {{ wizardSuggestedCount() }} fiche(s) suggérée(s) d’après le poste, le département ou la fonction sont présélectionnées : vérifiez la sélection.
                        }
                        Vous pourrez aussi le faire plus tard depuis son dossier.
                      </p>
                      <app-job-sheet-picker [sheets]="wizardSheets()" [target]="wizardTarget()" [(selected)]="wizardSheetIds" />
                    </div>
                  }
                }
              }

              @if (addingValue(); as adding) {
                <div class="add-value-panel" role="group" aria-labelledby="add-value-title">
                  <h3 id="add-value-title">Nouvelle valeur · {{ referenceKindLabel(adding.kind) }}</h3>
                  @if (adding.kind === 'skillCategories') {
                    <p class="field-hint">Elle sera ajoutée au domaine sélectionné.</p>
                  }
                  <div class="input-with-action">
                    <input id="add-value-input" [value]="newValueLabel()" (input)="newValueLabel.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); saveNewValue()" placeholder="Ex : Nouvelle valeur…" />
                    <button type="button" class="primary-small" (click)="saveNewValue()" [disabled]="newValueLabel().trim().length < 2 || savingValue()">Ajouter</button>
                    <button type="button" class="secondary" (click)="cancelAddingValue()">Annuler</button>
                  </div>
                  @if (addValueError()) {
                    <small class="field-error">{{ addValueError() }}</small>
                  } @else if (duplicateValue(); as existing) {
                    <small class="field-hint" role="status">« {{ existing.label }} » existe déjà dans cette liste : « Ajouter » la sélectionnera.</small>
                  }
                </div>
              }
            </div>

            @if (formError()) {
              <p class="notice error wizard-error" role="alert">{{ formError() }}</p>
            }

            <div class="wizard-actions">
              <button class="wizard-button wizard-cancel" type="button" (click)="closeEmployeeDialog()">Annuler</button>
              <button class="wizard-button wizard-previous" type="button" (click)="previousStep()" [disabled]="currentStep() === 0 || saving()">Précédent</button>
              <button class="wizard-button wizard-next" type="submit" [disabled]="saving() || identityChecking()">
                @if (identityChecking()) {
                  Vérification…
                } @else if (!isLastStep()) {
                  Suivant
                } @else if (saving()) {
                  Enregistrement…
                } @else {
                  {{ editingEmployeeId() ? 'Enregistrer' : 'Créer l’employé' }}
                }
              </button>
            </div>
          </form>
        </section>
        </dialog>
        <app-origin-role-alert [holder]="originAlert()" (closed)="originAlert.set(null)" />
        </ng-template>
  `,
  styles: `
    .action-icon.has-interim { color: var(--accent-text); }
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
    .page-heading p:last-child,
    .helper-text,
    .empty-state {
      color: var(--text-3);
    }
    .contract-form {
      align-items: center;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(150px, 210px) minmax(180px, 1fr);
      max-width: 820px;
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
      background: var(--accent);
      border: 1px solid var(--accent);
      color: #fff;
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
      border-bottom: 1px solid var(--divider);
      padding: 0.7rem 0.55rem;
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
    .actions {
      white-space: nowrap;
    }
    .status {
      border-radius: 999px;
      display: inline-block;
      font-size: 0.75rem;
      padding: 0.25rem 0.55rem;
      white-space: nowrap;
    }
    .active {
      background: var(--success-soft);
      color: var(--success-text);
    }
    .inactive {
      background: var(--surface-3);
      color: var(--text-3);
    }
    .profile-grid {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      margin: 1rem 0 0;
    }
    .profile-grid dt {
      color: var(--text-3);
      font-size: 0.8rem;
    }
    .profile-grid dd {
      color: var(--text);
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
      border-top: 1px solid var(--divider);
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
      color: var(--text-3);
    }
    .history-list {
      border-left: 2px solid var(--accent-line);
      margin-left: 0.4rem;
      padding-left: 1rem;
    }
    .history-item {
      border-bottom: 1px solid var(--divider);
      display: grid;
      gap: 0.3rem;
      padding: 0.75rem 0;
    }
    .history-item span {
      color: var(--text-3);
      font-size: 0.82rem;
    }
    .empty-state {
      padding: 0.75rem 0;
    }
    @media (max-width: 650px) {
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
      color: var(--text);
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
      color: var(--text-3);
      display: flex;
      font-size: 0.7rem;
      font-weight: 750;
      gap: 0.55rem;
      letter-spacing: 0.11em;
      margin: 0 0 0.6rem;
      text-transform: uppercase;
    }
    .eyebrow > span:first-child {
      background: var(--accent);
      border-radius: 50%;
      height: 0.45rem;
      width: 0.45rem;
    }
    .eyebrow-divider { color: var(--text-4); font-weight: 500; }
    .page-heading h1 {
      color: var(--text);
      font-size: clamp(1.7rem, 2vw, 2.2rem);
      font-weight: 750;
      letter-spacing: -0.045em;
      line-height: 1.12;
      margin: 0 0 0.55rem;
    }
    .page-description,
    .directory-heading p,
    .helper-text,
    .empty-state { color: var(--text-3); }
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
    .button-primary { background: var(--accent); box-shadow: 0 5px 12px color-mix(in srgb, var(--accent) 16%, transparent); color: #fff; }
    .button-primary:hover:not(:disabled) { background: var(--accent); box-shadow: 0 7px 16px color-mix(in srgb, var(--accent) 23%, transparent); transform: translateY(-1px); }
    .button-outline { background: var(--surface); border-color: var(--accent-line); color: var(--text-2); }
    .button-outline:hover:not(:disabled), .button-quiet:hover:not(:disabled) { background: var(--surface-2); border-color: var(--accent-line); color: var(--accent-text); }
    .button-quiet { background: transparent; border-color: var(--accent-line); color: var(--text-3); }
    .button:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible { outline: 3px solid color-mix(in srgb, var(--accent) 25%, transparent); outline-offset: 2px; }
    .summary-grid { display: grid; gap: 1rem; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .summary-card, .panel { background: var(--surface); border: 1px solid var(--line); border-radius: 1rem; box-shadow: var(--shadow-md); }
    .summary-card { align-items: center; display: flex; gap: 0.9rem; min-width: 0; padding: 1.1rem 1.2rem; }
    .summary-icon { align-items: center; border-radius: 0.8rem; display: inline-flex; flex: 0 0 auto; height: 2.7rem; justify-content: center; width: 2.7rem; }
    .summary-icon svg { height: 1.35rem; width: 1.35rem; }
    .icon-blue { background: var(--accent-soft); color: var(--accent-text); }
    .icon-green { background: var(--success-soft); color: var(--success-text); }
    .icon-violet { background: var(--violet-soft); color: var(--violet-text); }
    .summary-content { display: grid; gap: 0.12rem; min-width: 0; }
    .summary-label { color: var(--text-3); font-size: 0.78rem; font-weight: 600; }
    .summary-content strong { color: var(--text); font-size: 1.55rem; font-weight: 750; letter-spacing: -0.04em; line-height: 1.2; }
    .summary-content small { color: var(--text-4); font-size: 0.72rem; }
    .panel { margin: 0; padding: 1.35rem 1.5rem; }
    .employee-dialog {
      background: var(--surface);
      border: 0;
      border-radius: 1rem;
      color: inherit;
      margin: auto;
      max-height: calc(100dvh - 2rem);
      max-width: none;
      overflow-x: hidden;
      overflow-y: auto;
      padding: 0;
      scrollbar-color: var(--surface-4) var(--surface);
      scrollbar-width: thin;
      width: min(1000px, calc(100vw - 2rem));
    }
    .employee-dialog::-webkit-scrollbar { width: 0.65rem; }
    .employee-dialog::-webkit-scrollbar-track { background: var(--surface); border-radius: 999px; }
    .employee-dialog::-webkit-scrollbar-thumb { background: var(--surface-4); border: 2px solid var(--surface); border-radius: 999px; }
    .employee-dialog::backdrop { backdrop-filter: blur(3px); background: rgb(17 28 50 / 52%); }
    .profile-dialog {
      background: var(--surface);
      border: 0;
      border-radius: 1rem;
      box-shadow: var(--shadow-lg);
      color: inherit;
      margin: auto;
      max-height: calc(100dvh - 2rem);
      max-width: none;
      overflow-x: hidden;
      overflow-y: auto;
      padding: 0;
      scrollbar-color: var(--surface-4) var(--surface);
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
    .dialog-card { border-radius: inherit; box-shadow: var(--shadow-lg); padding: 1.5rem; }
    .modal-close { align-items: center; background: var(--surface-2); border: 1px solid var(--line); border-radius: 0.65rem; color: var(--text-3); display: inline-flex; flex: 0 0 auto; height: 2.4rem; justify-content: center; padding: 0; width: 2.4rem; }
    .modal-close:hover { background: var(--surface-3); color: var(--accent-text); }
    .modal-close svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-width: 1.8; width: 1.1rem; }
    .panel h2 { color: var(--text); font-size: 1.05rem; letter-spacing: -0.02em; margin: 0; }
    .section-title { align-items: flex-start; margin-bottom: 1.25rem; }
    .section-title > div { display: grid; gap: 0.35rem; }
    .helper-text { font-size: 0.85rem; line-height: 1.5; margin: 0; max-width: 760px; }
    .contract-form { align-items: center; gap: 0.7rem 1rem; grid-template-columns: minmax(135px, 190px) minmax(180px, 1fr); max-width: 900px; }
    input, select, textarea { border-color: var(--accent-line); border-radius: 0.65rem; min-height: 2.7rem; padding: 0.62rem 0.75rem; transition: border-color 150ms ease, box-shadow 150ms ease; }
    input:focus, select:focus, textarea:focus { border-color: var(--accent-line); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 10%, transparent); outline: 0; }
    label { color: var(--text-2); font-size: 0.82rem; font-weight: 620; }
    .form-actions button, .upload-row button { border-radius: 0.65rem; font-size: 0.84rem; font-weight: 650; min-height: 2.55rem; padding: 0.58rem 0.85rem; }
    .form-actions .secondary { background: var(--surface); border-color: var(--line); color: var(--text-2); }
    .secondary, .danger { border-radius: 0.6rem; font-size: 0.78rem; font-weight: 620; min-height: 2.25rem; padding: 0.45rem 0.65rem; }
    .directory-heading { align-items: center; display: flex; justify-content: space-between; }
    .directory-title-line { align-items: center; display: flex; gap: 0.65rem; }
    .directory-heading p { font-size: 0.84rem; line-height: 1.5; margin: 0.35rem 0 0; }
    .count-badge { align-items: center; background: var(--accent-soft); border-radius: 999px; color: var(--accent-text); display: inline-flex; font-size: 0.76rem; font-weight: 700; justify-content: center; min-width: 1.75rem; padding: 0.25rem 0.55rem; }
    .directory-toolbar { align-items: center; border-bottom: 1px solid var(--divider); display: flex; flex-wrap: wrap; gap: 0.85rem; justify-content: space-between; margin: 1rem -1.5rem 0; padding: 0.85rem 1.5rem; }
    .search-field { align-items: center; background: var(--surface); border: 1px solid var(--accent-line); border-radius: 0.65rem; color: var(--text-4); display: flex; gap: 0.6rem; min-height: 2.65rem; padding: 0 0.75rem; width: min(100%, 27rem); }
    .search-field input { background: transparent; border: 0; box-shadow: none; color: var(--text); font-size: 0.84rem; min-height: 2.5rem; outline: 0; padding: 0; }
    .search-field input:focus-visible { outline: 0; }
    .filter-tabs { background: var(--surface-2); border: 1px solid var(--divider); border-radius: 0.7rem; display: inline-flex; gap: 0.2rem; padding: 0.22rem; }
    .filter-tab { background: transparent; border: 1px solid transparent; border-radius: 0.5rem; color: var(--text-3); font-size: 0.78rem; font-weight: 630; min-height: 2rem; padding: 0.38rem 0.62rem; }
    .filter-tab span { color: var(--text-4); font-size: 0.72rem; margin-left: 0.2rem; }
    .filter-tab.is-selected { background: var(--surface); border-color: var(--line); box-shadow: var(--shadow-xs); color: var(--accent-text); }
    .table-wrap { margin: 0 -1.5rem; }
    table { min-width: 860px; }
    th { background: var(--surface-2); color: var(--text-3); font-size: 0.69rem; font-weight: 720; letter-spacing: 0.07em; padding: 0.8rem 1rem; text-transform: uppercase; vertical-align: middle; }
    td { color: var(--text-2); font-size: 0.82rem; padding: 0.85rem 1rem; vertical-align: middle; }
    tbody tr { transition: background-color 130ms ease; }
    tbody tr:hover { background: var(--surface); }
    .employee-identity { align-items: center; display: flex; gap: 0.7rem; min-width: 180px; }
    .avatar { align-items: center; background: linear-gradient(145deg, var(--accent-soft), var(--accent-soft)); border: 1px solid var(--accent-line); border-radius: 0.7rem; color: var(--accent-text); display: inline-flex; flex: 0 0 auto; font-size: 0.72rem; font-weight: 750; height: 2.35rem; justify-content: center; width: 2.35rem; }
    .employee-copy { display: grid; gap: 0.2rem; min-width: 0; }
    .employee-copy strong { color: var(--text); font-size: 0.83rem; font-weight: 680; }
    .employee-copy small { color: var(--text-4); font-size: 0.73rem; overflow-wrap: anywhere; }
    .actions { align-items: center; }
    .status { align-items: center; display: inline-flex; font-size: 0.74rem; font-weight: 650; padding: 0.32rem 0.65rem; }
    .status.active { background: var(--success-soft); color: var(--success-text); }
    .status.inactive { background: var(--surface-3); color: var(--text-3); }
    .directory-footer { border-top: 1px solid var(--divider); color: var(--text-4); font-size: 0.76rem; padding: 0.8rem 0 0; }
    .empty-state { line-height: 1.5; padding: 2.5rem 1rem; text-align: center; }
    .empty-state h3 { color: var(--text); font-size: 0.98rem; margin: 0 0 0.35rem; }
    .empty-state p { font-size: 0.84rem; margin: 0 0 0.9rem; }
    .notice { border-radius: 0.7rem; margin: 0; padding: 0.85rem 1rem; }
    .profile-panel { border-color: var(--accent-line); }
    .profile-grid { gap: 1rem 1.5rem; }
    .profile-grid > div { background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.7rem; padding: 0.85rem; }
    .profile-grid dt { color: var(--text-3); font-size: 0.72rem; font-weight: 650; }
    .profile-grid dd { color: var(--text); font-size: 0.86rem; font-weight: 570; }
    .profile-workspace { display: grid; min-width: 0; }
    .profile-header { align-items: center; background: var(--surface); border: 1px solid var(--line); border-radius: 1rem 1rem 0 0; box-shadow: var(--shadow-md); display: flex; gap: 1rem; justify-content: space-between; padding: 1.2rem 1.5rem; }
    .profile-eyebrow { color: var(--text-3); font-size: 0.66rem; font-weight: 750; letter-spacing: 0.11em; margin: 0 0 0.35rem; }
    .profile-heading-copy h2 { color: var(--text); font-size: 1.1rem; letter-spacing: -0.025em; margin: 0; }
    .profile-heading-copy > p:last-child { color: var(--text-3); font-size: 0.82rem; margin: 0.35rem 0 0; }
    .profile-heading-copy > p:last-child span { color: var(--text-4); padding: 0 0.2rem; }
    .profile-header-actions { align-items: center; display: flex; gap: 0.65rem; }
    .profile-tabs { background: var(--surface); border: 1px solid var(--line); border-top: 0; display: flex; gap: 0.25rem; overflow-x: auto; padding: 0.55rem 1.25rem; }
    .profile-tabs button { background: transparent; border: 1px solid transparent; border-radius: 0.55rem; color: var(--text-3); cursor: pointer; flex: 0 0 auto; font-size: 0.8rem; font-weight: 650; min-height: 2.3rem; padding: 0.48rem 0.8rem; }
    .profile-tabs button:hover { background: var(--surface-2); color: var(--accent-text); }
    .profile-tabs button.is-active { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
    .profile-tabs button span { background: rgb(255 255 255 / 75%); border-radius: 999px; font-size: 0.7rem; margin-left: 0.25rem; padding: 0.1rem 0.35rem; }
    .profile-workspace > .panel { border-radius: 0 0 1rem 1rem; border-top: 0; }
    .profile-workspace .contract-form { max-width: none; }
    .managed-row, .history-item { border-color: var(--divider); }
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
  /** Pagination du tableau (employés). */
  readonly employeesPager = pager(() => this.filteredEmployees());
  /**
   * Lien « /employees?focus=<id> » (ex. alerte « rôle d'origine manquant ») : affiche la page de
   * l'annuaire qui contient l'employé ; la ligne défile jusqu'à l'écran et est mise en surbrillance.
   */
  readonly revealEmployee = revealFocus((id) => {
    if (this.preset()) return;
    this.closeEmployeeDialog();
    const match = (employee: EmployeeRecord) => employee.id === id;
    if (this.employeesPager.reveal(match)) return;
    // Masqué par la recherche ou le filtre de statut : on les retire.
    if (untracked(() => this.employees().some(match))) {
      untracked(() => this.clearFilters());
      this.employeesPager.reveal(match);
    }
  });
  @ViewChild('employeeDialog') private employeeDialog?: ElementRef<HTMLDialogElement>;
  /** Popup de l'organigramme : création avec affectation et poste imposés. */
  readonly preset = input<EmployeePreset | null>(null);
  /** Employé créé depuis la popup (avec ses identifiants de connexion). */
  readonly created = output<SavedEmployee>();
  /** Popup fermée (après création ou annulation). */
  readonly closed = output<void>();
  @ViewChild('profileDialog') private profileDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild(PhotoCropperComponent) private photoCropper?: PhotoCropperComponent;

  private readonly api = inject(EmployeesApiService);
  private readonly jobSheetsApi = inject(JobSheetsApiService);
  private readonly accountEvents = inject(AccountEventsService);

  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formErrors = inject(FormErrorService);
  readonly auth = inject(AuthService);
  /** Créer, modifier et désactiver les employés. */
  readonly isManager = () => this.auth.hasPermission('employee.manage');
  readonly canReadJobSheets = () => this.auth.hasPermission('jobsheet.read');
  readonly canManageJobSheets = () => this.auth.hasPermission('jobsheet.manage');
  /** Annuaire et fiches de tous (lecture seule, ou gestion qui l'inclut). */
  readonly canViewAll = () => this.auth.hasPermission('employee.all.read');
  readonly canEditContracts = () => this.auth.hasPermission('employee.contract.manage');
  readonly canEditDocuments = () => this.auth.hasPermission('employee.document.manage');

  readonly employees = signal<EmployeeRecord[]>([]);
  readonly selectedEmployee = signal<EmployeeRecord | null>(null);
  /** Employé dont on choisit l'intérimaire (fenêtre ouverte). */
  readonly interimFor = signal<EmployeeRecord | null>(null);
  /** Employé parti à réactiver (fenêtre de réintégration). */
  readonly reinstateFor = signal<EmployeeRecord | null>(null);
  readonly profileTab = signal<ProfileTab>('overview');
  readonly editingEmployeeId = signal<string | null>(null);
  readonly editingContractId = signal<string | null>(null);
  readonly selectedFile = signal<File | null>(null);
  // ── Photo de la fiche ──
  /** Aperçu dans le formulaire (adresse locale de l'image). */
  readonly photoPreview = signal('');
  readonly photoError = signal('');
  /** Photo choisie, envoyée après l'enregistrement de la fiche. */
  private photoFile: File | null = null;
  /** Image d'origine (fichier choisi ou photo actuelle), pour réajuster le recadrage. */
  private photoSource: Blob | null = null;
  /** Image en cours de recadrage, retenue seulement si l'utilisateur valide. */
  private pendingPhotoSource: Blob | null = null;
  /** Photo existante retirée dans le formulaire. */
  private photoRemoved = false;
  /** Photo affichée dans le dossier de l'employé. */
  readonly dossierPhoto = signal('');
  private readonly dossierPhotoLoader = effect(() => {
    const employee = this.selectedEmployee();
    untracked(() => {
      this.setObjectUrl(this.dossierPhoto, '');
      if (employee?.photoUpdatedAt) {
        this.api.photo(employee.id).subscribe({
          next: (blob) => {
            if (this.selectedEmployee()?.id === employee.id) {
              this.setObjectUrl(this.dossierPhoto, URL.createObjectURL(blob));
            }
          },
          error: () => undefined,
        });
      }
    });
  });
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
        employee.user?.username ?? '',
        employee.cin ?? '',
        this.roleName(employee),
        employee.company?.name ?? '',
        employee.branch?.name ?? '',
        employee.department?.name ?? '',
        employee.team?.name ?? '',
      ]
        .join(' ')
        .toLocaleLowerCase();
      return matchesStatus && (!query || searchableText.includes(query));
    });
  });

  /** Date du jour (AAAA-MM-JJ), borne des dates passées. */
  readonly today = new Date().toISOString().slice(0, 10);

  readonly employeeForm = new FormGroup(
    {
      lastName: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(100)] }),
      firstName: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(100)] }),
      username: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(40), Validators.pattern(USERNAME_PATTERN)] }),
      birthDate: new FormControl('', { nonNullable: true, validators: [Validators.required, ageValidator(MIN_AGE, MAX_AGE)] }),
      cin: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.pattern(/^\d{8}$/)] }),
      address: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(500)] }),
      email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email, Validators.maxLength(254)] }),
      phone: new FormControl('', { nonNullable: true, validators: [Validators.required, phoneValidator] }),
      gender: new FormControl('', { nonNullable: true }),
      birthPlace: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] }),
      nationality: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(80)] }),
      maritalStatus: new FormControl('', { nonNullable: true }),
      childrenCount: new FormControl<string | number>('', { nonNullable: true, validators: [Validators.min(0), Validators.max(30)] }),
      cinIssuedAt: new FormControl('', { nonNullable: true }),
      cinIssuedPlace: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] }),
      passportNumber: new FormControl('', { nonNullable: true, validators: [Validators.pattern(/^[A-Za-z0-9]{5,20}$/)] }),
      passportExpiresAt: new FormControl('', { nonNullable: true }),
      cnssNumber: new FormControl('', { nonNullable: true, validators: [Validators.pattern(/^[0-9A-Za-z-]{4,20}$/)] }),
      rib: new FormControl('', { nonNullable: true, validators: [Validators.pattern(/^\d{20}$/)] }),
      monthlyGrossSalary: new FormControl<string | number>('', { nonNullable: true, validators: [Validators.min(0), Validators.max(1000000)] }),
      degreeLevelId: new FormControl('', { nonNullable: true }),
      degreeNameId: new FormControl('', { nonNullable: true }),
      institutionId: new FormControl('', { nonNullable: true }),
      roleId: new FormControl('', { nonNullable: true }),
      skillDomainId: new FormControl('', { nonNullable: true }),
      skillCategoryIds: new FormControl<string[]>([], { nonNullable: true }),
      hiredAt: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
      experienceId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
      contractTypeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
      qualificationIds: new FormControl<string[]>([], { nonNullable: true }),
      companyId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
      branchId: new FormControl('', { nonNullable: true }),
      // Facultatif : un employé peut n'être rattaché qu'à l'entreprise (ou à une branche).
      departmentId: new FormControl('', { nonNullable: true }),
      teamId: new FormControl('', { nonNullable: true }),
      // Responsabilités : indépendantes du rattachement (un chef peut aussi être membre d'une équipe).
      isCompanyDirector: new FormControl(false, { nonNullable: true }),
      isBranchDirector: new FormControl(false, { nonNullable: true }),
      isDepartmentManager: new FormControl(false, { nonNullable: true }),
      isTeamLead: new FormControl(false, { nonNullable: true }),
      /** Chef d'équipe : membre de l'équipe (true) ou chef uniquement (false). */
      teamMember: new FormControl(true, { nonNullable: true }),
      status: new FormControl<EmployeeStatus>('ACTIVE', { nonNullable: true }),
      /**
       * Liste « Poste » affichée : un poste (= roleId) ou une responsabilité (« LEAD:<code> »).
       * Pour une responsabilité, roleId reste son rôle d'origine (choisi à part).
       */
      post: new FormControl('', { nonNullable: true }),
      /** Responsable : permissions du rôle d'origine fusionnées ou remplacées. */
      leadershipMode: new FormControl<LeadershipPermissionMode>('MERGE', { nonNullable: true }),
    },
    { validators: hiredAfterBirthValidator },
  );

  /** Listes « simples » de la section Formation (select + bouton d'ajout). */
  readonly educationFields: ReferenceField[] = [
    { control: 'degreeLevelId', kind: 'degreeLevels', label: 'Niveau d’études', placeholder: 'Sélectionner le niveau…' },
    { control: 'degreeNameId', kind: 'degreeNames', label: 'Spécialité', placeholder: 'Sélectionner la spécialité…' },
    { control: 'institutionId', kind: 'institutions', label: 'Établissement', placeholder: 'Sélectionner l’établissement…' },
  ];

  /** Listes de la section Informations professionnelles (le poste est traité à part). */
  readonly professionalFields: ReferenceField[] = [
    { control: 'experienceId', kind: 'experiences', label: 'Expérience', placeholder: 'Sélectionner l’expérience…', required: true },
    { control: 'contractTypeId', kind: 'contractTypes', label: 'Type de contrat', placeholder: 'Sélectionner le contrat…', required: true },
  ];

  /** Étapes de l'assistant et champs validés à chacune (création et modification). */
  private readonly baseFormSteps: readonly FormStep[] = [
    {
      title: 'Identité',
      controls: [
        'lastName', 'firstName', 'username', 'birthDate', 'birthPlace', 'gender', 'nationality', 'maritalStatus',
        'childrenCount', 'cin', 'cinIssuedAt', 'cinIssuedPlace', 'passportNumber', 'passportExpiresAt',
        'address', 'email', 'phone',
      ],
    },
    {
      title: 'Formation et compétences',
      controls: ['degreeLevelId', 'degreeNameId', 'institutionId', 'skillDomainId', 'skillCategoryIds'],
    },
    {
      title: 'Poste',
      controls: ['hiredAt', 'experienceId', 'contractTypeId', 'post', 'roleId', 'monthlyGrossSalary', 'cnssNumber', 'rib', 'qualificationIds'],
    },
    {
      title: 'Affectation',
      controls: ['companyId', 'branchId', 'departmentId', 'teamId', 'isCompanyDirector', 'isBranchDirector', 'isDepartmentManager', 'isTeamLead', 'teamMember', 'leadershipMode', 'status'],
    },
  ];
  /** Étape « Soldes initiaux » : à la création, date d'initialisation et solde de départ des congés. */
  private readonly balanceStep: FormStep = { title: 'Soldes initiaux', controls: [] };
  readonly showBalanceStep = computed(() => !this.editingEmployeeId());
  /** Étape facultative « Fiches » : à la création, pour qui peut attribuer des fiches. */
  private readonly jobSheetStep: FormStep = { title: 'Fiches', controls: [] };
  readonly showJobSheetStep = computed(
    () => !this.editingEmployeeId() && this.auth.hasPermission('jobsheet.manage'),
  );
  get formSteps(): readonly FormStep[] {
    return [
      ...this.baseFormSteps,
      ...(this.showBalanceStep() ? [this.balanceStep] : []),
      ...(this.showJobSheetStep() ? [this.jobSheetStep] : []),
    ];
  }
  readonly isBalanceStep = computed(() => this.formSteps[this.currentStep()] === this.balanceStep);
  readonly isJobSheetStep = computed(() => this.formSteps[this.currentStep()] === this.jobSheetStep);
  /** Soldes initiaux : date d'initialisation, saisies par type, types de l'entreprise choisie. */
  readonly balanceStartDate = signal('');
  readonly openingValues = signal<OpeningValues>({});
  readonly openingTypes = signal<EffectiveOpeningType[]>([]);
  readonly balanceHiredAt = signal('');
  /** Fiches actives proposées, fiches choisies, et le profil qui sert aux suggestions. */
  readonly wizardSheets = signal<JobSheet[]>([]);
  readonly wizardSheetIds = signal<string[]>([]);
  readonly wizardTarget = signal<SheetTarget>({});
  private wizardSheetsPreselected = false;
  readonly currentStep = signal(0);
  readonly isLastStep = computed(() => this.currentStep() === this.formSteps.length - 1);

  readonly maxBirthDate = isoDateYearsAgo(MIN_AGE);
  readonly minBirthDate = isoDateYearsAgo(MAX_AGE + 1);

  readonly referenceData = signal<EmployeeReferenceData>(EMPTY_REFERENCE_DATA);
  readonly formError = signal('');
  readonly createdAccount = signal<(CreatedAccount & { fullName: string }) | null>(null);
  readonly passwordCopied = signal(false);
  readonly usernameState = signal<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  /** Vérification serveur des identifiants uniques en cours (bouton « Suivant » de l'étape Identité). */
  readonly identityChecking = signal(false);
  readonly addingValue = signal<{ kind: ReferenceKind; control: ReferenceControl } | null>(null);
  readonly newValueLabel = signal('');
  readonly addValueError = signal('');
  readonly savingValue = signal(false);
  /** Vrai dès que l'utilisateur modifie le nom d'utilisateur à la main : on ne l'écrase plus. */
  private usernameEdited = false;
  private readonly usernameChecks = new Subject<string>();
  private readonly suggestRequests = new Subject<void>();

  // Valeurs du formulaire exposées en signaux (application sans zone.js).
  readonly selectedCompanyId = toSignal(this.employeeForm.controls.companyId.valueChanges, { initialValue: '' });
  readonly selectedBranchId = toSignal(this.employeeForm.controls.branchId.valueChanges, { initialValue: '' });
  readonly selectedDepartmentId = toSignal(this.employeeForm.controls.departmentId.valueChanges, { initialValue: '' });
  readonly selectedRoleId = toSignal(this.employeeForm.controls.roleId.valueChanges, { initialValue: '' });
  readonly selectedRoleName = computed(
    () => this.referenceData().roles.find((role) => role.id === this.selectedRoleId())?.name ?? '',
  );
  /** Spécialités proposées : uniquement celles du poste choisi. */
  readonly posteQualifications = computed(() => {
    const roleId = this.selectedRoleId();
    const all = this.referenceData().qualifications;
    return {
      own: roleId ? all.filter((item) => item.roleId === roleId) : [],
    };
  });
  readonly selectedQualificationIds = toSignal(this.employeeForm.controls.qualificationIds.valueChanges, {
    initialValue: [] as string[],
  });
  readonly newSpecialty = signal('');
  readonly savingSpecialty = signal(false);
  readonly specialtyError = signal('');
  /** Spécialités typiques du poste choisi (d'après son nom), pas encore dans la liste. */
  readonly specialtySuggestions = computed(() => {
    const existing = new Set(this.referenceData().qualifications.map((item) => normalize(item.label)));
    return suggestSpecialties(this.selectedRoleName()).filter((label) => !existing.has(normalize(label)));
  });
  readonly selectedDomainId = toSignal(this.employeeForm.controls.skillDomainId.valueChanges, { initialValue: '' });
  readonly selectedCategoryIds = toSignal(this.employeeForm.controls.skillCategoryIds.valueChanges, { initialValue: [] as string[] });
  private readonly nameValues = toSignal(
    this.employeeForm.valueChanges.pipe(
      map(() => `${this.employeeForm.controls.lastName.value}|${this.employeeForm.controls.firstName.value}`),
      distinctUntilChanged(),
    ),
    { initialValue: '|' },
  );

  /** Branches de l'entreprise choisie. */
  readonly companyBranches = computed(() =>
    this.referenceData().branches.filter((branch) => branch.companyId === this.selectedCompanyId()),
  );

  /** Départements de l'entreprise choisie, rattachés à la branche choisie (ou sans branche). */
  readonly availableDepartments = computed(() => {
    const branchId = this.selectedBranchId() || null;
    return this.referenceData().departments.filter(
      (department) =>
        department.companyId === this.selectedCompanyId() &&
        (department.branchId ?? null) === branchId,
    );
  });

  /** Équipes du département choisi. */
  readonly departmentTeams = computed(() =>
    this.referenceData().teams.filter((team) => team.departmentId === this.selectedDepartmentId()),
  );

  readonly selectedTeamId = toSignal(this.employeeForm.controls.teamId.valueChanges, { initialValue: '' });
  readonly teamLead = toSignal(this.employeeForm.controls.isTeamLead.valueChanges, { initialValue: false });
  private readonly companyDirector = toSignal(this.employeeForm.controls.isCompanyDirector.valueChanges, { initialValue: false });
  private readonly branchDirector = toSignal(this.employeeForm.controls.isBranchDirector.valueChanges, { initialValue: false });
  private readonly departmentManager = toSignal(this.employeeForm.controls.isDepartmentManager.valueChanges, { initialValue: false });
  /** Il dirige au moins une unité : le mode des permissions est proposé. */
  readonly anyLeadership = computed(
    () => this.companyDirector() || this.branchDirector() || this.departmentManager() || this.teamLead(),
  );
  /** Responsable remplacé sans rôle d'origine : alerte avant l'enregistrement. */
  readonly originAlert = signal<OriginRoleHolder | null>(null);
  private accountRequired = true;

  /** Poste choisi dans la liste ; responsabilité (Directeur / Chef) le cas échéant. */
  private readonly selectedPost = toSignal(this.employeeForm.controls.post.valueChanges, { initialValue: '' });
  readonly postLeadership = computed(() => leadershipCodeOf(this.selectedPost()));
  readonly postLeadershipInfo = computed(() => {
    const code = this.postLeadership();
    const info = LEADERSHIP_POSTS.find((item) => item.code === code);
    return info ? { ...info, label: this.leadershipPostName(info.code) } : null;
  });
  /** Responsabilités de la liste « Poste » (noms réglés dans « Rôles et permissions »). */
  readonly leadershipPostOptions = computed(() =>
    LEADERSHIP_POSTS.map((item) => ({ value: LEADERSHIP_PREFIX + item.code, label: this.leadershipPostName(item.code) })),
  );
  /** Responsabilité imposée par la liste « Poste » (sa case est cochée et verrouillée). */
  private forcedLeadership: LeadershipCode | null = null;

  /** Unités sélectionnées dans l'affectation, que l'employé peut diriger. */
  readonly selectedCompany = computed(
    () => this.referenceData().companies.find((company) => company.id === this.selectedCompanyId()) ?? null,
  );
  readonly selectedBranch = computed(() =>
    this.referenceData().branches.find((branch) => branch.id === this.selectedBranchId()) ?? null,
  );
  readonly selectedDepartment = computed(() =>
    this.referenceData().departments.find((department) => department.id === this.selectedDepartmentId()) ?? null,
  );
  readonly selectedTeam = computed(() =>
    this.referenceData().teams.find((team) => team.id === this.selectedTeamId()) ?? null,
  );

  readonly domainCategories = computed(() =>
    this.referenceData().skillCategories.filter(
      (category) => category.skillDomainId === this.selectedDomainId(),
    ),
  );

  readonly canSuggestUsername = computed(() => {
    const [lastName, firstName] = this.nameValues().split('|');
    return Boolean(lastName.trim() || firstName.trim());
  });

  /** Le rôle est obligatoire à la création et pour une fiche qui a déjà un compte. */
  readonly roleRequired = computed(
    () => !this.editingEmployeeId() || Boolean(this.selectedEmployee()?.user),
  );
  readonly usernameRequired = computed(() => this.roleRequired());

  readonly contractForm = new FormGroup({
    contractType: new FormControl('CDI', { nonNullable: true, validators: [Validators.required] }),
    startDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    endDate: new FormControl('', { nonNullable: true }),
    trialPeriodEnd: new FormControl('', { nonNullable: true }),
    weeklyHours: new FormControl<number | null>(null, [Validators.min(0), Validators.max(168)]),
    status: new FormControl<EmploymentContractStatus>('DRAFT', { nonNullable: true }),
    notes: new FormControl('', { nonNullable: true }),
  });

  ngOnInit(): void {
    this.setupUsernameAutomation();
    // Un poste choisi (hors responsabilité) est le rôle de l'employé : la liste « Poste » le suit.
    this.employeeForm.controls.roleId.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((roleId) => {
      const post = this.employeeForm.controls.post;
      if (!leadershipCodeOf(post.value) && post.value !== roleId) post.setValue(roleId);
    });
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
    if (!this.canViewAll()) {
      this.api.ownProfile().subscribe({
        next: (employee) => this.selectedEmployee.set(employee),
        error: () => this.error.set('Impossible de charger votre dossier employé.'),
        complete: () => this.loading.set(false),
      });
      return;
    }
    forkJoin({
      employees: this.api.list(),
      reference: this.api.referenceData(),
    }).subscribe({
      next: (result) => {
        this.employees.set(result.employees);
        this.referenceData.set(result.reference);
        if (selectId && result.employees.some((employee) => employee.id === selectId)) {
          this.selectEmployee(selectId, false);
        } else if (selectId) {
          this.selectedEmployee.set(null);
        }
      },
      error: () => this.error.set('Impossible de charger les employés et les listes du formulaire.'),
      complete: () => {
        this.loading.set(false);
        const preset = this.preset();
        if (preset) {
          // La fenêtre de la popup est déjà rendue (elle ne dépend pas du chargement).
          this.openPreset(preset);
        } else {
          this.openCreationFromLink();
        }
      },
    });
  }

  /** Remplace une adresse d'image locale en libérant l'ancienne. */
  private setObjectUrl(target: { (): string; set(value: string): void }, url: string): void {
    const previous = target();
    if (previous.startsWith('blob:')) URL.revokeObjectURL(previous);
    target.set(url);
  }

  private resetPhoto(employee?: EmployeeRecord): void {
    this.photoFile = null;
    this.photoSource = null;
    this.photoRemoved = false;
    this.photoError.set('');
    this.setObjectUrl(this.photoPreview, '');
    if (employee?.photoUpdatedAt) {
      this.api.photo(employee.id).subscribe({
        next: (blob) => {
          if (this.editingEmployeeId() === employee.id && !this.photoFile && !this.photoRemoved) {
            this.photoSource = blob;
            this.setObjectUrl(this.photoPreview, URL.createObjectURL(blob));
          }
        },
        error: () => undefined,
      });
    }
  }

  onPhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > PHOTO_SOURCE_MAX_BYTES) {
      this.photoError.set('La photo doit être une image PNG, JPEG ou WebP de 10 Mo maximum.');
      return;
    }
    this.photoError.set('');
    // La photo n'est retenue qu'une fois recadrée et validée.
    this.pendingPhotoSource = file;
    this.photoCropper?.open(file);
  }

  /** Recadre à nouveau, à partir de l'image d'origine. */
  adjustPhoto(): void {
    const source = this.photoSource ?? this.photoFile;
    if (!source) return;
    this.pendingPhotoSource = source;
    this.photoCropper?.open(source);
  }

  /** Photo recadrée validée : elle sera envoyée à l'enregistrement de la fiche. */
  onPhotoCropped(file: File): void {
    this.photoSource = this.pendingPhotoSource ?? this.photoSource;
    this.pendingPhotoSource = null;
    this.photoError.set('');
    this.photoFile = file;
    this.photoRemoved = false;
    this.setObjectUrl(this.photoPreview, URL.createObjectURL(file));
  }

  removePhoto(): void {
    this.photoFile = null;
    this.photoSource = null;
    this.photoRemoved = true;
    this.photoError.set('');
    this.setObjectUrl(this.photoPreview, '');
  }

  /** Après l'enregistrement de la fiche : envoie ou retire la photo si elle a changé. */
  private savePhoto(employee: EmployeeRecord, hadPhoto: boolean): Observable<unknown> {
    // L'en-tête se met à jour si c'est la photo de l'utilisateur connecté.
    if (this.photoFile) return this.api.uploadPhoto(employee.id, this.photoFile).pipe(tap(() => this.accountEvents.identityChanged()));
    if (this.photoRemoved && hadPhoto) return this.api.deletePhoto(employee.id).pipe(tap(() => this.accountEvents.identityChanged()));
    return of(null);
  }

  newEmployee(): void {
    this.resetPhoto();
    this.editingEmployeeId.set(null);
    this.selectedEmployee.set(null);
    this.usernameEdited = false;
    this.usernameState.set('idle');
    this.unlockPreset();
    this.employeeForm.reset(EMPTY_EMPLOYEE_FORM);
    this.forcedLeadership = null;
    this.applyAccountValidators(true);
    this.applyPostRules();
    this.currentStep.set(0);
    this.cancelAddingValue();
    this.formError.set('');
    this.success.set('');
    this.error.set('');
    this.resetWizardSheets();
    this.balanceStartDate.set('');
    this.openingValues.set({});
    this.openingTypes.set([]);
    this.openEmployeeDialog();
  }

  /**
   * En arrivant à l'étape « Soldes initiaux » : types à solde de l'entreprise choisie (les saisies
   * sont gardées) ; date d'initialisation par défaut : aujourd'hui, ou l'embauche si elle est après.
   */
  private enterBalanceStep(): void {
    const value = this.employeeForm.getRawValue();
    this.balanceHiredAt.set(value.hiredAt);
    this.openingTypes.set(openingTypesFor(this.referenceData().leaveTypes ?? [], value.companyId));
    if (!this.balanceStartDate()) {
      const today = localIsoToday();
      this.balanceStartDate.set(value.hiredAt && value.hiredAt > today ? value.hiredAt : today);
    }
  }

  /** Date obligatoire (au plus tôt l'embauche) et saisies valides. */
  private balanceStepError(): string {
    const start = openingStartError(this.balanceStartDate(), this.employeeForm.controls.hiredAt.value);
    if (start) return start;
    const invalid = this.openingTypes().find((type) => openingValueError(this.openingValues()[type.id]));
    return invalid ? `Solde initial invalide pour « ${invalid.name} » : ${openingValueError(this.openingValues()[invalid.id])}` : '';
  }

  /** Soldes saisis pour les types de l'entreprise (vide = rien de saisi). */
  private openingBalancesPayload(): { leaveTypeId: string; days: number }[] {
    return this.openingTypes().flatMap((type) => {
      const days = openingValueDays(this.openingValues()[type.id]);
      return days === null ? [] : [{ leaveTypeId: type.id, days }];
    });
  }

  /** Étape « Fiches » : liste des fiches actives (rechargée à chaque création). */
  private resetWizardSheets(): void {
    this.wizardSheetIds.set([]);
    this.wizardTarget.set({});
    this.wizardSheetsPreselected = false;
    if (!this.showJobSheetStep()) return;
    this.jobSheetsApi
      .list()
      .pipe(catchError(() => of([] as JobSheet[])))
      .subscribe((sheets) => this.wizardSheets.set(sheets.filter((sheet) => sheet.status === 'ACTIVE')));
  }

  /** En arrivant à l'étape « Fiches » : suggestions d'après le poste, le département, la fonction. */
  private enterJobSheetStep(): void {
    const value = this.employeeForm.getRawValue();
    const target: SheetTarget = {
      roleId: value.roleId || null,
      departmentId: value.departmentId || null,
      qualificationIds: value.qualificationIds,
    };
    this.wizardTarget.set(target);
    // Les fiches suggérées sont présélectionnées une fois ; les RH valident ou ajustent.
    if (!this.wizardSheetsPreselected) {
      this.wizardSheetsPreselected = true;
      const suggested = this.wizardSheets()
        .filter((sheet) => suggestionReasons(sheet, target).length)
        .map((sheet) => sheet.id);
      this.wizardSheetIds.update((ids) => [...new Set([...ids, ...suggested])]);
    }
  }

  readonly wizardSuggestedCount = computed(
    () => this.wizardSheets().filter((sheet) => suggestionReasons(sheet, this.wizardTarget()).length).length,
  );

  editEmployee(employee: EmployeeRecord): void {
    this.selectedEmployee.set(employee);
    this.editingEmployeeId.set(employee.id);
    this.resetPhoto(employee);
    const hasAccount = Boolean(employee.user);
    // Une fiche avec compte garde son nom d'utilisateur : il n'est plus régénéré automatiquement.
    this.usernameEdited = hasAccount;
    this.usernameState.set('idle');
    const reference = this.referenceData();
    const ledTeam = reference.teams.find(
      (team) => team.leadEmployeeId === employee.id && team.departmentId === employee.departmentId,
    );
    const isCompanyDirector = reference.companies.some(
      (company) => company.directorEmployeeId === employee.id && company.id === employee.companyId,
    );
    const isBranchDirector = reference.branches.some(
      (branch) => branch.directorEmployeeId === employee.id && branch.id === employee.branchId,
    );
    const isDepartmentManager = reference.departments.some(
      (department) => department.managerEmployeeId === employee.id && department.id === employee.departmentId,
    );
    const roleId = employee.user?.roles[0]?.role.id ?? '';
    // Liste « Poste » : sa responsabilité principale s'il dirige (branche, puis département, puis équipe).
    const leadership: LeadershipCode | null = isCompanyDirector
      ? 'COMPANY_DIRECTOR'
      : isBranchDirector
      ? 'BRANCH_DIRECTOR'
      : isDepartmentManager
        ? 'DEPARTMENT_HEAD'
        : ledTeam
          ? 'TEAM_LEAD'
          : null;
    this.unlockPreset();
    this.employeeForm.reset({
      lastName: employee.lastName,
      firstName: employee.firstName,
      username: employee.user?.username ?? '',
      birthDate: this.dateInput(employee.birthDate),
      cin: employee.cin ?? '',
      address: employee.address ?? '',
      email: employee.email ?? '',
      phone: employee.phone ?? '',
      degreeLevelId: employee.degreeLevelId ?? '',
      degreeNameId: employee.degreeNameId ?? '',
      institutionId: employee.institutionId ?? '',
      roleId: employee.user?.roles[0]?.role.id ?? '',
      skillDomainId: employee.skillDomainId ?? '',
      skillCategoryIds: (employee.skillCategories ?? []).map((item) => item.skillCategory.id),
      hiredAt: this.dateInput(employee.hiredAt),
      experienceId: employee.experienceId ?? '',
      contractTypeId: employee.contractTypeId ?? '',
      qualificationIds: employee.qualificationLinks?.length
        ? employee.qualificationLinks.map((link) => link.qualification.id)
        : employee.qualificationId
          ? [employee.qualificationId]
          : [],
      companyId: employee.companyId ?? '',
      branchId: employee.branchId ?? '',
      departmentId: employee.departmentId ?? '',
      // Chef d'équipe sans en être membre : l'équipe dirigée reste sélectionnée.
      teamId: employee.teamId ?? ledTeam?.id ?? '',
      isCompanyDirector,
      isBranchDirector,
      isDepartmentManager,
      isTeamLead: Boolean(ledTeam),
      post: leadership ? LEADERSHIP_PREFIX + leadership : roleId,
      leadershipMode: employee.leadershipPermissionMode ?? 'MERGE',
      teamMember: !ledTeam || employee.teamId === ledTeam.id,
      gender: employee.gender ?? '',
      birthPlace: employee.birthPlace ?? '',
      nationality: employee.nationality ?? '',
      maritalStatus: employee.maritalStatus ?? '',
      childrenCount: employee.childrenCount ?? '',
      cinIssuedAt: this.dateInput(employee.cinIssuedAt),
      cinIssuedPlace: employee.cinIssuedPlace ?? '',
      passportNumber: employee.passportNumber ?? '',
      passportExpiresAt: this.dateInput(employee.passportExpiresAt),
      cnssNumber: employee.cnssNumber ?? '',
      rib: employee.rib ?? '',
      monthlyGrossSalary: employee.salarySettings?.[0] ? employee.salarySettings[0].monthlyGrossSalaryMillimes / 1000 : '',
      status: employee.status,
    });
    this.forcedLeadership = null;
    this.applyAccountValidators(hasAccount);
    this.applyPostRules();
    this.currentStep.set(0);
    this.cancelAddingValue();
    this.formError.set('');
    this.error.set('');
    this.openEmployeeDialog();
  }

  saveEmployee(): void {
    if (this.saving()) return;
    this.formError.set('');
    // Étape « Soldes initiaux » pas encore affichée : date par défaut et types de l'entreprise.
    if (this.showBalanceStep() && !this.balanceStartDate()) this.enterBalanceStep();
    for (let index = 0; index < this.formSteps.length; index++) {
      const message = this.stepError(index);
      if (message) {
        this.showStep(index);
        this.markStepTouched(index);
        this.formError.set(message);
        return;
      }
    }

    const value = this.employeeForm.getRawValue();
    // Un responsable remplacé sans rôle d'origine perdrait toutes ses permissions.
    const unprotected = this.replacedWithoutOriginRole(value);
    if (unprotected) {
      this.originAlert.set(unprotected);
      return;
    }
    const ledTeamId = value.isTeamLead && value.teamId ? value.teamId : null;
    const fields = {
      lastName: value.lastName.trim(),
      firstName: value.firstName.trim(),
      birthDate: value.birthDate,
      cin: value.cin.trim(),
      address: value.address.trim(),
      email: value.email.trim().toLowerCase(),
      phone: normalizePhone(value.phone),
      gender: value.gender || null,
      birthPlace: value.birthPlace.trim() || null,
      nationality: value.nationality.trim() || null,
      maritalStatus: value.maritalStatus || null,
      childrenCount: value.childrenCount === '' ? null : Number(value.childrenCount),
      cinIssuedAt: value.cinIssuedAt || null,
      cinIssuedPlace: value.cinIssuedPlace.trim() || null,
      passportNumber: value.passportNumber.trim().toUpperCase() || null,
      passportExpiresAt: value.passportExpiresAt || null,
      cnssNumber: value.cnssNumber.trim() || null,
      rib: value.rib.trim() || null,
      monthlyGrossSalary: value.monthlyGrossSalary === '' ? null : Number(value.monthlyGrossSalary),
      degreeLevelId: value.degreeLevelId || null,
      degreeNameId: value.degreeNameId || null,
      institutionId: value.institutionId || null,
      skillDomainId: value.skillDomainId || null,
      skillCategoryIds: value.skillDomainId ? value.skillCategoryIds : [],
      hiredAt: value.hiredAt,
      experienceId: value.experienceId,
      contractTypeId: value.contractTypeId,
      qualificationIds: value.qualificationIds,
      companyId: value.companyId,
      branchId: value.branchId || null,
      departmentId: value.departmentId || null,
      // Chef d'équipe uniquement : il dirige l'équipe sans en être membre.
      teamId: ledTeamId && !value.teamMember ? null : value.teamId || null,
      directedCompanyId: value.isCompanyDirector && value.companyId ? value.companyId : null,
      directedBranchId: value.isBranchDirector && value.branchId ? value.branchId : null,
      managedDepartmentId: value.isDepartmentManager && value.departmentId ? value.departmentId : null,
      ledTeamId,
      // Nommé responsable : ses permissions sont fusionnées ou remplacées (rôle d'origine sauvegardé).
      ...((value.isCompanyDirector && value.companyId) ||
      (value.isBranchDirector && value.branchId) ||
      (value.isDepartmentManager && value.departmentId) ||
      ledTeamId
        ? { leadershipPermissionMode: value.leadershipMode }
        : {}),
    };
    const username = value.username.trim().toLowerCase();
    const currentId = this.editingEmployeeId();
    const current = this.selectedEmployee();

    let request: Observable<SavedEmployee>;
    if (currentId) {
      const payload: EmployeeUpdatePayload = { ...fields, status: value.status };
      // Le rôle et le nom d'utilisateur ne sont envoyés que s'ils changent.
      if (value.roleId && value.roleId !== (current?.user?.roles[0]?.role.id ?? '')) {
        payload.roleId = value.roleId;
      }
      if (username && username !== (current?.user?.username ?? '') && (current?.user || value.roleId)) {
        payload.username = username;
      }
      request = this.api.update(currentId, payload);
    } else {
      const sheetIds = this.showJobSheetStep() ? this.wizardSheetIds() : [];
      const openingBalances = this.openingBalancesPayload();
      const payload: EmployeeCreatePayload = {
        ...fields,
        // Facultatif pour un responsable : son rôle d'origine peut être réglé plus tard.
        ...(value.roleId ? { roleId: value.roleId } : {}),
        ...(username ? { username } : {}),
        ...(sheetIds.length ? { jobSheetIds: sheetIds } : {}),
        // Le calcul des congés part de cette date ; soldes de départ saisis par type.
        balanceStartDate: this.balanceStartDate(),
        ...(openingBalances.length ? { openingBalances } : {}),
      };
      request = this.api.create(payload);
    }

    this.saving.set(true);
    const hadPhoto = Boolean(current?.photoUpdatedAt);
    request.subscribe({
      next: (employee) => {
        this.saving.set(false);
        if (this.preset()) {
          // Popup de l'organigramme : la page parente affiche les identifiants et se met à jour.
          this.savePhoto(employee, hadPhoto).pipe(catchError(() => of(null))).subscribe();
          this.created.emit(employee);
          this.closeEmployeeDialog();
          return;
        }
        // La photo suit la fiche : en cas d'échec, la fiche reste enregistrée.
        this.savePhoto(employee, hadPhoto).subscribe({
          next: () => this.load(employee.id),
          error: (error: unknown) => {
            this.error.set(apiErrorMessage(error, 'La fiche est enregistrée, mais la photo n’a pas pu être envoyée.'));
            this.load(employee.id);
          },
        });
        this.editingEmployeeId.set(null);
        this.closeEmployeeDialog();
        if (employee.account) {
          this.passwordCopied.set(false);
          this.createdAccount.set({
            ...employee.account,
            fullName: `${employee.firstName} ${employee.lastName}`,
          });
        }
        this.success.set(
          currentId ? 'Le profil employé a été enregistré.' : 'L’employé et son compte ont été créés.',
        );
      },
      error: (error: unknown) => {
        this.saving.set(false);
        const message = apiErrorMessage(
          error,
          'La fiche n’a pas pu être enregistrée. Vérifiez les informations saisies.',
        );
        if (/cin|e-mail|email|téléphone|nom d.utilisateur/i.test(message)) {
          this.showStep(0);
        }
        this.formError.set(message);
      },
    });
  }

  // ─── Assistant par étapes ───────────────────────────────────────────────────

  /** Entrée ou bouton principal : étape suivante, ou enregistrement à la dernière étape. */
  submitStep(): void {
    if (this.isLastStep()) {
      this.saveEmployee();
    } else {
      this.nextStep();
    }
  }

  nextStep(): void {
    const index = this.currentStep();
    const message = this.stepError(index);
    if (message) {
      this.markStepTouched(index);
      this.formError.set(message);
      return;
    }
    const target = Math.min(index + 1, this.formSteps.length - 1);
    if (index === 0) {
      this.verifyIdentity(() => this.showStep(target));
      return;
    }
    this.showStep(target);
  }

  previousStep(): void {
    this.showStep(Math.max(this.currentStep() - 1, 0));
  }

  /** Clic sur une étape : retour libre ; pour avancer, les étapes intermédiaires doivent être valides. */
  goToStep(target: number): void {
    let destination = target;
    let message = '';
    for (let index = this.currentStep(); index < target; index++) {
      message = this.stepError(index);
      if (message) {
        destination = index;
        break;
      }
    }
    const show = () => {
      this.showStep(destination);
      if (message) {
        this.markStepTouched(destination);
        this.formError.set(message);
      }
    };
    // Quitter l'étape « Identité » suppose des identifiants encore libres.
    if (this.currentStep() === 0 && destination > 0) {
      this.verifyIdentity(show);
      return;
    }
    show();
  }

  // ─── Identifiants uniques (CIN, e-mail, téléphone, nom d'utilisateur) ───────

  /** Sortie d'un champ unique : signale tout de suite une valeur déjà utilisée. */
  checkIdentityField(field: IdentityField): void {
    const control = this.employeeForm.controls[field];
    const value = control.value.trim();
    if (!value || control.invalid || !this.isManager()) return;
    this.api
      .identityAvailability({ [field]: value }, this.editingEmployeeId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ conflicts }) => {
          // La réponse ne vaut que pour la valeur vérifiée : l'utilisateur a pu la modifier entre-temps.
          if (control.value.trim() === value) this.applyIdentityConflicts(conflicts);
        },
        error: () => undefined, // Le serveur revérifie de toute façon à l'enregistrement.
      });
  }

  /** Avant de quitter l'étape « Identité » : aucune valeur unique ne doit déjà être utilisée. */
  private verifyIdentity(next: () => void): void {
    const values: Partial<Record<IdentityField, string>> = {};
    for (const field of IDENTITY_FIELDS) {
      const value = this.employeeForm.controls[field].value.trim();
      if (value) values[field] = value;
    }
    if (!Object.keys(values).length) {
      next();
      return;
    }
    this.identityChecking.set(true);
    this.api
      .identityAvailability(values, this.editingEmployeeId())
      .pipe(
        finalize(() => this.identityChecking.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ conflicts }) => {
          const messages = this.applyIdentityConflicts(conflicts);
          if (!messages.length) {
            next();
            return;
          }
          this.formError.set(
            messages.length === 1
              ? `${messages[0]} : corrigez-le avant de continuer.`
              : 'Plusieurs informations sont déjà utilisées par une autre fiche : corrigez les champs signalés en rouge.',
          );
          // Fenêtre d'erreur, puis le premier champ concerné (ex. numéro CIN déjà utilisé).
          // Après l'affichage, qui marque les champs en rouge.
          setTimeout(
            () => this.formErrors.reportInvalid({ title: 'Information déjà utilisée', message: messages[0] }),
            60,
          );
        },
        // Serveur injoignable : on laisse avancer, la création revérifiera ces valeurs.
        error: () => next(),
      });
  }

  /** Marque en rouge les champs déjà utilisés ; renvoie leurs messages dans l'ordre du formulaire. */
  private applyIdentityConflicts(conflicts: Partial<Record<IdentityField, string>>): string[] {
    const messages: string[] = [];
    for (const field of IDENTITY_FIELDS) {
      const message = conflicts[field];
      if (!message) continue;
      const control = this.employeeForm.controls[field];
      control.setErrors({ ...control.errors, taken: message });
      control.markAsTouched();
      if (field === 'username') this.usernameState.set('taken');
      messages.push(message);
    }
    return messages;
  }

  /** Premier problème d'une étape, ou chaîne vide si elle est valide. */
  stepError(index: number): string {
    const step = this.formSteps[index];
    if (step === this.balanceStep) return this.balanceStepError();
    if (step.controls.some((name) => this.employeeForm.controls[name].invalid)) {
      return 'Vérifiez les champs signalés en rouge.';
    }
    if (index === 0 && (this.usernameState() === 'taken' || this.usernameState() === 'invalid')) {
      return 'Choisissez un nom d’utilisateur valide et disponible.';
    }
    if (index === 2 && this.employeeForm.hasError('hiredBeforeBirth')) {
      return 'La date d’embauche doit être postérieure à la date de naissance.';
    }
    return '';
  }

  private markStepTouched(index: number): void {
    for (const name of this.formSteps[index].controls) {
      this.employeeForm.controls[name].markAsTouched();
    }
  }

  private showStep(index: number): void {
    if (this.formSteps[index] === this.balanceStep) this.enterBalanceStep();
    if (this.formSteps[index] === this.jobSheetStep) this.enterJobSheetStep();
    this.currentStep.set(index);
    this.formError.set('');
    this.cancelAddingValue();
    const dialog = this.employeeDialog?.nativeElement;
    if (dialog) dialog.scrollTop = 0;
  }

  // ─── Nom d'utilisateur (généré comme dans kusa-erp) ─────────────────────────

  private setupUsernameAutomation(): void {
    const { lastName, firstName } = this.employeeForm.controls;
    merge(lastName.valueChanges, firstName.valueChanges)
      .pipe(debounceTime(400), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.usernameEdited) {
          this.suggestRequests.next();
        }
      });

    this.suggestRequests
      .pipe(
        switchMap(() => {
          const last = lastName.value.trim();
          const first = firstName.value.trim();
          if (!last || !first || !this.isManager()) {
            return of(null);
          }
          this.usernameState.set('checking');
          return this.api.suggestUsername(first, last).pipe(catchError(() => of(null)));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (this.usernameEdited) return;
        if (!result) {
          this.usernameState.set('idle');
          return;
        }
        this.employeeForm.controls.username.setValue(result.username);
        this.usernameState.set('available');
      });

    this.usernameChecks
      .pipe(
        debounceTime(400),
        switchMap((typed) => {
          const value = typed.trim().toLowerCase();
          const current = this.selectedEmployee()?.user?.username;
          if (!value || (this.editingEmployeeId() && value === current)) {
            return of('idle' as const);
          }
          if (!USERNAME_PATTERN.test(value)) {
            return of('invalid' as const);
          }
          this.usernameState.set('checking');
          return this.api.usernameAvailability(value, this.editingEmployeeId()).pipe(
            map((answer) => (answer.available ? ('available' as const) : ('taken' as const))),
            catchError(() => of('idle' as const)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((state) => this.usernameState.set(state));
  }

  onUsernameTyped(): void {
    this.usernameEdited = true;
    const control = this.employeeForm.controls.username;
    const lower = control.value.toLowerCase();
    if (lower !== control.value) {
      control.setValue(lower);
    }
    this.usernameChecks.next(lower);
  }

  regenerateUsername(): void {
    this.usernameEdited = false;
    this.suggestRequests.next();
  }

  /** Rôle et nom d'utilisateur : obligatoires à la création et pour une fiche qui a un compte. */
  private applyAccountValidators(required: boolean): void {
    this.accountRequired = required;
    const { roleId, username } = this.employeeForm.controls;
    roleId.setValidators(required ? [Validators.required] : []);
    username.setValidators([
      ...(required ? [Validators.required] : []),
      Validators.maxLength(40),
      Validators.pattern(USERNAME_PATTERN),
    ]);
    roleId.updateValueAndValidity({ emitEvent: false });
    username.updateValueAndValidity({ emitEvent: false });
  }

  // ─── Entreprise, branche, département, équipe, domaine ─────────────────────

  onCompanyChange(): void {
    this.employeeForm.patchValue({
      branchId: '', departmentId: '', teamId: '', isCompanyDirector: false, isBranchDirector: false, isDepartmentManager: false, isTeamLead: false,
    });
    this.applyPostRules();
  }

  onBranchChange(): void {
    this.employeeForm.patchValue({ departmentId: '', teamId: '', isBranchDirector: false, isDepartmentManager: false, isTeamLead: false });
    this.applyPostRules();
  }

  onDepartmentChange(): void {
    this.employeeForm.patchValue({ teamId: '', isDepartmentManager: false, isTeamLead: false });
    this.applyPostRules();
  }

  onTeamChange(): void {
    this.employeeForm.patchValue({ isTeamLead: false, teamMember: true });
    this.applyPostRules();
  }

  // ─── Poste : postes et responsabilités (Directeur / Chef) ──────────────────

  /** Nom d'une responsabilité, tel que réglé dans « Rôles et permissions ». */
  private leadershipPostName(code: LeadershipCode): string {
    const posts: RoleOption[] = this.referenceData().leadershipPosts ?? [];
    return posts.find((post) => post.code === code)?.name ?? LEADERSHIP_POSTS.find((item) => item.code === code)!.label;
  }

  /**
   * Choix dans la liste « Poste » : un poste devient le rôle de l'employé ; une responsabilité
   * garde son rôle d'origine, rend obligatoire l'unité dirigée et coche la responsabilité.
   */
  onPostChange(): void {
    const post = this.employeeForm.controls.post.value;
    if (!leadershipCodeOf(post)) {
      this.employeeForm.controls.roleId.setValue(post);
      this.onRoleChange();
    }
    this.applyPostRules();
  }

  /** Règles du poste choisi : unité obligatoire et responsabilité cochée (mises à jour à chaque changement). */
  private applyPostRules(): void {
    const controls = this.employeeForm.controls;
    const code = leadershipCodeOf(controls.post.value);
    if (this.forcedLeadership && this.forcedLeadership !== code) {
      // Il ne prend plus ce poste : la responsabilité qu'il imposait est retirée.
      const previous = LEADERSHIP_POSTS.find((item) => item.code === this.forcedLeadership)!;
      controls[previous.flag].setValue(false);
    }
    this.forcedLeadership = code;
    // Rôle d'origine facultatif pour un responsable ; poste obligatoire sinon (compte requis).
    controls.roleId.setValidators(this.accountRequired && !code ? [Validators.required] : []);
    controls.roleId.updateValueAndValidity({ emitEvent: false });
    for (const item of LEADERSHIP_POSTS) {
      const unit = controls[item.unit];
      // L'entreprise est toujours obligatoire.
      if (item.unit !== 'companyId') {
        unit.setValidators(item.code === code ? [Validators.required] : []);
        unit.updateValueAndValidity({ emitEvent: false });
      }
      if (item.code === code && unit.value && !controls[item.flag].value) {
        controls[item.flag].setValue(true);
      }
    }
  }

  /** Popup de l'organigramme : affectation et poste préremplis, puis verrouillés. */
  private openPreset(preset: EmployeePreset): void {
    this.newEmployee();
    this.employeeForm.patchValue({
      companyId: preset.companyId,
      branchId: preset.branchId ?? '',
      departmentId: preset.departmentId ?? '',
      teamId: preset.teamId ?? '',
      ...(preset.leadership ? { post: LEADERSHIP_PREFIX + preset.leadership } : {}),
    });
    this.applyPostRules();
    // Verrouille l'affectation donnée par le contexte (et le poste de responsabilité imposé).
    const locked: (typeof PRESET_CONTROLS)[number][] = [
      'companyId',
      ...(preset.branchId !== undefined ? (['branchId'] as const) : []),
      ...(preset.departmentId !== undefined ? (['departmentId'] as const) : []),
      ...(preset.teamId !== undefined ? (['teamId'] as const) : []),
      ...(preset.leadership ? (['post'] as const) : []),
    ];
    for (const name of locked) {
      this.employeeForm.controls[name].disable({ emitEvent: false });
    }
  }

  /** Titulaire remplacé par cette nomination qui n'a pas de rôle d'origine (sinon null). */
  private replacedWithoutOriginRole(value: ReturnType<typeof this.employeeForm.getRawValue>): OriginRoleHolder | null {
    const reference = this.referenceData();
    const targets: { holderId?: string | null; title: string }[] = [];
    const company = reference.companies.find((item) => item.id === value.companyId);
    if (value.isCompanyDirector && company) {
      targets.push({ holderId: company.directorEmployeeId, title: `directeur de l’entreprise « ${company.name} »` });
    }
    const branch = reference.branches.find((item) => item.id === value.branchId);
    if (value.isBranchDirector && branch) {
      targets.push({ holderId: branch.directorEmployeeId, title: `directeur de la branche « ${branch.name} »` });
    }
    const department = reference.departments.find((item) => item.id === value.departmentId);
    if (value.isDepartmentManager && department) {
      targets.push({ holderId: department.managerEmployeeId, title: `chef du département « ${department.name} »` });
    }
    const team = reference.teams.find((item) => item.id === value.teamId);
    if (value.isTeamLead && team) {
      targets.push({ holderId: team.leadEmployeeId, title: `chef de l’équipe « ${team.name} »` });
    }
    for (const target of targets) {
      if (!target.holderId || target.holderId === this.editingEmployeeId()) continue;
      const holder = this.employees().find((employee) => employee.id === target.holderId);
      if (holder && lacksOriginRole(holder)) {
        return { id: holder.id, name: `${holder.firstName} ${holder.lastName}`, title: target.title };
      }
    }
    return null;
  }

  private unlockPreset(): void {
    for (const name of PRESET_CONTROLS) {
      this.employeeForm.controls[name].enable({ emitEvent: false });
    }
  }

  onEmployeeDialogClosed(): void {
    if (this.preset()) this.closed.emit();
  }

  /** Responsabilités de l'employé dans l'organigramme (ex. Chef de l'équipe « Paie »). */
  responsibilitiesOf(employee: EmployeeRecord): string[] {
    const reference = this.referenceData();
    return [
      ...reference.branches.filter((item) => item.directorEmployeeId === employee.id).map((item) => `Directeur de la branche « ${item.name} »`),
      ...reference.departments.filter((item) => item.managerEmployeeId === employee.id).map((item) => `Chef du département « ${item.name} »`),
      ...reference.teams.filter((item) => item.leadEmployeeId === employee.id).map((item) => `Chef de l’équipe « ${item.name} »`),
    ];
  }

  /** Titulaire actuel d'une responsabilité, s'il s'agit d'un autre employé (il sera remplacé). */
  otherHolder(employeeId?: string | null): string | null {
    if (!employeeId || employeeId === this.editingEmployeeId()) return null;
    const holder = this.employees().find((employee) => employee.id === employeeId);
    return holder ? `${holder.firstName} ${holder.lastName}` : null;
  }

  onDomainChange(): void {
    // Les spécialités cochées appartenaient à l'ancien domaine.
    this.employeeForm.controls.skillCategoryIds.setValue([]);
  }

  toggleCategory(categoryId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = this.employeeForm.controls.skillCategoryIds.value;
    this.employeeForm.controls.skillCategoryIds.setValue(
      checked ? [...new Set([...current, categoryId])] : current.filter((id) => id !== categoryId),
    );
  }

  /** Changement de poste : les spécialités d'un autre poste n'ont plus de sens. */
  onRoleChange(): void {
    const roleId = this.employeeForm.controls.roleId.value;
    const control = this.employeeForm.controls.qualificationIds;
    const byId = new Map(this.referenceData().qualifications.map((item) => [item.id, item]));
    control.setValue(control.value.filter((id) => !byId.get(id)?.roleId || byId.get(id)?.roleId === roleId));
    this.newSpecialty.set('');
    this.specialtyError.set('');
  }

  // ─── Spécialités du poste (choix multiple) ────────────────────────────────

  specialtiesOf(employee: EmployeeRecord): string {
    const labels = (employee.qualificationLinks ?? []).map((link) => link.qualification.label);
    return labels.join(', ') || employee.qualification?.label || '—';
  }

  specialtyLabel(id: string): string {
    return this.referenceData().qualifications.find((item) => item.id === id)?.label ?? '—';
  }

  toggleSpecialty(id: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const control = this.employeeForm.controls.qualificationIds;
    control.setValue(checked ? [...new Set([...control.value, id])] : control.value.filter((item) => item !== id));
  }

  removeSpecialty(id: string): void {
    const control = this.employeeForm.controls.qualificationIds;
    control.setValue(control.value.filter((item) => item !== id));
  }

  /**
   * Ajoute une spécialité au poste choisi : elle est enregistrée (proposée la prochaine fois)
   * et cochée. Si elle existe déjà, elle est simplement cochée.
   */
  addSpecialty(rawLabel: string): void {
    const label = rawLabel.trim();
    if (this.savingSpecialty()) return;
    if (label.length < 2) {
      this.specialtyError.set('Saisissez le nom de la spécialité (au moins 2 caractères), puis cliquez sur « Ajouter ».');
      return;
    }
    const control = this.employeeForm.controls.qualificationIds;
    const existing = this.referenceData().qualifications.find((item) => normalize(item.label) === normalize(label));
    if (existing) {
      control.setValue([...new Set([...control.value, existing.id])]);
      this.newSpecialty.set('');
      return;
    }
    const roleId = this.employeeForm.controls.roleId.value || undefined;
    this.savingSpecialty.set(true);
    this.specialtyError.set('');
    this.api.addReferenceValue('qualifications', label, undefined, roleId, { silent: true }).subscribe({
      next: (created) => {
        this.savingSpecialty.set(false);
        this.referenceData.update((data) => ({ ...data, qualifications: [...data.qualifications, created] }));
        control.setValue([...new Set([...control.value, created.id])]);
        this.newSpecialty.set('');
      },
      error: (error: unknown) => {
        this.savingSpecialty.set(false);
        this.specialtyError.set(apiErrorMessage(error, 'La spécialité n’a pas pu être ajoutée.'));
      },
    });
  }

  // ─── Ajout d'une valeur dans une liste (comme « Nouvelle valeur » dans kusa-erp) ──

  referenceList(kind: ReferenceKind): ReferenceValue[] {
    return this.referenceData()[kind];
  }

  referenceKindLabel(kind: ReferenceKind): string {
    return REFERENCE_KIND_LABELS[kind];
  }

  startAddingValue(kind: ReferenceKind, control: ReferenceControl): void {
    if (kind === 'skillCategories' && !this.employeeForm.controls.skillDomainId.value) {
      this.formError.set('Choisissez d’abord un domaine.');
      return;
    }
    this.addingValue.set({ kind, control });
    this.newValueLabel.set('');
    this.addValueError.set('');
    requestAnimationFrame(() => {
      const input = document.getElementById('add-value-input');
      input?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      input?.focus();
    });
  }

  cancelAddingValue(): void {
    this.addingValue.set(null);
    this.newValueLabel.set('');
    this.addValueError.set('');
  }

  /** Valeur déjà présente dans la liste en cours d'ajout (le serveur compare sans la casse). */
  duplicateValue(): (ReferenceValue & { skillDomainId?: string | null }) | undefined {
    const adding = this.addingValue();
    if (!adding) return undefined;
    const list: readonly (ReferenceValue & { skillDomainId?: string | null })[] = this.referenceData()[adding.kind];
    return findDuplicate(list, this.newValueLabel(), (item) => item.label, null, sameText);
  }

  saveNewValue(): void {
    const adding = this.addingValue();
    const label = this.newValueLabel().trim();
    if (!adding || label.length < 2 || this.savingValue()) return;
    const domainId = this.employeeForm.controls.skillDomainId.value;
    // Valeur déjà connue : on la sélectionne au lieu d'essuyer un refus « existe déjà ».
    const existing = this.duplicateValue();
    if (existing) {
      if (adding.kind === 'skillCategories' && existing.skillDomainId && existing.skillDomainId !== domainId) {
        this.addValueError.set(`« ${existing.label} » existe déjà dans un autre domaine.`);
        return;
      }
      this.selectAddedValue(adding.control, existing.id);
      this.cancelAddingValue();
      return;
    }
    this.savingValue.set(true);
    this.addValueError.set('');
    const roleId = adding.kind === 'qualifications' ? this.employeeForm.controls.roleId.value || undefined : undefined;
    this.api
      .addReferenceValue(adding.kind, label, adding.kind === 'skillCategories' ? domainId : undefined, roleId)
      .subscribe({
        next: (created) => {
          this.savingValue.set(false);
          this.referenceData.update((data) => ({
            ...data,
            [adding.kind]: [...data[adding.kind], created],
          }));
          this.selectAddedValue(adding.control, created.id);
          this.cancelAddingValue();
        },
        error: (error: unknown) => {
          this.savingValue.set(false);
          this.addValueError.set(apiErrorMessage(error, 'La valeur n’a pas pu être ajoutée.'));
        },
      });
  }

  /** Coche (liste multiple) ou sélectionne la valeur ajoutée ou retrouvée. */
  private selectAddedValue(control: ReferenceControl, id: string): void {
    if (control === 'skillCategoryIds') {
      const current = this.employeeForm.controls.skillCategoryIds.value;
      this.employeeForm.controls.skillCategoryIds.setValue([...new Set([...current, id])]);
      return;
    }
    this.employeeForm.controls[control].setValue(id);
    if (control === 'skillDomainId') {
      this.onDomainChange();
    }
  }

  // ─── Affichage ─────────────────────────────────────────────────────────────

  /** Message d'erreur d'un champ, une fois touché. */
  fieldError(name: keyof typeof this.employeeForm.controls): string {
    const control = this.employeeForm.controls[name];
    if (name === 'hiredAt' && control.valid && this.employeeForm.hasError('hiredBeforeBirth')) {
      return control.touched || control.dirty
        ? 'La date d’embauche doit être postérieure à la date de naissance'
        : '';
    }
    if (!control.invalid || !(control.touched || control.dirty)) {
      return '';
    }
    const errors = control.errors ?? {};
    if (typeof errors['taken'] === 'string') return errors['taken'];
    const leadership = this.postLeadershipInfo();
    if (errors['required'] && leadership?.unit === name) {
      return `Obligatoire pour un poste de ${leadership.label.toLocaleLowerCase()} : choisissez ${leadership.unitLabel} dirigé${name === 'departmentId' ? '' : 'e'}`;
    }
    if (errors['required']) return 'Ce champ est obligatoire';
    if (errors['email']) return 'Adresse e-mail invalide';
    if (errors['age']) return `L’employé doit avoir entre ${MIN_AGE} et ${MAX_AGE} ans`;
    if (errors['phone']) return 'Le téléphone doit contenir 8 à 15 chiffres';
    if (errors['maxlength']) return 'Texte trop long';
    if (errors['min'] || errors['max']) return 'Valeur hors limites';
    if (errors['pattern']) {
      const messages: Partial<Record<string, string>> = {
        cin: 'Le CIN doit contenir exactement 8 chiffres',
        passportNumber: '5 à 20 lettres ou chiffres',
        cnssNumber: '4 à 20 chiffres, lettres ou tirets',
        rib: 'Le RIB contient exactement 20 chiffres',
      };
      return messages[name] ?? 'Minuscules, chiffres et séparateurs . _ - uniquement';
    }
    return 'Valeur invalide';
  }

  roleName(employee: EmployeeRecord): string {
    return employee.user?.roles.map(({ role }) => role.name).join(', ') || '—';
  }

  /** Remet le mot de passe par défaut : l'employé devra le changer à sa prochaine connexion. */
  async resetPassword(employee: EmployeeRecord): Promise<void> {
    const username = employee.user?.username;
    if (!username) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Réinitialiser le mot de passe ?',
      message: 'Le mot de passe par défaut est remis : l’employé devra le changer à sa prochaine connexion.',
      details: [
        { label: 'Employé', value: `${employee.firstName} ${employee.lastName}` },
        { label: 'Nom d’utilisateur', value: username },
      ],
      confirmLabel: 'Réinitialiser',
      tone: 'warning',
    });
    if (!confirmed) return;
    this.saving.set(true);
    this.api.resetPassword(employee.id).subscribe({
      next: ({ temporaryPassword }) => {
        this.saving.set(false);
        this.passwordCopied.set(false);
        this.createdAccount.set({
          username,
          temporaryPassword,
          fullName: `${employee.firstName} ${employee.lastName}`,
        });
        this.success.set('Le mot de passe a été réinitialisé.');
      },
      error: () => {
        this.saving.set(false);
        this.error.set('La réinitialisation du mot de passe a échoué.');
      },
    });
  }

  /** « Bilal Exemple, Chloé Démo » : les binômes d'intérim de l'employé. */
  interimNames(employee: EmployeeRecord): string {
    return (employee.interims ?? []).map((item) => `${item.firstName} ${item.lastName}`).join(', ');
  }

  /** Bulle du bouton « Intérimaires » : les binômes actuels, ou l'invitation à en choisir. */
  interimTitle(employee: EmployeeRecord): string {
    const names = this.interimNames(employee);
    return names ? `Intérimaires : ${names}` : 'Affecter des intérimaires';
  }

  /**
   * Binômes enregistrés : la relation étant réciproque, la liste et le dossier ouvert sont mis
   * à jour pour l'employé et pour chaque collègue ajouté ou retiré.
   */
  onInterimsSaved(employee: EmployeeRecord, interims: EmployeeInterim[]): void {
    const next = applyInterims(this.employees(), employee, interims);
    this.employees.set(next);
    this.selectedEmployee.update((selected) =>
      selected ? (next.find((item) => item.id === selected.id) ?? selected) : selected,
    );
    this.error.set('');
    const fullName = `${employee.firstName} ${employee.lastName}`;
    this.success.set(
      interims.length
        ? `Binômes d’intérim de ${fullName} : ${interims.map((item) => `${item.firstName} ${item.lastName}`).join(', ')}. Chacun le remplace pendant ses congés, et inversement.`
        : `${fullName} n’a plus de binôme d’intérim.`,
    );
  }

  categoryNames(employee: EmployeeRecord): string {
    return (employee.skillCategories ?? []).map(({ skillCategory }) => skillCategory.label).join(', ') || '—';
  }

  copyTemporaryPassword(): void {
    const account = this.createdAccount();
    if (!account) return;
    navigator.clipboard
      .writeText(`Nom d’utilisateur : ${account.username}\nMot de passe par défaut : ${account.temporaryPassword}`)
      .then(() => this.passwordCopied.set(true))
      .catch(() => this.passwordCopied.set(false));
  }

  dismissCreatedAccount(): void {
    this.createdAccount.set(null);
    this.passwordCopied.set(false);
  }

  /** Lien « /employees?nouveau=1 » (depuis la page Organisation) : ouvre directement le formulaire. */
  private openCreationFromLink(): void {
    if (!this.isManager() || this.route.snapshot.queryParamMap.get('nouveau') !== '1') return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
    requestAnimationFrame(() => this.newEmployee());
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

  setProfileTab(tab: ProfileTab): void {
    this.profileTab.set(tab);
  }

  closeEmployeeDossier(): void {
    const dialog = this.profileDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.selectedEmployee.set(null);
    this.resetContractForm();
  }

  onProfileDialogClosed(): void {
    if (this.canViewAll()) {
      this.selectedEmployee.set(null);
      this.resetContractForm();
    }
  }

  onProfileDialogBackdropClick(event: MouseEvent): void {
    if (this.canViewAll() && event.target === this.profileDialog?.nativeElement) {
      this.closeEmployeeDossier();
    }
  }

  private openProfileDialog(): void {
    const dialog = this.profileDialog?.nativeElement;
    if (this.canViewAll() && dialog && !dialog.open) {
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

  onReinstated(employee: EmployeeRecord): void {
    this.success.set(`${employee.firstName} ${employee.lastName} est de nouveau actif : retour tracé dans l’historique.`);
    this.load(employee.id);
  }

  async deactivateEmployee(employee: EmployeeRecord): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Désactiver cette fiche ?',
      details: [
        { label: 'Employé', value: `${employee.firstName} ${employee.lastName}` },
        { label: 'Matricule', value: employee.employeeNumber },
      ],
      confirmLabel: 'Désactiver',
      tone: 'warning',
    });
    if (!confirmed) return;
    this.run(
      this.api.update(employee.id, { status: 'INACTIVE' }),
      'La fiche employé n’a pas pu être désactivée.',
      () => {
        this.success.set('La fiche employé a été désactivée.');
        this.load(employee.id);
      },
    );
  }

  async deleteEmployee(): Promise<void> {
    const employee = this.selectedEmployee();
    if (!employee || !this.editingEmployeeId()) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer définitivement cette fiche ?',
      message: 'Cette action est irréversible. Si la fiche a un historique, désactivez-la plutôt.',
      details: [
        { label: 'Employé', value: `${employee.firstName} ${employee.lastName}` },
        { label: 'Matricule', value: employee.employeeNumber },
      ],
    });
    if (!confirmed) return;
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
      'Le contrat n’a pas pu être enregistré. Vérifiez les dates.',
      (contract) => {
        this.resetContractForm();
        this.success.set(`Le contrat ${contract.reference} a été enregistré.`);
        this.load(employee.id);
      },
    );
  }

  /**
   * Référence du contrat : la sienne en modification ; pour un nouveau contrat, la numérotation
   * est commune à tous les employés et se fait à l'enregistrement (CTR-0001…).
   */
  contractReference(): string {
    const editingId = this.editingContractId();
    const editing = editingId ? this.selectedEmployee()?.contracts?.find((item) => item.id === editingId) : null;
    return editing?.reference ?? 'CTR-… (attribuée à l’enregistrement)';
  }

  editContract(contract: EmploymentContract): void {
    this.editingContractId.set(contract.id);
    this.contractForm.reset({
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
      contractType: 'CDI',
      startDate: '',
      endDate: '',
      trialPeriodEnd: '',
      weeklyHours: null,
      status: 'DRAFT',
      notes: '',
    });
  }

  async deleteContract(contract: EmploymentContract): Promise<void> {
    const employee = this.selectedEmployee();
    if (!employee) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce contrat ?',
      details: [
        { label: 'Contrat', value: contract.reference },
        { label: 'Employé', value: `${employee.firstName} ${employee.lastName}` },
      ],
    });
    if (!confirmed) return;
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

  async deleteDocument(documentId: string): Promise<void> {
    const employee = this.selectedEmployee();
    if (!employee) return;
    const document = employee.documents?.find((item) => item.id === documentId);
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce document du dossier ?',
      details: document ? [{ label: 'Document', value: document.originalName }] : undefined,
    });
    if (!confirmed) return;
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
