import { Component, ElementRef, OnInit, ViewChild, inject, signal } from '@angular/core';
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
type StructureModule = EditableEntityType | 'employee';

@Component({
  selector: 'app-organization',
  imports: [NgTemplateOutlet, ReactiveFormsModule],
  templateUrl: './organization.component.html',
  styleUrl: './organization.component.scss',
})
export class OrganizationComponent implements OnInit {
  private readonly api = inject(OrganizationApiService);
  private readonly usersApi = inject(UsersApiService);
  readonly auth = inject(AuthService);
  @ViewChild('entityDialog') private entityDialog?: ElementRef<HTMLDialogElement>;

  readonly companies = signal<Company[]>([]);
  readonly branches = signal<Branch[]>([]);
  readonly departments = signal<Department[]>([]);
  readonly teams = signal<Team[]>([]);
  readonly positions = signal<Position[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly activeUsers = signal<ManagedUser[]>([]);
  readonly employeePositionControls = signal<Record<string, FormControl<string>>>({});
  readonly editingEntity = signal<{ type: EditableEntityType; id: string } | null>(null);
  readonly activeModule = signal<StructureModule | null>(null);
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

  entityName(module: StructureModule): string {
    const names: Record<StructureModule, string> = {
      company: 'l’entreprise',
      branch: 'la branche',
      department: 'le département',
      team: 'l’équipe',
      position: 'le poste',
      employee: 'la fiche employé',
    };
    return names[module];
  }

  entityAction(module: StructureModule): string {
    const editing = module !== 'employee' && this.isEditing(module);
    return `${editing ? 'Modifier' : 'Créer'} ${this.entityName(module)}`;
  }

  editCompany(company: Company): void {
    this.showEntityModule('company', company.id);
    this.companyForm.reset({
      code: company.code,
      name: company.name,
      address: company.address ?? '',
      phone: company.phone ?? '',
    });
  }

  editBranch(branch: Branch): void {
    this.showEntityModule('branch', branch.id);
    this.branchForm.reset({
      companyId: branch.companyId,
      code: branch.code,
      name: branch.name,
      address: branch.address ?? '',
    });
  }

  editDepartment(department: Department): void {
    this.showEntityModule('department', department.id);
    this.departmentForm.reset({
      companyId: department.companyId,
      branchId: department.branchId ?? '',
      code: department.code,
      name: department.name,
    });
  }

  editTeam(team: Team): void {
    this.showEntityModule('team', team.id);
    this.teamForm.reset({
      departmentId: team.departmentId,
      code: team.code,
      name: team.name,
    });
  }

  editPosition(position: Position): void {
    this.showEntityModule('position', position.id);
    this.positionForm.reset({
      departmentId: position.departmentId,
      teamId: position.teamId ?? '',
      parentPositionId: position.parentPositionId ?? '',
      code: position.code,
      title: position.title,
    });
  }

  cancelEdit(): void {
    this.closeEntityDialog();
  }

  openEntityModule(module: StructureModule): void {
    this.showEntityModule(module);
  }

  closeEntityDialog(): void {
    const dialog = this.entityDialog?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    } else {
      this.onEntityDialogClosed();
    }
  }

  onEntityDialogClosed(): void {
    this.activeModule.set(null);
    this.resetEntityForms();
    this.error.set('');
  }

  onEntityDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.entityDialog?.nativeElement) {
      this.closeEntityDialog();
    }
  }

  private showEntityModule(module: StructureModule, entityId?: string): void {
    this.resetEntityForms();
    this.activeModule.set(module);
    this.editingEntity.set(
      entityId && module !== 'employee' ? { type: module, id: entityId } : null,
    );
    this.error.set('');
    const dialog = this.entityDialog?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  private resetEntityForms(): void {
    this.editingEntity.set(null);
    this.companyForm.reset();
    this.branchForm.reset();
    this.departmentForm.reset();
    this.teamForm.reset();
    this.positionForm.reset();
    this.employeeForm.reset();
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
        this.closeEntityDialog();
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
