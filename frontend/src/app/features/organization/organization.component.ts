import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable, switchMap } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/http-error';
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

export type EntityKind = 'company' | 'branch' | 'department' | 'team' | 'position';

/** Fenêtre de création / modification : le parent vient de l'endroit où l'on a cliqué dans l'arbre. */
export interface EntityDialogState {
  kind: EntityKind;
  mode: 'create' | 'edit';
  id?: string;
  companyId?: string;
  branchId?: string | null;
  departmentId?: string;
  teamId?: string | null;
}

/** Postes regroupés par département (« Entreprise › Branche › Département »), pour les listes. */
export interface PositionGroup {
  label: string;
  positions: { id: string; label: string }[];
}

const KIND_LABELS: Record<EntityKind, { feminine: boolean; noun: string }> = {
  company: { feminine: true, noun: 'entreprise' },
  branch: { feminine: true, noun: 'branche' },
  department: { feminine: false, noun: 'département' },
  team: { feminine: true, noun: 'équipe' },
  position: { feminine: false, noun: 'poste' },
};

const NAME_VALIDATORS = [Validators.required, Validators.minLength(2), Validators.maxLength(120)];

@Component({
  selector: 'app-organization',
  imports: [NgTemplateOutlet, ReactiveFormsModule, RouterLink],
  templateUrl: './organization.component.html',
  styleUrl: './organization.component.scss',
})
export class OrganizationComponent implements OnInit {
  private readonly api = inject(OrganizationApiService);
  readonly auth = inject(AuthService);
  @ViewChild('entityDialog') private entityDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('assignDialog') private assignDialog?: ElementRef<HTMLDialogElement>;

