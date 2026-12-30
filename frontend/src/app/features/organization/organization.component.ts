import { AccountEventsService } from '../../core/auth/account-events.service';
import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable, catchError, map, of, switchMap, tap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { findDuplicate } from '../../shared/duplicates';
import { apiErrorMessage } from '../../core/http-error';
import {
  Branch,
  Company,
  Department,
  Employee,
  OrganizationApiService,
  CompanyProject,
  OrganizationChart,
  Team,
} from '../../core/organization/organization-api.service';
import type { LeadershipPermissionMode, SavedEmployee } from '../../core/employees/employees-api.service';
import { EmployeePreset, EmployeesComponent } from '../employees/employees.component';
import {
  OriginRoleAlertComponent,
  OriginRoleHolder,
  lacksOriginRole,
} from '../../shared/origin-role-alert/origin-role-alert.component';

export type EntityKind = 'company' | 'branch' | 'department' | 'team';

/** Fenêtre de création / modification : le parent vient de l'endroit où l'on a cliqué dans l'arbre. */
export interface AssignState {
  kind: 'department' | 'team';
  id: string;
  name: string;
  departmentId: string;
  companyId: string;
}

export interface EntityDialogState {
  kind: EntityKind;
  mode: 'create' | 'edit';
  id?: string;
  companyId?: string;
  branchId?: string | null;
  departmentId?: string;
  teamId?: string | null;
}

const KIND_LABELS: Record<EntityKind, { feminine: boolean; noun: string }> = {
  company: { feminine: true, noun: 'entreprise' },
  branch: { feminine: true, noun: 'branche' },
  department: { feminine: false, noun: 'département' },
  team: { feminine: true, noun: 'équipe' },
};

const NAME_VALIDATORS = [Validators.required, Validators.minLength(2), Validators.maxLength(120)];

/** Matricule fiscal tunisien : 7 chiffres + lettre clé, puis éventuellement TVA / catégorie / établissement. */
const TAX_ID = /^(\d{7})([A-HJ-NP-TV-Z])(?:([ABDNP])([MPCNE])(\d{3}))?$/;
export function isValidTaxId(raw: string): boolean {
  return TAX_ID.test(raw.toUpperCase().replace(/[\s./-]/g, ''));
}

/** Identifiant unique d'un matricule (7 chiffres + clé), comme côté serveur. */
function taxIdRoot(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[\s./-]/g, '')
    .slice(0, 8);
}

const LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_LOGO_SIZE = 2 * 1024 * 1024;

/** Carte d'une entreprise dans la vue « Entreprises ». */
export interface CompanyCard {
  company: Company;
  branches: number;
  departments: number;
  teams: number;
  employees: number;
  projects: CompanyProject[];
}

type TreeNodeKind = 'company' | 'branch' | 'department' | 'team';

/** Nœuds ouverts : tout est fermé par défaut (nouvelle clé, l'ancien état « replié » est ignoré). */
const EXPANDED_STORAGE_KEY = 'rhkusa.org-chart.expanded';

