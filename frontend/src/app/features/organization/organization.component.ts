import { NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import {
  Branch,
  Company,
  Department,
  Employee,
  OrganizationApiService,
  OrganizationChart,
  Team,
} from '../../core/organization/organization-api.service';

export type EntityKind = 'company' | 'branch' | 'department' | 'team';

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

const KIND_LABELS: Record<EntityKind, { feminine: boolean; noun: string }> = {
  company: { feminine: true, noun: 'entreprise' },
  branch: { feminine: true, noun: 'branche' },
  department: { feminine: false, noun: 'département' },
  team: { feminine: true, noun: 'équipe' },
};

const NAME_VALIDATORS = [Validators.required, Validators.minLength(2), Validators.maxLength(120)];

@Component({
  selector: 'app-organization',
  imports: [NgTemplateOutlet, ReactiveFormsModule],
  templateUrl: './organization.component.html',
  styleUrl: './organization.component.scss',
})
export class OrganizationComponent implements OnInit {
  private readonly api = inject(OrganizationApiService);
  readonly auth = inject(AuthService);
  @ViewChild('entityDialog') private entityDialog?: ElementRef<HTMLDialogElement>;

  readonly companies = signal<Company[]>([]);
  readonly branches = signal<Branch[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly teams = signal<Team[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly entityDialogState = signal<EntityDialogState | null>(null);

  readonly canManage = () => this.auth.hasPermission('organization.manage');

  readonly entityForm = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: NAME_VALIDATORS }),
    address: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(300)] }),
    phone: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    branchId: new FormControl('', { nonNullable: true }),
  });

  /** Employés placés dans l'organigramme (entreprise et département renseignés sur leur fiche). */
  readonly assignedCount = computed(
    () => this.employees().filter((employee) => Boolean(employee.departmentId)).length,
  );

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

  saveEntity(): void {
    const state = this.entityDialogState();
    if (!state || this.saving()) return;
    if (this.entityForm.invalid) {
      this.entityForm.markAllAsTouched();
      this.dialogError.set('Saisissez le nom (2 caractères minimum).');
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

  onDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.entityDialog?.nativeElement) this.closeEntityDialog();
  }

  private openEntityDialog(state: EntityDialogState): void {
    this.entityForm.reset({
      name: '',
      address: '',
      phone: '',
      branchId: '',
    });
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

  initials(employee: { firstName: string; lastName: string }): string {
    return `${employee.firstName.charAt(0)}${employee.lastName.charAt(0)}`.toLocaleUpperCase();
  }
}