  readonly companies = signal<Company[]>([]);
  readonly branches = signal<Branch[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly teams = signal<Team[]>([]);
  readonly positions = signal<Position[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly entityDialogState = signal<EntityDialogState | null>(null);
  readonly assignOpen = signal(false);
  readonly employeeSearch = signal('');

  readonly canManage = () => this.auth.hasPermission('organization.manage');
  readonly canReadRoles = () => this.auth.hasPermission('role.read');

  readonly entityForm = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: NAME_VALIDATORS }),
    address: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(300)] }),
    phone: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    branchId: new FormControl('', { nonNullable: true }),
    teamId: new FormControl('', { nonNullable: true }),
    parentPositionId: new FormControl('', { nonNullable: true }),
  });

  readonly assignForm = new FormGroup({
    employeeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    mode: new FormControl<'existing' | 'new'>('existing', { nonNullable: true }),
    positionId: new FormControl('', { nonNullable: true }),
    departmentId: new FormControl('', { nonNullable: true }),
    teamId: new FormControl('', { nonNullable: true }),
    title: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(120)] }),
  });

  // Valeurs du formulaire d'affectation en signaux (application sans zone.js).
  readonly assignMode = toSignal(this.assignForm.controls.mode.valueChanges, {
    initialValue: 'existing' as const,
  });
  readonly assignDepartmentId = toSignal(this.assignForm.controls.departmentId.valueChanges, {
    initialValue: '',
  });
  readonly assignEmployeeId = toSignal(this.assignForm.controls.employeeId.valueChanges, {
    initialValue: '',
  });
  readonly assignPositionId = toSignal(this.assignForm.controls.positionId.valueChanges, {
    initialValue: '',
  });

  readonly assignedCount = computed(
    () => this.employees().filter((employee) => Boolean(employee.positionId)).length,
  );

  readonly filteredEmployees = computed(() => {
    const query = this.employeeSearch().trim().toLocaleLowerCase();
    if (!query) return this.employees();
    return this.employees().filter((employee) =>
      [
        employee.firstName,
        employee.lastName,
        employee.employeeNumber,
        employee.position?.title ?? '',
        employee.position?.department.name ?? '',
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query),
    );
  });

  /** Tous les départements, avec leur chemin complet (pour les listes de sélection). */
  readonly departmentOptions = computed(() =>
    this.departments().map((department) => ({
      id: department.id,
      label: this.departmentPath(department),
    })),
  );

  readonly positionGroups = computed<PositionGroup[]>(() =>
    this.departments()
      .map((department) => ({
        label: this.departmentPath(department),
        positions: this.positions()
          .filter((position) => position.departmentId === department.id)
          .map((position) => ({
            id: position.id,
            label: position.team ? `${position.title} · ${position.team.name}` : position.title,
          })),
      }))
      .filter((group) => group.positions.length > 0),
  );

  readonly assignTeams = computed(() =>
    this.teams().filter((team) => team.departmentId === this.assignDepartmentId()),
  );

  /** Ce que l'affectation va changer dans le dossier de l'employé (département, branche). */
  readonly assignmentPreview = computed(() => {
    const employee = this.employees().find((item) => item.id === this.assignEmployeeId());
    const departmentId =
      this.assignMode() === 'new'
        ? this.assignDepartmentId()
        : this.positions().find((item) => item.id === this.assignPositionId())?.departmentId;
    const department = this.departments().find((item) => item.id === departmentId);
    if (!employee || !department) return '';
    const current = (employee.departments ?? []).map((item) => item.department.id);
    if (current.includes(department.id)) return '';
    const sameBranch = (employee.branchId ?? null) === (department.branchId ?? null);
    return current.length > 0 && sameBranch
      ? `Le département « ${department.name} » sera ajouté au dossier de l’employé.`
      : `L’employé sera affecté au département « ${department.name} »${
          department.branch ? ` (branche ${department.branch.name})` : ''
        }.`;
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
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Impossible de charger l’organisation. Vérifiez vos permissions.');
        this.loading.set(false);
      },
    });
  }

  // ─── Arbre ──────────────────────────────────────────────────────────────────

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

  positionsOfTeam(teamId: string): Position[] {
    return this.positions().filter((position) => position.teamId === teamId);
  }

  /** Postes du département qui ne sont dans aucune équipe. */
  directPositionsOf(departmentId: string): Position[] {
    return this.positions().filter(
      (position) => position.departmentId === departmentId && !position.teamId,
    );
  }

  occupantNames(position: Position): string {
    return position.employees
      .map((employee) => `${employee.firstName} ${employee.lastName}`)
      .join(', ');
  }

  departmentPath(department: Department): string {
    return [department.company.name, department.branch?.name, department.name]
      .filter(Boolean)
      .join(' › ');
  }

  employeePositionLabel(employee: Employee): string {
    const position = employee.position;
    if (!position) return '';
    return [position.department.name, position.team?.name].filter(Boolean).join(' › ');
  }

  // ─── Création / modification ────────────────────────────────────────────────

  openCreate(kind: EntityKind, parent: Omit<EntityDialogState, 'kind' | 'mode'> = {}): void {
    this.openEntityDialog({ kind, mode: 'create', ...parent });
    this.entityForm.patchValue({
      branchId: parent.branchId ?? '',
      teamId: parent.teamId ?? '',
    });
  }

  editCompany(company: Company): void {
    this.openEntityDialog({ kind: 'company', mode: 'edit', id: company.id });
    this.entityForm.patchValue({
      name: company.name,
      address: company.address ?? '',
      phone: company.phone ?? '',
    });
  }

  editBranch(branch: Branch): void {
    this.openEntityDialog({
      kind: 'branch',
      mode: 'edit',
      id: branch.id,
      companyId: branch.companyId,
    });
    this.entityForm.patchValue({ name: branch.name, address: branch.address ?? '' });
  }

  editDepartment(department: Department): void {
    this.openEntityDialog({
      kind: 'department',
      mode: 'edit',
      id: department.id,
      companyId: department.companyId,
      branchId: department.branchId ?? null,
    });
    this.entityForm.patchValue({ name: department.name, branchId: department.branchId ?? '' });
  }

  editTeam(team: Team): void {
    this.openEntityDialog({
      kind: 'team',
      mode: 'edit',
      id: team.id,
      departmentId: team.departmentId,
    });
    this.entityForm.patchValue({ name: team.name });
  }

  editPosition(position: Position): void {
    this.openEntityDialog({
      kind: 'position',
      mode: 'edit',
      id: position.id,
      departmentId: position.departmentId,
      teamId: position.teamId ?? null,
    });
    this.entityForm.patchValue({
      name: position.title,
      teamId: position.teamId ?? '',
      parentPositionId: position.parentPositionId ?? '',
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

  dialogBranches(state: EntityDialogState): Branch[] {
    return state.companyId ? this.branchesOf(state.companyId) : [];
  }

  dialogTeams(state: EntityDialogState): Team[] {
    return state.departmentId ? this.teamsOf(state.departmentId) : [];
  }

  /** Postes de rattachement possibles : même département, sauf le poste lui-même. */
  dialogParentPositions(state: EntityDialogState): Position[] {
    return this.positions().filter(
      (position) => position.departmentId === state.departmentId && position.id !== state.id,
    );
  }

  saveEntity(): void {
    const state = this.entityDialogState();
    if (!state || this.saving()) return;
    if (this.entityForm.invalid) {
      this.entityForm.markAllAsTouched();
      this.dialogError.set(
        state.kind === 'position'
          ? 'Saisissez l’intitulé du poste (2 caractères minimum).'
          : 'Saisissez le nom (2 caractères minimum).',
      );
      return;
    }
    const value = this.entityForm.getRawValue();
    const name = value.name.trim();
    const optional = (text: string) => text.trim() || null;
    const request = this.entityRequest(state, {
      name,
      address: optional(value.address),
      phone: optional(value.phone),
      branchId: value.branchId || null,
      teamId: value.teamId || null,
      parentPositionId: value.parentPositionId || null,
    });

    this.saving.set(true);
    this.dialogError.set('');
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.closeEntityDialog();
        const { feminine, noun } = KIND_LABELS[state.kind];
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
      address: string | null;
      phone: string | null;
      branchId: string | null;
      teamId: string | null;
      parentPositionId: string | null;
    },
  ): Observable<unknown> {
    const id = state.mode === 'edit' ? state.id : undefined;
    switch (state.kind) {
      case 'company': {
        const payload = { name: value.name, address: value.address, phone: value.phone };
        return id ? this.api.updateCompany(id, payload) : this.api.createCompany(payload);
      }
      case 'branch':
        return id
          ? this.api.updateBranch(id, { name: value.name, address: value.address })
          : this.api.createBranch({
              companyId: state.companyId ?? '',
              name: value.name,
              address: value.address,
            });
      case 'department':
        return id
          ? this.api.updateDepartment(id, { name: value.name })
          : this.api.createDepartment({
              companyId: state.companyId ?? '',
              branchId: value.branchId,
              name: value.name,
            });
      case 'team':
        return id
          ? this.api.updateTeam(id, { name: value.name })
          : this.api.createTeam({ departmentId: state.departmentId ?? '', name: value.name });
      case 'position':
        return id
          ? this.api.updatePosition(id, {
              title: value.name,
              teamId: value.teamId,
              parentPositionId: value.parentPositionId,
            })
          : this.api.createPosition({
              departmentId: state.departmentId ?? '',
              teamId: value.teamId,
              parentPositionId: value.parentPositionId,
              title: value.name,
            });
    }
  }

  closeEntityDialog(): void {
    const dialog = this.entityDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.entityDialogState.set(null);
  }

  onEntityDialogClosed(): void {
    this.entityDialogState.set(null);
    this.dialogError.set('');
  }

  onDialogBackdropClick(event: MouseEvent, which: 'entity' | 'assign'): void {
    const dialog = (which === 'entity' ? this.entityDialog : this.assignDialog)?.nativeElement;
    if (event.target !== dialog) return;
    if (which === 'entity') this.closeEntityDialog();
    else this.closeAssignDialog();
  }

  private openEntityDialog(state: EntityDialogState): void {
    this.entityForm.reset({
      name: '',
      address: '',
      phone: '',
      branchId: '',
      teamId: '',
      parentPositionId: '',
    });
    this.entityDialogState.set(state);
    this.dialogError.set('');
    this.success.set('');
    const dialog = this.entityDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
    requestAnimationFrame(() => document.getElementById('entity-name')?.focus());
  }

  /** Boutons Modifier / Supprimer communs à tous les niveaux de l'arbre. */
  editItem(kind: EntityKind, item: Company | Branch | Department | Team | Position): void {
    switch (kind) {
      case 'company':
        return this.editCompany(item as Company);
      case 'branch':
        return this.editBranch(item as Branch);
      case 'department':
        return this.editDepartment(item as Department);
      case 'team':
        return this.editTeam(item as Team);
      case 'position':
        return this.editPosition(item as Position);
    }
  }

  deleteItem(kind: EntityKind, item: Company | Branch | Department | Team | Position): void {
    switch (kind) {
      case 'company':
        return this.deleteCompany(item as Company);
      case 'branch':
        return this.deleteBranch(item as Branch);
      case 'department':
        return this.deleteDepartment(item as Department);
      case 'team':
        return this.deleteTeam(item as Team);
      case 'position':
        return this.deletePosition(item as Position);
    }
  }

  // ─── Suppression ────────────────────────────────────────────────────────────

  deleteCompany(company: Company): void {
    this.deleteEntity(
      `Supprimer l’entreprise « ${company.name} » ?`,
      this.api.deleteCompany(company.id),
    );
  }

  deleteBranch(branch: Branch): void {
    this.deleteEntity(`Supprimer la branche « ${branch.name} » ?`, this.api.deleteBranch(branch.id));
  }

  deleteDepartment(department: Department): void {
    this.deleteEntity(
      `Supprimer le département « ${department.name} » ?`,
      this.api.deleteDepartment(department.id),
    );
  }

  deleteTeam(team: Team): void {
    this.deleteEntity(`Supprimer l’équipe « ${team.name} » ?`, this.api.deleteTeam(team.id));
  }

  deletePosition(position: Position): void {
    this.deleteEntity(
      `Supprimer le poste « ${position.title} » ?`,
      this.api.deletePosition(position.id),
    );
  }

  private deleteEntity(confirmation: string, request: Observable<unknown>): void {
    if (this.saving() || !window.confirm(confirmation)) return;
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

  // ─── Affectation des postes aux employés ────────────────────────────────────

  /** Depuis la liste des employés (employé choisi) ou depuis un poste de l'arbre (poste choisi). */
  openAssign(options: { employee?: Employee; position?: Position } = {}): void {
    this.assignForm.reset({
      employeeId: options.employee?.id ?? '',
      mode: 'existing',
      positionId: options.position?.id ?? options.employee?.positionId ?? '',
      departmentId: options.position?.departmentId ?? options.employee?.position?.departmentId ?? '',
      teamId: '',
      title: '',
    });
    this.dialogError.set('');
    this.success.set('');
    this.assignOpen.set(true);
    const dialog = this.assignDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  setAssignMode(mode: 'existing' | 'new'): void {
    this.assignForm.controls.mode.setValue(mode);
    this.dialogError.set('');
  }

  onAssignDepartmentChange(): void {
    this.assignForm.controls.teamId.setValue('');
  }

  saveAssignment(): void {
    if (this.saving()) return;
    const value = this.assignForm.getRawValue();
    if (!value.employeeId) {
      this.dialogError.set('Choisissez l’employé.');
      return;
    }
    let request: Observable<Employee>;
    if (value.mode === 'existing') {
      if (!value.positionId) {
        this.dialogError.set('Choisissez le poste à affecter.');
        return;
      }
      request = this.api.assignEmployeePosition(value.employeeId, value.positionId);
    } else {
      const title = value.title.trim();
      if (!value.departmentId || title.length < 2) {
        this.assignForm.markAllAsTouched();
        this.dialogError.set('Choisissez le département et saisissez l’intitulé du nouveau poste.');
        return;
      }
      request = this.api
        .createPosition({ departmentId: value.departmentId, teamId: value.teamId || null, title })
        .pipe(
          switchMap((position) => this.api.assignEmployeePosition(value.employeeId, position.id)),
        );
    }

    this.saving.set(true);
    this.dialogError.set('');
    request.subscribe({
      next: (employee) => {
        this.saving.set(false);
        this.closeAssignDialog();
        this.success.set(
          `${employee.firstName} ${employee.lastName} occupe maintenant le poste « ${employee.position?.title ?? ''} ».`,
        );
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        // Le poste a pu être créé même si l'affectation a échoué : on recharge l'arbre.
        if (value.mode === 'new') this.load();
        this.dialogError.set(apiErrorMessage(error, 'L’affectation a échoué. Réessayez.'));
      },
    });
  }

  closeAssignDialog(): void {
    const dialog = this.assignDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    this.assignOpen.set(false);
  }

  onAssignDialogClosed(): void {
    this.assignOpen.set(false);
    this.dialogError.set('');
  }

  onEmployeeSearch(event: Event): void {
    this.employeeSearch.set((event.target as HTMLInputElement).value);
  }

  initials(employee: { firstName: string; lastName: string }): string {
    return `${employee.firstName.charAt(0)}${employee.lastName.charAt(0)}`.toLocaleUpperCase();
  }
}