function readExpanded(): Set<string> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(EXPANDED_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

@Component({
  selector: 'app-organization',
  imports: [EmployeesComponent, NgTemplateOutlet, OriginRoleAlertComponent, ReactiveFormsModule],
  templateUrl: './organization.component.html',
  styleUrls: ['./organization.component.scss', './organization-leadership.css'],
})
export class OrganizationComponent implements OnInit, OnDestroy {
  private readonly api = inject(OrganizationApiService);
  private readonly accountEvents = inject(AccountEventsService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly auth = inject(AuthService);
  @ViewChild('entityDialog') private entityDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('assignDialog') private assignDialog?: ElementRef<HTMLDialogElement>;
  /** Fenêtre « Ajouter un employé » à un département ou à une équipe. */
  readonly assignState = signal<AssignState | null>(null);
  readonly assignEmployeeId = signal('');
  readonly assignError = signal('');

  readonly companies = signal<Company[]>([]);
  readonly branches = signal<Branch[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly teams = signal<Team[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly projects = signal<CompanyProject[]>([]);
  readonly projectStatusLabels: Record<CompanyProject['status'], string> = {
    SCHEDULED: 'Planifié',
    ACTIVE: 'Actif',
    CLOSED: 'Clôturé',
  };
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly entityDialogState = signal<EntityDialogState | null>(null);

  /** Recherche dans la liste des entreprises (nom, matricule, adresse, téléphone). */
  readonly companySearch = signal('');
  /** Entreprise affichée dans l'organigramme (la première par défaut). */
  readonly selectedCompanyId = signal<string | null>(null);
  /** URL locales (blob) des logos, par entreprise. */
  readonly logoUrls = signal<Record<string, string>>({});

  /** Logo choisi dans la fenêtre : fichier à envoyer, aperçu, ou retrait demandé. */
  readonly logoFile = signal<File | null>(null);
  readonly logoPreview = signal<string | null>(null);
  readonly logoRemoved = signal(false);

  readonly canManage = () => this.auth.hasPermission('organization.manage');
  /** Créer une entreprise demande un périmètre « Toute l’organisation ». */
  readonly canCreateCompany = () => this.auth.hasFullScope('organization.manage');

  readonly entityForm = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: NAME_VALIDATORS }),
    address: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(300)] }),
    phone: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    taxId: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    /** Manager du département ou chef d'équipe (valideurs des workflows). */
    responsibleId: new FormControl('', { nonNullable: true }),
    branchId: new FormControl('', { nonNullable: true }),
    /** Responsable nommé : permissions fusionnées avec son rôle d'origine ou remplacées. */
    leadershipMode: new FormControl<LeadershipPermissionMode>('MERGE', { nonNullable: true }),
  });

  /** Popup « Ajouter un employé » : création du chef, affectation imposée par le contexte. */
  readonly employeePreset = signal<EmployeePreset | null>(null);
  /** Identifiants du chef créé depuis la popup, à transmettre à l'employé. */
  readonly createdHead = signal<{ fullName: string; outcome: string; username?: string; temporaryPassword?: string } | null>(null);
  private presetOutcome = '';
  /** Responsable remplacé ou retiré sans rôle d'origine : alerte, l'enregistrement est bloqué. */
  readonly originAlert = signal<OriginRoleHolder | null>(null);

  /** Valeur saisie dans la fenêtre, suivie en direct pour signaler les doublons. */
  readonly entityValue = toSignal(this.entityForm.valueChanges, {
    initialValue: this.entityForm.getRawValue(),
  });

  /** Nom déjà porté au même niveau (mêmes règles que le serveur), signalé dès la saisie. */
  readonly nameConflict = computed(() => {
    const state = this.entityDialogState();
    const name = this.entityValue().name?.trim() ?? '';
    if (!state || name.length < 2) return '';
    const byName = <T extends { id: string; name: string }>(items: readonly T[]) =>
      findDuplicate(items, name, (item) => item.name, state.id);
    switch (state.kind) {
      case 'company':
        return byName(this.companies()) ? 'Une entreprise porte déjà ce nom.' : '';
      case 'branch':
        return byName(this.branches().filter((item) => item.companyId === state.companyId))
          ? 'Une branche porte déjà ce nom dans cette entreprise.'
          : '';
      case 'department': {
        const branchId = this.entityValue().branchId || null;
        const siblings = this.departments().filter(
          (item) => item.companyId === state.companyId && (item.branchId ?? null) === branchId,
        );
        if (!byName(siblings)) return '';
        return branchId
          ? 'Un département porte déjà ce nom dans cette branche.'
          : 'Un département porte déjà ce nom dans cette entreprise.';
      }
      case 'team':
        return byName(this.teams().filter((item) => item.departmentId === state.departmentId))
          ? 'Une équipe porte déjà ce nom dans ce département.'
          : '';
    }
  });

  /** Matricule fiscal déjà utilisé par une autre entreprise (même 7 chiffres + clé). */
  readonly taxIdConflict = computed(() => {
    const state = this.entityDialogState();
    const taxId = this.entityValue().taxId?.trim() ?? '';
    if (state?.kind !== 'company' || !isValidTaxId(taxId)) return '';
    const clash = findDuplicate(
      this.companies(),
      taxId,
      (company) => company.taxId,
      state.id,
      (a, b) => taxIdRoot(a) === taxIdRoot(b),
    );
    return clash ? `Ce matricule fiscal est déjà utilisé par « ${clash.name} ».` : '';
  });

  /** Employés placés dans l'organigramme (entreprise et département renseignés sur leur fiche). */
  readonly assignedCount = computed(
    () => this.employees().filter((employee) => Boolean(employee.departmentId)).length,
  );

  readonly companyCards = computed<CompanyCard[]>(() => {
    const departments = this.departments();
    return this.companies().map((company) => {
      const departmentIds = new Set(
        departments.filter((item) => item.companyId === company.id).map((item) => item.id),
      );
      return {
        company,
        branches: this.branches().filter((item) => item.companyId === company.id).length,
        departments: departmentIds.size,
        teams: this.teams().filter((item) => departmentIds.has(item.departmentId)).length,
        employees: this.employees().filter((item) => item.companyId === company.id).length,
        projects: this.projects().filter((item) => item.companyId === company.id),
      };
    });
  });

  readonly filteredCompanyCards = computed(() => {
    const query = normalize(this.companySearch());
    if (!query) return this.companyCards();
    return this.companyCards().filter(({ company }) =>
      [company.name, company.taxId, company.address, company.phone].some((value) =>
        normalize(value ?? '').includes(query),
      ),
    );
  });

  readonly selectedCompany = computed<Company | null>(() => {
    const companies = this.companies();
    return companies.find((item) => item.id === this.selectedCompanyId()) ?? companies[0] ?? null;
  });

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.revokeLogoUrls();
    this.setLogoPreview(null);
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.getOrgChart().subscribe({
      next: (chart: OrganizationChart) => {
        this.companies.set(chart.companies);
        this.loadLogos(chart.companies);
        this.branches.set(chart.branches);
        this.departments.set(chart.departments);
        this.teams.set(chart.teams);
        this.employees.set(chart.employees);
        this.projects.set(chart.projects ?? []);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Impossible de charger l’organisation. Vérifiez vos permissions.');
        this.loading.set(false);
      },
    });
  }

  // ─── Entreprises ────────────────────────────────────────────────────────────

  onCompanySearch(event: Event): void {
    this.companySearch.set((event.target as HTMLInputElement).value);
  }

  selectCompany(id: string): void {
    this.selectedCompanyId.set(id || null);
  }

  /** Affiche l'organigramme de l'entreprise et y fait défiler la page. */
  showOrgChart(company: Company): void {
    this.selectedCompanyId.set(company.id);
    if (this.isBrowser) {
      requestAnimationFrame(() =>
        document
          .getElementById('org-chart')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    }
  }

  companyInitials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    const letters = words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2);
    return letters.toLocaleUpperCase();
  }

  /** Les logos sont protégés par le jeton : on les lit en blob puis on les affiche via une URL locale. */
  private loadLogos(companies: Company[]): void {
    this.revokeLogoUrls();
    if (!this.isBrowser) return;
    for (const company of companies.filter((item) => item.hasLogo)) {
      this.api.getCompanyLogo(company.id).subscribe({
        next: (blob) =>
          this.logoUrls.update((urls) => ({ ...urls, [company.id]: URL.createObjectURL(blob) })),
        error: () => undefined,
      });
    }
  }

  private revokeLogoUrls(): void {
    for (const url of Object.values(this.logoUrls())) URL.revokeObjectURL(url);
    this.logoUrls.set({});
  }

  // ─── Logo dans la fenêtre ───────────────────────────────────────────────────

  onLogoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    if (!LOGO_TYPES.has(file.type) || file.size > MAX_LOGO_SIZE) {
      this.dialogError.set('Le logo doit être une image PNG, JPEG ou WebP de 2 Mo maximum.');
      return;
    }
    this.dialogError.set('');
    this.logoFile.set(file);
    this.logoRemoved.set(false);
    this.setLogoPreview(URL.createObjectURL(file));
  }

  removeDialogLogo(): void {
    this.logoFile.set(null);
    this.logoRemoved.set(true);
    this.setLogoPreview(null);
  }

  /** Aperçu affiché : nouveau fichier choisi, sinon logo actuel (sauf s'il est retiré). */
  dialogLogoUrl(state: EntityDialogState): string | null {
    if (this.logoPreview()) return this.logoPreview();
    if (this.logoRemoved() || !state.id) return null;
    return this.logoUrls()[state.id] ?? null;
  }

  private setLogoPreview(url: string | null): void {
    const previous = this.logoPreview();
    if (previous && this.isBrowser) URL.revokeObjectURL(previous);
    this.logoPreview.set(url);
  }

  // ─── Arbre ──────────────────────────────────────────────────────────────────

  // ── Repli de l'arbre : un état par nœud, indépendant de ses parents et enfants ──

  /**
   * Nœuds ouverts (« type:id », ou « group:niveau-id » pour un groupe d'employés non affectés).
   * Tout est fermé au départ ; l'état est conservé entre les visites.
   */
  readonly expandedNodes = signal<ReadonlySet<string>>(readExpanded());

  isOpen(key: string): boolean {
    return this.expandedNodes().has(key);
  }

  isCollapsed(kind: TreeNodeKind, id: string): boolean {
    return !this.isOpen(`${kind}:${id}`);
  }

  /** Ouvre ou ferme ce seul nœud : l'état de ses enfants reste celui qu'ils avaient. */
  toggleKey(key: string): void {
    const next = new Set(this.expandedNodes());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    this.setExpanded(next);
  }

  toggleNode(kind: TreeNodeKind, id: string): void {
    this.toggleKey(`${kind}:${id}`);
  }

  /** Ouvre tous les niveaux de l'entreprise, groupes d'employés non affectés compris. */
  expandAll(companyId: string): void {
    const branches = this.branchesOf(companyId);
    const departments = this.departments().filter((department) => department.companyId === companyId);
    const next = new Set(this.expandedNodes());
    next.add(`company:${companyId}`).add(`group:company-${companyId}`);
    for (const branch of branches) next.add(`branch:${branch.id}`).add(`group:branch-${branch.id}`);
    for (const department of departments) {
      next.add(`department:${department.id}`).add(`group:department-${department.id}`);
      for (const team of this.teamsOf(department.id)) next.add(`team:${team.id}`);
    }
    this.setExpanded(next);
  }

  collapseAll(): void {
    this.setExpanded(new Set());
  }

  /** Replie tous les départements (ou toutes les équipes) de l'entreprise, sans toucher aux autres niveaux. */
  collapseLevel(kind: 'department' | 'team', companyId: string): void {
    const departments = this.departments().filter((department) => department.companyId === companyId);
    const ids =
      kind === 'department'
        ? departments.map((department) => department.id)
        : departments.flatMap((department) => this.teamsOf(department.id).map((team) => team.id));
    const next = new Set(this.expandedNodes());
    for (const id of ids) next.delete(`${kind}:${id}`);
    this.setExpanded(next);
  }

  /** Contenu d'un nœud replié, ex. « 2 branches · 5 départements ». */
  nodeSummary(kind: TreeNodeKind, id: string): string {
    const count = (value: number, one: string, many: string) => (value ? `${value} ${value > 1 ? many : one}` : '');
    const parts: string[] = [];
    if (kind === 'company') {
      const departments = this.departments().filter((department) => department.companyId === id).length;
      parts.push(count(this.branchesOf(id).length, 'branche', 'branches'), count(departments, 'département', 'départements'));
      parts.push(count(this.employees().filter((employee) => employee.companyId === id).length, 'employé', 'employés'));
    } else if (kind === 'branch') {
      const departments = this.departmentsOfBranch(id);
      const employees =
        this.directEmployeesOfBranch(id).length +
        departments.reduce((sum, department) => sum + this.employeesInDepartment(department.id), 0);
      parts.push(count(departments.length, 'département', 'départements'), count(employees, 'employé', 'employés'));
    } else if (kind === 'department') {
      parts.push(count(this.teamsOf(id).length, 'équipe', 'équipes'), count(this.employeesInDepartment(id), 'employé', 'employés'));
    } else {
      parts.push(count(this.employeesOfTeam(id).length, 'employé', 'employés'));
    }
    const text = parts.filter(Boolean).join(' · ');
    return text || 'Vide';
  }

  private employeesInDepartment(departmentId: string): number {
    return (
      this.directEmployeesOf(departmentId).length +
      this.teamsOf(departmentId).reduce((sum, team) => sum + this.employeesOfTeam(team.id).length, 0)
    );
  }

  private setExpanded(next: Set<string>): void {
    this.expandedNodes.set(next);
    try {
      localStorage.setItem(EXPANDED_STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // Stockage indisponible : l'état reste en mémoire pour la session.
    }
  }

  branchesOf(companyId: string): Branch[] {
    return this.branches().filter((branch) => branch.companyId === companyId);
  }

  /** Départements rattachés directement à l'entreprise (sans branche). */
  directDepartmentsOf(companyId: string): Department[] {
    return this.departments().filter(
      (department) => department.companyId === companyId && !department.branchId,
    );
  }

  departmentsOfBranch(branchId: string): Department[] {
    return this.departments().filter((department) => department.branchId === branchId);
  }

  teamsOf(departmentId: string): Team[] {
    return this.teams().filter((team) => team.departmentId === departmentId);
  }

  openAssign(kind: 'department' | 'team', item: Department | Team): void {
    const departmentId = kind === 'team' ? (item as Team).departmentId : item.id;
    const department = this.departments().find((entry) => entry.id === departmentId);
    if (!department) return;
    this.assignState.set({ kind, id: item.id, name: item.name, departmentId, companyId: department.companyId });
    this.assignEmployeeId.set('');
    this.assignError.set('');
    this.success.set('');
    const dialog = this.assignDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  closeAssign(): void {
    const dialog = this.assignDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.assignState.set(null);
  }

  onAssignBackdropClick(event: MouseEvent): void {
    if (event.target === this.assignDialog?.nativeElement) this.closeAssign();
  }

  /** Chemin affiché en haut de la fenêtre (ex. Kusa › Sfax › Développement › Front-End). */
  assignPath(state: AssignState): string {
    const department = this.departments().find((item) => item.id === state.departmentId);
    const path = department ? this.departmentPath(department) : '';
    return state.kind === 'team' ? `${path} › ${state.name}` : path;
  }

  /** Employés actifs de l'entreprise qui ne sont pas déjà à cet endroit, groupés selon leur position. */
  assignGroups(state: AssignState): { label: string; employees: Employee[] }[] {
    const candidates = this.employees()
      .filter(
        (employee) =>
          employee.status === 'ACTIVE' &&
          employee.companyId === state.companyId &&
          !(state.kind === 'team'
            ? employee.teamId === state.id
            : employee.departmentId === state.id && !employee.teamId),
      )
      .sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr'),
      );
    const groups = [
      {
        label: 'Rattachés à l’entreprise seulement',
        employees: candidates.filter((employee) => !employee.departmentId),
      },
      {
        label:
          state.kind === 'team'
            ? 'Dans ce département (changera d’équipe)'
            : 'Dans une équipe de ce département (quittera son équipe)',
        employees: candidates.filter((employee) => employee.departmentId === state.departmentId),
      },
      {
        label: 'Dans un autre département (sera déplacé)',
        employees: candidates.filter(
          (employee) => employee.departmentId && employee.departmentId !== state.departmentId,
        ),
      },
    ];
    return groups.filter((group) => group.employees.length > 0);
  }

  /** Conséquence du choix, affichée sous la liste. */
  assignNotice(state: AssignState): string {
    const employee = this.employees().find((item) => item.id === this.assignEmployeeId());
    if (!employee) return '';
    const name = `${employee.firstName} ${employee.lastName}`;
    const target = state.kind === 'team' ? `à l’équipe « ${state.name} »` : `au département « ${state.name} »`;
    const team = this.teams().find((item) => item.id === employee.teamId);
    const department = this.departments().find((item) => item.id === employee.departmentId);
    const leaves = team
      ? ` quittera l’équipe « ${team.name} »${department && department.id !== state.departmentId ? ` (département « ${department.name} »)` : ''} et`
      : department && department.id !== state.departmentId
        ? ` quittera le département « ${department.name} » et`
        : '';
    return `${name}${leaves} sera rattaché ${target}.`;
  }

  saveAssign(): void {
    const state = this.assignState();
    const employeeId = this.assignEmployeeId();
    if (!state) return;
    if (!employeeId) {
      this.assignError.set('Choisissez un employé.');
      return;
    }
    const employee = this.employees().find((item) => item.id === employeeId);
    this.saving.set(true);
    this.assignError.set('');
    const request =
      state.kind === 'team'
        ? this.api.assignToTeam(state.id, employeeId)
        : this.api.assignToDepartment(state.id, employeeId);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.closeAssign();
        this.success.set(
          `${employee ? `${employee.firstName} ${employee.lastName}` : 'L’employé'} a été ajouté ${state.kind === 'team' ? 'à l’équipe' : 'au département'} « ${state.name} ».`,
        );
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.assignError.set(apiErrorMessage(error, 'Impossible d’ajouter cet employé.'));
      },
    });
  }

  /** Employés de l'équipe : ajoutés automatiquement depuis leur fiche. */
  employeesOfTeam(teamId: string): Employee[] {
    return this.employees().filter((employee) => employee.teamId === teamId);
  }

  /** Employés du département qui ne sont dans aucune équipe. */
  directEmployeesOf(departmentId: string): Employee[] {
    return this.employees().filter(
      (employee) => employee.departmentId === departmentId && !employee.teamId,
    );
  }

  /** Poste de l'employé = nom de son rôle. */
  posteOf(employee: Employee): string {
    return employee.user?.roles.map(({ role }) => role.name).join(', ') || 'Sans poste';
  }

  departmentPath(department: Department): string {
    return [department.company.name, department.branch?.name, department.name]
      .filter(Boolean)
      .join(' › ');
  }

  // ─── Création / modification ────────────────────────────────────────────────

  openCreate(kind: EntityKind, parent: Omit<EntityDialogState, 'kind' | 'mode'> = {}): void {
    this.openEntityDialog({ kind, mode: 'create', ...parent });
    this.entityForm.patchValue({ branchId: parent.branchId ?? '' });
  }

  editCompany(company: Company): void {
    this.openEntityDialog({ kind: 'company', mode: 'edit', id: company.id });
    this.entityForm.patchValue({
      name: company.name,
      address: company.address ?? '',
      phone: company.phone ?? '',
      taxId: company.taxId ?? '',
      responsibleId: company.directorEmployeeId ?? '',
      leadershipMode: this.modeOf(company.directorEmployeeId),
    });
  }

  editBranch(branch: Branch): void {
    this.openEntityDialog({
      kind: 'branch',
      mode: 'edit',
      id: branch.id,
      companyId: branch.companyId,
    });
    this.entityForm.patchValue({
      name: branch.name,
      address: branch.address ?? '',
      responsibleId: branch.directorEmployeeId ?? '',
      leadershipMode: this.modeOf(branch.directorEmployeeId),
    });
  }

  editDepartment(department: Department): void {
    this.openEntityDialog({
      kind: 'department',
      mode: 'edit',
      id: department.id,
      companyId: department.companyId,
      branchId: department.branchId ?? null,
    });
    this.entityForm.patchValue({
      name: department.name,
      branchId: department.branchId ?? '',
      responsibleId: department.managerEmployeeId ?? '',
      leadershipMode: this.modeOf(department.managerEmployeeId),
    });
  }

  editTeam(team: Team): void {
    this.openEntityDialog({
      kind: 'team',
      mode: 'edit',
      id: team.id,
      departmentId: team.departmentId,
    });
    this.entityForm.patchValue({
      name: team.name,
      responsibleId: team.leadEmployeeId ?? '',
      leadershipMode: this.modeOf(team.leadEmployeeId),
    });
  }

  entityTitle(state: EntityDialogState): string {
    const { feminine, noun } = KIND_LABELS[state.kind];
    if (state.mode === 'edit') {
      return `Modifier ${/^[aeéiou]/.test(noun) ? 'l’' : feminine ? 'la ' : 'le '}${noun}`;
    }
    return `Ajouter ${feminine ? 'une' : 'un'} ${noun}`;
  }

  /** Chemin du parent affiché en haut de la fenêtre (ex. Kusa › Tunis › Finance). */
  parentPath(state: EntityDialogState): string {
    const department = this.departments().find((item) => item.id === state.departmentId);
    if (department) {
      const team = this.teams().find((item) => item.id === state.teamId);
      return [this.departmentPath(department), state.mode === 'create' ? team?.name : null]
        .filter(Boolean)
        .join(' › ');
    }
    const company = this.companies().find((item) => item.id === state.companyId);
    const branch = this.branches().find((item) => item.id === state.branchId);
    return [company?.name, branch?.name].filter(Boolean).join(' › ');
  }

  /**
   * Candidats à la direction : employés actifs de la branche (directeur), du département
   * (chef de département), ou de l'équipe — un chef d'équipe peut aussi être rattaché au
   * département sans être membre d'une équipe.
   */
  responsibleCandidates(state: EntityDialogState): Employee[] {
    const team = state.kind === 'team' ? this.teams().find((item) => item.id === state.id) : null;
    return this.employees().filter((employee) => {
      if (employee.status !== 'ACTIVE') return false;
      // Directeur d'entreprise ou de branche : tout employé actif de l'entreprise (il est
      // rattaché automatiquement à la branche).
      if (state.kind === 'company') return employee.companyId === state.id;
      if (state.kind === 'branch') return employee.companyId === state.companyId;
      if (state.kind === 'department') return employee.departmentId === state.id;
      return (
        employee.teamId === state.id ||
        (!employee.teamId && employee.departmentId === team?.departmentId)
      );
    });
  }

  /**
   * Chef de département : tout employé actif de l'entreprise, y compris ceux rattachés à
   * l'entreprise seulement. Celui qui n'est pas encore dans ce département y sera rattaché.
   */
  departmentManagerGroups(state: EntityDialogState): { label: string; employees: Employee[] }[] {
    const candidates = this.employees()
      .filter((employee) => employee.status === 'ACTIVE' && employee.companyId === state.companyId)
      .sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr'),
      );
    const groups = [
      {
        label: 'Déjà dans ce département',
        employees: state.id
          ? candidates.filter((employee) => employee.departmentId === state.id)
          : [],
      },
      {
        label: 'Rattachés à l’entreprise seulement',
        employees: candidates.filter((employee) => !employee.departmentId),
      },
      {
        label: 'Dans un autre département (sera déplacé)',
        employees: candidates.filter(
          (employee) => employee.departmentId && employee.departmentId !== state.id,
        ),
      },
    ];
    return groups.filter((group) => group.employees.length > 0);
  }

  /**
   * Chef d'une nouvelle équipe : tout employé actif de l'entreprise du département.
   * Il sera rattaché à la nouvelle équipe (et donc à ce département).
   */
  teamLeadGroups(state: EntityDialogState): { label: string; employees: Employee[] }[] {
    const department = this.departments().find((item) => item.id === state.departmentId);
    if (!department) return [];
    const candidates = this.employees()
      .filter((employee) => employee.status === 'ACTIVE' && employee.companyId === department.companyId)
      .sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr'),
      );
    const inDepartment = candidates.filter((employee) => employee.departmentId === department.id);
    const groups = [
      {
        label: 'Dans ce département, sans équipe',
        employees: inDepartment.filter((employee) => !employee.teamId),
      },
      {
        label: 'Dans ce département, autre équipe (changera d’équipe)',
        employees: inDepartment.filter((employee) => !!employee.teamId),
      },
      {
        label: 'Rattachés à l’entreprise seulement',
        employees: candidates.filter((employee) => !employee.departmentId),
      },
      {
        label: 'Dans un autre département (sera déplacé)',
        employees: candidates.filter(
          (employee) => employee.departmentId && employee.departmentId !== department.id,
        ),
      },
    ];
    return groups.filter((group) => group.employees.length > 0);
  }

  /** Conséquence du choix du chef d'une nouvelle équipe, affichée sous la liste. */
  teamLeadNotice(state: EntityDialogState): string {
    const employee = this.employees().find((item) => item.id === this.entityValue().responsibleId);
    if (!employee) return '';
    const name = `${employee.firstName} ${employee.lastName}`;
    const team = this.teams().find((item) => item.id === employee.teamId);
    if (employee.departmentId === state.departmentId) {
      return team
        ? `${name} quittera l’équipe « ${team.name} » et sera rattaché à la nouvelle équipe.`
        : `${name} sera rattaché à la nouvelle équipe.`;
    }
    const current = this.departments().find((item) => item.id === employee.departmentId);
    return current
      ? `${name} quittera le département « ${current.name} » et sera rattaché à la nouvelle équipe.`
      : `${name} sera automatiquement rattaché à ce département et à la nouvelle équipe.`;
  }

  /** Conséquence du choix du chef, affichée sous la liste. */
  managerNotice(state: EntityDialogState): string {
    const employee = this.employees().find((item) => item.id === this.entityValue().responsibleId);
    if (!employee || (state.id && employee.departmentId === state.id)) return '';
    const name = `${employee.firstName} ${employee.lastName}`;
    const current = this.departments().find((item) => item.id === employee.departmentId);
    return current
      ? `${name} quittera le département « ${current.name} » et sera rattaché à ce département.`
      : `${name} sera automatiquement rattaché à ce département.`;
  }

  /** Employés rattachés à l'entreprise seulement (ni branche ni département), en attente d'affectation. */
  directEmployeesOfCompany(companyId: string): Employee[] {
    return this.employees().filter(
      (employee) =>
        employee.companyId === companyId && !employee.branchId && !employee.departmentId,
    );
  }

  /** Employés rattachés à la branche sans département (ex. directeur uniquement). */
  directEmployeesOfBranch(branchId: string): Employee[] {
    return this.employees().filter(
      (employee) => employee.branchId === branchId && !employee.departmentId,
    );
  }

  /** Responsabilités affichées sur la carte de l'employé dans l'organigramme. */
  rolesOf(employee: Employee): string[] {
    return [
      ...this.branches()
        .filter((item) => item.directorEmployeeId === employee.id)
        .map((item) => `Directeur · ${item.name}`),
      ...this.departments()
        .filter((item) => item.managerEmployeeId === employee.id)
        .map((item) => `Chef de département · ${item.name}`),
      ...this.teams()
        .filter((item) => item.leadEmployeeId === employee.id)
        .map(
          (item) =>
            `Chef d’équipe · ${item.name}${employee.teamId === item.id ? '' : ' (sans en être membre)'}`,
        ),
    ];
  }

  /** Nom du manager / chef d'équipe affiché dans l'arbre. */
  responsibleName(employeeId?: string | null): string | null {
    const employee = this.employees().find((item) => item.id === employeeId);
    return employee ? `${employee.firstName} ${employee.lastName}` : null;
  }

  dialogBranches(state: EntityDialogState): Branch[] {
    return state.companyId ? this.branchesOf(state.companyId) : [];
  }

  /** Mode des permissions d'un responsable (fusionnées par défaut). */
  private modeOf(employeeId?: string | null): LeadershipPermissionMode {
    return this.employees().find((employee) => employee.id === employeeId)?.leadershipPermissionMode ?? 'MERGE';
  }

  /** Responsable choisi dans la fenêtre : on propose son mode actuel. */
  onResponsibleChange(): void {
    this.entityForm.controls.leadershipMode.setValue(this.modeOf(this.entityForm.controls.responsibleId.value));
  }

  /**
   * @param withNewHead « Ajouter et créer son chef » : le département ou l'équipe est créé
   *   sans chef, puis la popup de création d'un employé s'ouvre, déjà affecté et nommé chef.
   */
  saveEntity(withNewHead = false): void {
    const state = this.entityDialogState();
    if (!state || this.saving()) return;
    if (this.entityForm.invalid) {
      this.entityForm.markAllAsTouched();
      this.dialogError.set('Saisissez le nom (2 caractères minimum).');
      return;
    }
    const value = this.entityForm.getRawValue();
    const name = value.name.trim();
    const taxId = value.taxId.trim();
    if (state.kind === 'company') {
      if (!taxId && state.mode === 'create') {
        this.dialogError.set('Saisissez le matricule fiscal de l’entreprise.');
        return;
      }
      if (taxId && !isValidTaxId(taxId)) {
        this.dialogError.set(
          'Matricule fiscal invalide : 7 chiffres et une lettre clé, par exemple 1234567A/A/M/000.',
        );
        return;
      }
    }
    const conflict = this.nameConflict() || this.taxIdConflict();
    if (conflict) {
      this.dialogError.set(conflict);
      return;
    }
    // Le responsable actuel serait remplacé ou retiré : il lui faut un rôle d'origine.
    if (state.mode === 'edit') {
      const holder = this.currentHolder(state.kind, state.id);
      if (holder && holder !== (value.responsibleId || null) && this.alertIfNoOriginRole(holder, this.holderTitle(state.kind, name))) {
        return;
      }
    }
    const optional = (text: string) => text.trim() || null;
    let logoFailed = false;
    const request = this.entityRequest(state, {
      name,
      taxId,
      address: optional(value.address),
      phone: optional(value.phone),
      branchId: value.branchId || null,
      responsibleId: withNewHead ? null : value.responsibleId || null,
      leadershipMode: value.leadershipMode,
    }).pipe(
      switchMap((saved) => {
        const logo = state.kind === 'company' ? this.logoRequest(saved as Company) : null;
        if (!logo) return of(saved);
        // L'entreprise est enregistrée même si l'envoi du logo échoue.
        return logo.pipe(
          map(() => saved),
          catchError((error: unknown) => {
            logoFailed = true;
            this.error.set(
              apiErrorMessage(
                error,
                'L’entreprise est enregistrée, mais le logo n’a pas pu être envoyé.',
              ),
            );
            return of(saved);
          }),
        );
      }),
    );

    this.saving.set(true);
    this.dialogError.set('');
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.closeEntityDialog();
        if (withNewHead) {
          this.load();
          this.openNewHead(state.kind, saved as Company | Branch | Department | Team);
          return;
        }
        const { feminine, noun } = KIND_LABELS[state.kind];
        if (logoFailed) {
          this.load();
          return;
        }
        this.success.set(
          state.mode === 'edit'
            ? 'Les modifications ont été enregistrées.'
            : `${noun.charAt(0).toUpperCase()}${noun.slice(1)} « ${name} » ajouté${feminine ? 'e' : ''}.`,
        );
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(apiErrorMessage(error, 'L’enregistrement a échoué. Réessayez.'));
      },
    });
  }

  private entityRequest(
    state: EntityDialogState,
    value: {
      name: string;
      taxId: string;
      responsibleId: string | null;
      address: string | null;
      phone: string | null;
      branchId: string | null;
      leadershipMode: LeadershipPermissionMode;
    },
  ): Observable<unknown> {
    const id = state.mode === 'edit' ? state.id : undefined;
    // Mode des permissions : envoyé seulement avec un responsable.
    const mode = value.responsibleId ? { leadershipPermissionMode: value.leadershipMode } : {};
    switch (state.kind) {
      case 'company': {
        const payload = {
          name: value.name,
          taxId: value.taxId,
          address: value.address,
          phone: value.phone,
        };
        if (!id) return this.api.createCompany(payload);
        // Un matricule laissé vide sur une ancienne entreprise n'est pas envoyé.
        const { taxId, ...rest } = payload;
        const director = { directorEmployeeId: value.responsibleId, ...mode };
        return this.api.updateCompany(id, taxId ? { ...payload, ...director } : { ...rest, ...director });
      }
      case 'branch':
        return id
          ? this.api.updateBranch(id, {
              name: value.name,
              address: value.address,
              directorEmployeeId: value.responsibleId,
              ...mode,
            })
          : this.api.createBranch({
              companyId: state.companyId ?? '',
              name: value.name,
              address: value.address,
              directorEmployeeId: value.responsibleId,
              ...mode,
            });
      case 'department':
        return id
          ? this.api.updateDepartment(id, {
              name: value.name,
              managerEmployeeId: value.responsibleId,
              ...mode,
            })
          : this.api.createDepartment({
              companyId: state.companyId ?? '',
              branchId: value.branchId,
              name: value.name,
              managerEmployeeId: value.responsibleId,
              ...mode,
            });
      case 'team':
        return id
          ? this.api.updateTeam(id, { name: value.name, leadEmployeeId: value.responsibleId, ...mode })
          : this.api.createTeam({
              departmentId: state.departmentId ?? '',
              name: value.name,
              leadEmployeeId: value.responsibleId,
              ...mode,
            });
    }
  }

  /** Envoi ou retrait du logo après l'enregistrement de l'entreprise. */
  private logoRequest(company: Company): Observable<unknown> | null {
    const file = this.logoFile();
    // L'en-tête (logo de l'entreprise) se met à jour.
    if (file) return this.api.uploadCompanyLogo(company.id, file).pipe(tap(() => this.accountEvents.identityChanged()));
    if (this.logoRemoved() && company.hasLogo) return this.api.deleteCompanyLogo(company.id).pipe(tap(() => this.accountEvents.identityChanged()));
    return null;
  }

  closeEntityDialog(): void {
    const dialog = this.entityDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.entityDialogState.set(null);
  }

  onEntityDialogClosed(): void {
    this.entityDialogState.set(null);
    this.dialogError.set('');
    this.resetDialogLogo();
  }

  private resetDialogLogo(): void {
    this.logoFile.set(null);
    this.logoRemoved.set(false);
    this.setLogoPreview(null);
  }

  onDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.entityDialog?.nativeElement) this.closeEntityDialog();
  }

  // ─── « Ajouter un employé » : création du chef depuis l'organigramme ────────

  /**
   * Ouvre la popup de création d'un employé, déjà affecté (entreprise, branche, département,
   * équipe) et nommé chef de ce département ou de cette équipe ; ces champs sont verrouillés.
   */
  openNewHead(kind: EntityKind, unit: Company | Branch | Department | Team): void {
    const holder = this.currentHolder(kind, unit.id);
    const title = this.holderTitle(kind, unit.name);
    // Le responsable actuel serait remplacé : il lui faut un rôle d'origine à retrouver.
    if (this.alertIfNoOriginRole(holder, title)) return;
    if (kind === 'company') {
      this.openPreset({ companyId: unit.id, leadership: 'COMPANY_DIRECTOR' }, `nommé ${title}`);
      return;
    }
    if (kind === 'branch') {
      const branch = unit as Branch;
      this.openPreset(
        { companyId: branch.companyId, branchId: branch.id, leadership: 'BRANCH_DIRECTOR' },
        `nommé ${title}`,
      );
      return;
    }
    const departmentId = kind === 'department' ? unit.id : (unit as Team).departmentId;
    const department =
      kind === 'department' ? (unit as Department) : this.departments().find((item) => item.id === departmentId);
    if (!department) return;
    this.openPreset(
      {
        companyId: department.companyId,
        branchId: department.branchId ?? null,
        departmentId,
        teamId: kind === 'team' ? unit.id : null,
        leadership: kind === 'department' ? 'DEPARTMENT_HEAD' : 'TEAM_LEAD',
      },
      `nommé ${title}`,
    );
  }

  /**
   * « Ajouter un employé » au département ou à l'équipe : au lieu de choisir un employé
   * existant, on crée directement un nouveau collaborateur, déjà affecté (poste au choix).
   */
  createNewMember(): void {
    const state = this.assignState();
    if (!state) return;
    const department = this.departments().find((item) => item.id === state.departmentId);
    if (!department) return;
    this.closeAssign();
    this.openPreset(
      {
        companyId: state.companyId,
        branchId: department.branchId ?? null,
        departmentId: state.departmentId,
        teamId: state.kind === 'team' ? state.id : null,
      },
      state.kind === 'team' ? `ajouté à l’équipe « ${state.name} »` : `ajouté au département « ${state.name} »`,
    );
  }

  /**
   * « Ajouter un employé » à l'entreprise ou à la branche : popup de création d'un nouveau
   * collaborateur, déjà rattaché (entreprise, et branche le cas échéant) ; poste au choix.
   */
  addMember(kind: 'company' | 'branch', unit: Company | Branch): void {
    if (kind === 'company') {
      this.openPreset({ companyId: unit.id }, `ajouté à l’entreprise « ${unit.name} »`);
      return;
    }
    const branch = unit as Branch;
    this.openPreset({ companyId: branch.companyId, branchId: branch.id }, `ajouté à la branche « ${branch.name} »`);
  }

  private openPreset(preset: EmployeePreset, outcome: string): void {
    this.presetOutcome = outcome;
    this.success.set('');
    this.createdHead.set(null);
    this.employeePreset.set(preset);
  }

  onHeadCreated(employee: SavedEmployee): void {
    const fullName = `${employee.firstName} ${employee.lastName}`;
    this.createdHead.set({
      fullName,
      outcome: this.presetOutcome,
      username: employee.account?.username,
      temporaryPassword: employee.account?.temporaryPassword,
    });
    this.success.set(`${fullName} a été créé et ${this.presetOutcome}.`);
    this.load();
  }

  // ─── Responsable sans rôle d'origine ────────────────────────────────────────

  /** Responsable actuel d'une unité. */
  private currentHolder(kind: EntityKind, id?: string): string | null {
    if (!id) return null;
    switch (kind) {
      case 'company':
        return this.companies().find((item) => item.id === id)?.directorEmployeeId ?? null;
      case 'branch':
        return this.branches().find((item) => item.id === id)?.directorEmployeeId ?? null;
      case 'department':
        return this.departments().find((item) => item.id === id)?.managerEmployeeId ?? null;
      case 'team':
        return this.teams().find((item) => item.id === id)?.leadEmployeeId ?? null;
    }
  }

  private holderTitle(kind: EntityKind, name: string): string {
    return {
      company: `directeur de l’entreprise « ${name} »`,
      branch: `directeur de la branche « ${name} »`,
      department: `chef du département « ${name} »`,
      team: `chef de l’équipe « ${name} »`,
    }[kind];
  }

  /**
   * Le responsable qui serait remplacé ou retiré n'a pas de rôle d'origine : on l'explique,
   * avec un lien vers sa fiche pour lui en attribuer un, et on n'enregistre pas.
   */
  private alertIfNoOriginRole(holderId: string | null, title: string): boolean {
    const holder = this.employees().find((employee) => employee.id === holderId);
    if (!holder || !lacksOriginRole(holder)) return false;
    this.originAlert.set({ id: holder.id, name: `${holder.firstName} ${holder.lastName}`, title });
    return true;
  }

  private openEntityDialog(state: EntityDialogState): void {
    this.entityForm.reset({
      name: '',
      address: '',
      phone: '',
      taxId: '',
      branchId: '',
      responsibleId: '',
      leadershipMode: 'MERGE',
    });
    this.resetDialogLogo();
    this.entityDialogState.set(state);
    this.dialogError.set('');
    this.success.set('');
    const dialog = this.entityDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
    requestAnimationFrame(() => document.getElementById('entity-name')?.focus());
  }

  /** Boutons Modifier / Supprimer communs à tous les niveaux de l'arbre. */
  editItem(kind: EntityKind, item: Company | Branch | Department | Team): void {
    switch (kind) {
      case 'company':
        return this.editCompany(item as Company);
      case 'branch':
        return this.editBranch(item as Branch);
      case 'department':
        return this.editDepartment(item as Department);
      case 'team':
        return this.editTeam(item as Team);
    }
  }

  deleteItem(kind: EntityKind, item: Company | Branch | Department | Team): void {
    switch (kind) {
      case 'company':
        return this.deleteCompany(item as Company);
      case 'branch':
        return this.deleteBranch(item as Branch);
      case 'department':
        return this.deleteDepartment(item as Department);
      case 'team':
        return this.deleteTeam(item as Team);
    }
  }

  // ─── Suppression ────────────────────────────────────────────────────────────

  deleteCompany(company: Company): void {
    void this.deleteEntity(
      'Supprimer cette entreprise ?',
      'Entreprise',
      company.name,
      this.api.deleteCompany(company.id),
    );
  }

  deleteBranch(branch: Branch): void {
    void this.deleteEntity(
      'Supprimer cette branche ?',
      'Branche',
      branch.name,
      this.api.deleteBranch(branch.id),
    );
  }

  deleteDepartment(department: Department): void {
    void this.deleteEntity(
      'Supprimer ce département ?',
      'Département',
      department.name,
      this.api.deleteDepartment(department.id),
    );
  }

  deleteTeam(team: Team): void {
    void this.deleteEntity(
      'Supprimer cette équipe ?',
      'Équipe',
      team.name,
      this.api.deleteTeam(team.id),
    );
  }

  private async deleteEntity(
    title: string,
    kind: string,
    name: string,
    request: Observable<unknown>,
  ): Promise<void> {
    if (this.saving()) return;
    const confirmed = await this.confirmDialog.confirm({
      title,
      details: [{ label: kind, value: name }],
    });
    if (!confirmed || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.success.set('L’élément a été supprimé.');
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La suppression a échoué.'));
      },
    });
  }

  initials(employee: { firstName: string; lastName: string }): string {
    return `${employee.firstName.charAt(0)}${employee.lastName.charAt(0)}`.toLocaleUpperCase();
  }
}

/** Comparaison de recherche sans casse ni accents. */
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .trim();
}
