import {
  Component,
  computed,
  ElementRef,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, debounceTime, of, switchMap } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../../core/auth/auth.service';
import {
  Project,
  PROJECT_ROLE_LABELS,
  PROJECT_STATUS_LABELS,
  ProjectFilters,
  ProjectOptions,
  ProjectPayload,
  ProjectRole,
  ProjectsApiService,
  ProjectStatus,
  AppliedProjectRules,
  DEFAULT_TASK_ASSIGNERS,
  TASK_ASSIGNER_OPTIONS,
  TaskAssignerRole,
} from '../../../core/projects/projects-api.service';
import { apiErrorMessage } from '../../../core/http-error';
import { ProjectTasksDialogComponent } from '../tasks/project-tasks-dialog.component';

const PAGE_SIZE = 10;

/** Editable copy of a project in the form dialog. */
interface ProjectForm {
  name: string;
  description: string;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
  sprintDurationWeeks: number;
  companyId: string;
  branchId: string;
  departmentId: string;
  teamId: string;
  scrumMasterId: string;
  productOwnerId: string;
  /** choice : « q:<id> » pour une spécialité (qualification), sinon un rôle du projet. */
  team: { employeeId: string; choice: string }[];
  /** Qui crée et assigne les tâches (pré-rempli par la règle de l'entreprise). */
  taskAssignerRoles: TaskAssignerRole[];
}

/** Options du champ « Rôle » d'une ligne Membre, groupées par poste. */
interface RoleGroup {
  label: string;
  options: { value: string; label: string }[];
}

const SPECIALTY_PREFIX = 'q:';

function emptyForm(): ProjectForm {
  const today = new Date().toISOString().slice(0, 10);
  return {
    name: '',
    description: '',
    status: 'SCHEDULED',
    startDate: today,
    endDate: today,
    sprintDurationWeeks: 2,
    companyId: '',
    branchId: '',
    departmentId: '',
    teamId: '',
    scrumMasterId: '',
    productOwnerId: '',
    team: [],
    taskAssignerRoles: [...DEFAULT_TASK_ASSIGNERS],
  };
}

/** « Liste des projets »: filters, table, and the create / edit / archive dialogs. */
@Component({
  selector: 'app-project-list',
  imports: [DatePipe, FormsModule, ProjectTasksDialogComponent],
  templateUrl: './project-list.component.html',
  styleUrls: ['../../../shared/page.scss', './project-list.component.scss'],
})
export class ProjectListComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);
  private readonly auth = inject(AuthService);
  private readonly formDialog = viewChild<ElementRef<HTMLDialogElement>>('formDialog');
  private readonly archiveDialog = viewChild<ElementRef<HTMLDialogElement>>('archiveDialog');
  readonly tasksDialog = viewChild.required(ProjectTasksDialogComponent);

  readonly statusLabels = PROJECT_STATUS_LABELS;
  readonly roleLabels = PROJECT_ROLE_LABELS;
  readonly statuses = Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[];
  readonly teamRoles: ProjectRole[] = ['DEVELOPER', 'TESTER'];
  /** Règle de l'entreprise choisie (Configuration › Projets). */
  readonly rules = signal<AppliedProjectRules>({
    maxScrumMasters: 1,
    maxProductOwners: 1,
    allowMultipleRoles: false,
    taskAssignerRoles: [...DEFAULT_TASK_ASSIGNERS],
    source: 'default',
  });

  /** Rôles proposés sur les lignes « Membre » : SM / PO en plus si l'entreprise en autorise plusieurs. */
  readonly memberRoles = computed<ProjectRole[]>(() => {
    const rules = this.rules();
    return [
      ...this.teamRoles,
      ...(rules.maxScrumMasters > 1 ? (['SCRUM_MASTER'] as ProjectRole[]) : []),
      ...(rules.maxProductOwners > 1 ? (['PRODUCT_OWNER'] as ProjectRole[]) : []),
    ];
  });

  /**
   * Choix du rôle d'un membre : uniquement les spécialités choisies dans sa fiche employé,
   * plus Scrum Master / Product Owner si l'entreprise en autorise plusieurs.
   * Sans spécialité, les rôles génériques Développeur / Testeur restent proposés.
   */
  memberRoleGroups(member: ProjectForm['team'][number]): RoleGroup[] {
    if (!member.employeeId) return [];
    const labels = new Map((this.options()?.qualifications ?? []).map((item) => [item.id, item.label]));
    const employee = this.options()?.employees.find((item) => item.id === member.employeeId);
    const ids = [
      ...new Set([
        ...(employee?.qualificationId ? [employee.qualificationId] : []),
        ...(employee?.qualificationLinks ?? []).map((link) => link.qualificationId),
      ]),
    ];
    const specialties = ids
      .filter((id) => labels.has(id))
      .map((id) => ({ value: SPECIALTY_PREFIX + id, label: labels.get(id)! }));
    // Projet existant : garder le rôle déjà enregistré même s'il n'est plus dans la fiche.
    if (member.choice.startsWith(SPECIALTY_PREFIX) && !specialties.some((item) => item.value === member.choice)) {
      const id = member.choice.slice(SPECIALTY_PREFIX.length);
      specialties.push({ value: member.choice, label: labels.get(id) ?? 'Spécialité actuelle' });
    }
    // Sans spécialité : rôles génériques ; un rôle générique déjà enregistré reste proposé.
    const generic: ProjectRole[] = specialties.length ? [] : [...this.teamRoles];
    if (member.choice && !member.choice.startsWith(SPECIALTY_PREFIX)) {
      generic.push(member.choice as ProjectRole);
    }
    const scrum = this.memberRoles().filter((role) => role === 'SCRUM_MASTER' || role === 'PRODUCT_OWNER');
    const projectRoles = [...new Set([...generic, ...scrum])];
    return [
      ...(specialties.length ? [{ label: 'Ses spécialités du poste', options: specialties }] : []),
      ...(projectRoles.length
        ? [{ label: 'Rôles du projet', options: projectRoles.map((role) => ({ value: role, label: this.roleLabels[role] })) }]
        : []),
    ];
  }

  readonly rulesSummary = computed(() => {
    const rules = this.rules();
    const plural = (count: number, label: string) => `${count} ${label}${count > 1 ? 's' : ''}`;
    const origin =
      rules.source === 'company' ? 'Règle de l’entreprise' : 'Règle générale';
    return `${origin} : jusqu’à ${plural(rules.maxScrumMasters, 'Scrum Master')} et ${plural(
      rules.maxProductOwners,
      'Product Owner',
    )} ; ${rules.allowMultipleRoles ? 'une personne peut cumuler plusieurs rôles' : 'un seul rôle par personne'}.`;
  });
  readonly canManage = () => this.auth.hasPermission('project.manage');
  /** Voir tous les projets, archives comprises (lecture seule ou gestion). */
  readonly canViewAll = () => this.auth.hasPermission('project.all.read');

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly dialogError = signal('');
  readonly success = signal('');
  readonly projects = signal<Project[]>([]);
  readonly options = signal<ProjectOptions | null>(null);
  readonly page = signal(1);

  filters: ProjectFilters = { name: '', status: '', from: '', to: '', archived: false };
  form: ProjectForm = emptyForm();
  readonly editingId = signal<string | null>(null);
  /** Nom déjà porté par un autre projet (vérifié par le serveur pendant la saisie). */
  readonly nameTaken = signal('');
  private readonly nameChecks = new Subject<string>();
  readonly archiving = signal<Project | null>(null);
  archiveReason = '';

  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.projects().length / PAGE_SIZE)));
  readonly visible = computed(() => {
    const start = (Math.min(this.page(), this.pageCount()) - 1) * PAGE_SIZE;
    return this.projects().slice(start, start + PAGE_SIZE);
  });

  constructor() {
    this.nameChecks
      .pipe(
        debounceTime(350),
        switchMap((typed) => {
          const name = typed.trim();
          if (name.length < 2 || !this.canManage()) return of(null);
          return this.api.nameAvailability(name, this.editingId()).pipe(catchError(() => of(null)));
        }),
        takeUntilDestroyed(),
      )
      .subscribe((answer) => {
        // La réponse ne vaut que pour le nom encore affiché dans le champ.
        if (!answer || answer.name !== this.form.name.trim()) return;
        this.nameTaken.set(answer.available ? '' : 'Un projet porte déjà ce nom.');
      });
  }

  ngOnInit(): void {
    this.load();
  }

  onNameChange(name: string): void {
    this.nameTaken.set('');
    this.nameChecks.next(name);
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.list(this.filters).subscribe({
      next: (projects) => {
        this.projects.set(projects);
        this.page.set(1);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.messageOf(error, 'Impossible de charger les projets.'));
        this.loading.set(false);
      },
    });
  }

  hasFilters(): boolean {
    const { name, status, from, to } = this.filters;
    return !!(name || status || from || to);
  }

  resetFilters(): void {
    this.filters = { name: '', status: '', from: '', to: '', archived: this.filters.archived };
    this.load();
  }

  toggleArchived(): void {
    this.filters = { ...this.filters, archived: !this.filters.archived };
    this.load();
  }

  previousPage(): void {
    this.page.update((page) => Math.max(1, page - 1));
  }

  nextPage(): void {
    this.page.update((page) => Math.min(this.pageCount(), page + 1));
  }

  // ── Display helpers ──

  memberName(project: Project, role: ProjectRole): string {
    const names = project.members
      .filter((item) => item.role === role)
      .map((item) => `${item.employee.firstName} ${item.employee.lastName}`);
    return names.length ? names.join(', ') : '—';
  }

  organization(project: Project): string {
    return [project.company?.name, project.branch?.name, project.department?.name, project.team?.name]
      .filter(Boolean)
      .join(' › ');
  }

  employeeLabel(employee: { firstName: string; lastName: string; employeeNumber: string }): string {
    return `${employee.lastName} ${employee.firstName} (${employee.employeeNumber})`;
  }

  // ── Create / edit dialog ──

  /** Message affiché quand un changement de périmètre retire des membres. */
  readonly scopeNotice = signal('');

  readonly branches = () =>
    (this.options()?.branches ?? []).filter((branch) => branch.companyId === this.form.companyId);

  readonly departments = () =>
    (this.options()?.departments ?? []).filter(
      (department) =>
        department.companyId === this.form.companyId &&
        (!this.form.branchId || department.branchId === this.form.branchId),
    );

  readonly teams = () =>
    (this.options()?.teams ?? []).filter((team) => team.departmentId === this.form.departmentId);

  /** Employés affectés à l'entreprise du projet et, s'ils sont choisis, à sa branche, son département et son équipe. */
  scopedEmployees() {
    const { companyId, branchId, departmentId, teamId } = this.form;
    if (!companyId) return [];
    return (this.options()?.employees ?? []).filter(
      (employee) =>
        employee.companyId === companyId &&
        (!branchId || employee.branchId === branchId) &&
        (!departmentId || employee.departmentId === departmentId) &&
        (!teamId || employee.teamId === teamId),
    );
  }

  /** Périmètre lisible, ex. « Kusa › Finance › Paie ». */
  scopeLabel(): string {
    const options = this.options();
    const name = (items: { id: string; name: string }[] | undefined, id: string) =>
      items?.find((item) => item.id === id)?.name;
    return [
      name(options?.companies, this.form.companyId),
      name(options?.branches, this.form.branchId),
      name(options?.departments, this.form.departmentId),
      name(options?.teams, this.form.teamId),
    ]
      .filter(Boolean)
      .join(' › ');
  }

  /** Employees in scope not yet used in another slot of the form. */
  availableEmployees(current: string) {
    // Cumul autorisé : la même personne peut occuper plusieurs lignes (avec des rôles différents).
    if (this.rules().allowMultipleRoles) return this.scopedEmployees();
    const used = new Set(
      [this.form.scrumMasterId, this.form.productOwnerId, ...this.form.team.map((item) => item.employeeId)].filter(
        (id) => id && id !== current,
      ),
    );
    return this.scopedEmployees().filter((employee) => !used.has(employee.id));
  }

  /** Charge la règle de l'entreprise pour adapter le formulaire. */
  private loadRules(companyId: string): void {
    if (!companyId) return;
    this.api.rules(companyId).subscribe({
      next: (rules) => {
        this.rules.set(rules);
        // Nouveau projet : « Qui assigne les tâches » suit la règle de l'entreprise tant qu'on n'y a pas touché.
        if (!this.editingId() && !this.assignersEdited) {
          this.form.taskAssignerRoles = [...(rules.taskAssignerRoles?.length ? rules.taskAssignerRoles : DEFAULT_TASK_ASSIGNERS)];
        }
      },
      error: () => undefined,
    });
  }

  onCompanyChange(): void {
    this.loadRules(this.form.companyId);
    this.form.branchId = '';
    this.form.departmentId = '';
    this.form.teamId = '';
    this.dropMembersOutOfScope();
  }

  onBranchChange(): void {
    if (!this.departments().some((department) => department.id === this.form.departmentId)) {
      this.form.departmentId = '';
      this.form.teamId = '';
    }
    this.dropMembersOutOfScope();
  }

  onDepartmentChange(): void {
    this.form.teamId = '';
    this.dropMembersOutOfScope();
  }

  onTeamChange(): void {
    this.dropMembersOutOfScope();
  }

  /** Retire du formulaire les membres qui ne sont plus dans le périmètre choisi. */
  private dropMembersOutOfScope(): void {
    const allowed = new Set(this.scopedEmployees().map((employee) => employee.id));
    const keep = (id: string) => !id || allowed.has(id);
    let removed = 0;
    if (!keep(this.form.scrumMasterId)) {
      this.form.scrumMasterId = '';
      removed++;
    }
    if (!keep(this.form.productOwnerId)) {
      this.form.productOwnerId = '';
      removed++;
    }
    const team = this.form.team.filter((item) => keep(item.employeeId));
    removed += this.form.team.length - team.length;
    this.form.team = team;
    this.scopeNotice.set(
      removed
        ? `${removed} membre${removed > 1 ? 's' : ''} retiré${removed > 1 ? 's' : ''} : hors de l’entreprise, du département ou de l’équipe choisis.`
        : '',
    );
  }

  addTeamMember(): void {
    this.form.team = [...this.form.team, { employeeId: '', choice: '' }];
  }

  /** Qualification principale de l'employé (fiche employé), proposée comme rôle par défaut. */
  ownSpecialty(employeeId: string): string {
    const id = this.options()?.employees.find((employee) => employee.id === employeeId)?.qualificationId;
    return id ? SPECIALTY_PREFIX + id : '';
  }

  /** Nouvel employé sur la ligne : son rôle part de sa qualification, modifiable selon le besoin du projet. */
  onMemberEmployeeChange(member: ProjectForm['team'][number]): void {
    // Nouveau membre : on repart de sa spécialité principale (ou d'aucun rôle s'il n'en a pas).
    member.choice = this.ownSpecialty(member.employeeId) || (member.employeeId ? '' : member.choice);
    const options = this.memberRoleGroups(member).flatMap((group) => group.options);
    if (!member.choice && options.length === 1) member.choice = options[0].value;
  }

  removeTeamMember(index: number): void {
    this.form.team = this.form.team.filter((_, position) => position !== index);
  }

  readonly taskAssignerOptions = TASK_ASSIGNER_OPTIONS;
  /** L'utilisateur a modifié « Qui assigne les tâches » : la règle de l'entreprise ne l'écrase plus. */
  private assignersEdited = false;

  toggleAssigner(role: TaskAssignerRole, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = this.form.taskAssignerRoles;
    this.form.taskAssignerRoles = checked ? [...new Set([...current, role])] : current.filter((item) => item !== role);
    this.assignersEdited = true;
  }

  /** Revenir à la règle de l'entreprise. */
  resetAssigners(): void {
    const rules = this.rules().taskAssignerRoles;
    this.form.taskAssignerRoles = [...(rules?.length ? rules : DEFAULT_TASK_ASSIGNERS)];
    this.assignersEdited = false;
  }

  assignersFollowRule(): boolean {
    const rule = [...(this.rules().taskAssignerRoles?.length ? this.rules().taskAssignerRoles : DEFAULT_TASK_ASSIGNERS)].sort();
    return rule.join() === [...this.form.taskAssignerRoles].sort().join();
  }

  openCreate(): void {
    this.assignersEdited = false;
    this.form = emptyForm();
    this.rules.set({
      maxScrumMasters: 1,
      maxProductOwners: 1,
      allowMultipleRoles: false,
      taskAssignerRoles: [...DEFAULT_TASK_ASSIGNERS],
      source: 'default',
    });
    this.editingId.set(null);
    this.openFormDialog();
  }

  openEdit(project: Project): void {
    const find = (role: ProjectRole) => project.members.find((item) => item.role === role)?.employee.id ?? '';
    const scrumMasterId = find('SCRUM_MASTER');
    const productOwnerId = find('PRODUCT_OWNER');
    this.loadRules(project.company?.id ?? '');
    this.form = {
      name: project.name,
      description: project.description ?? '',
      status: project.status,
      startDate: project.startDate.slice(0, 10),
      endDate: project.endDate.slice(0, 10),
      sprintDurationWeeks: project.sprintDurationWeeks,
      taskAssignerRoles: [...(project.taskAssignerRoles?.length ? project.taskAssignerRoles : DEFAULT_TASK_ASSIGNERS)],
      companyId: project.company?.id ?? '',
      branchId: project.branch?.id ?? '',
      departmentId: project.department?.id ?? '',
      teamId: project.team?.id ?? '',
      scrumMasterId,
      productOwnerId,
      // Les SM / PO supplémentaires (si la règle le permet) vont dans les lignes « Membre ».
      team: project.members
        .filter(
          (item) =>
            !(item.role === 'SCRUM_MASTER' && item.employee.id === scrumMasterId) &&
            !(item.role === 'PRODUCT_OWNER' && item.employee.id === productOwnerId),
        )
        .map((item) => ({
          employeeId: item.employee.id,
          choice: item.qualification ? SPECIALTY_PREFIX + item.qualification.id : item.role,
        })),
    };
    this.editingId.set(project.id);
    this.openFormDialog();
  }

  closeFormDialog(): void {
    this.formDialog()?.nativeElement.close();
  }

  save(): void {
    const payload = this.payload();
    if (!payload) {
      return;
    }
    const id = this.editingId();
    this.saving.set(true);
    this.dialogError.set('');
    const request = id ? this.api.update(id, payload) : this.api.create(payload);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.closeFormDialog();
        this.success.set(id ? 'Projet modifié.' : 'Projet créé.');
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(this.messageOf(error, "Le projet n'a pas pu être enregistré."));
      },
    });
  }

  // ── Archive / restore ──

  openArchive(project: Project): void {
    this.archiving.set(project);
    this.archiveReason = '';
    this.dialogError.set('');
    this.archiveDialog()?.nativeElement.showModal();
  }

  closeArchiveDialog(): void {
    this.archiveDialog()?.nativeElement.close();
  }

  confirmArchive(): void {
    const project = this.archiving();
    if (!project || this.archiveReason.trim().length < 3) {
      this.dialogError.set('Indiquez un motif (3 caractères minimum).');
      return;
    }
    this.saving.set(true);
    this.api.archive(project.id, this.archiveReason.trim()).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeArchiveDialog();
        this.success.set(`« ${project.name} » a été archivé.`);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(this.messageOf(error, "Le projet n'a pas pu être archivé."));
      },
    });
  }

  restore(project: Project): void {
    this.api.restore(project.id).subscribe({
      next: () => {
        this.success.set(`« ${project.name} » a été restauré.`);
        this.load();
      },
      error: (error: unknown) =>
        this.error.set(this.messageOf(error, "Le projet n'a pas pu être restauré.")),
    });
  }

  private openFormDialog(): void {
    this.dialogError.set('');
    this.nameTaken.set('');
    this.scopeNotice.set('');
    this.success.set('');
    const show = () => this.formDialog()?.nativeElement.showModal();
    if (this.options()) {
      show();
      return;
    }
    this.api.options().subscribe({
      next: (options) => {
        this.options.set(options);
        show();
      },
      error: (error: unknown) =>
        this.error.set(this.messageOf(error, 'Impossible de charger les employés et l’organisation.')),
    });
  }

  /** Checks the form and builds the API payload; shows the first problem found. */
  private payload(): ProjectPayload | null {
    const form = this.form;
    if (form.name.trim().length < 2) {
      this.dialogError.set('Le nom du projet doit contenir au moins 2 caractères.');
      return null;
    }
    if (this.nameTaken()) {
      this.dialogError.set(this.nameTaken());
      return null;
    }
    if (!form.companyId) {
      this.dialogError.set('Choisissez l’entreprise du projet.');
      return null;
    }
    if (!form.startDate || !form.endDate || form.endDate < form.startDate) {
      this.dialogError.set('La date de fin doit être postérieure ou égale à la date de début.');
      return null;
    }
    if (form.team.some((item) => !item.employeeId)) {
      this.dialogError.set('Choisissez un employé pour chaque membre ou retirez la ligne vide.');
      return null;
    }
    if (!form.taskAssignerRoles.length) {
      this.dialogError.set('Choisissez au moins un rôle dans « Qui assigne les tâches ».');
      return null;
    }
    if (form.team.some((item) => !item.choice)) {
      this.dialogError.set('Choisissez le rôle de chaque membre.');
      return null;
    }
    const members: ProjectPayload['members'] = [
      ...(form.scrumMasterId ? [{ employeeId: form.scrumMasterId, role: 'SCRUM_MASTER' as const }] : []),
      ...(form.productOwnerId ? [{ employeeId: form.productOwnerId, role: 'PRODUCT_OWNER' as const }] : []),
      ...form.team.map(({ employeeId, choice }) =>
        choice.startsWith(SPECIALTY_PREFIX)
          ? { employeeId, role: 'DEVELOPER' as const, qualificationId: choice.slice(SPECIALTY_PREFIX.length) }
          : { employeeId, role: choice as ProjectRole },
      ),
    ];
    return {
      name: form.name.trim(),
      description: form.description.trim() || null,
      status: form.status,
      startDate: form.startDate,
      endDate: form.endDate,
      sprintDurationWeeks: Number(form.sprintDurationWeeks),
      taskAssignerRoles: form.taskAssignerRoles,
      companyId: form.companyId,
      branchId: form.branchId || null,
      departmentId: form.departmentId || null,
      teamId: form.teamId || null,
      members,
    };
  }

  private messageOf(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 400) {
        return apiErrorMessage(error, fallback);
      }
      if (error.status === 409) {
        return 'Un projet porte déjà ce nom.';
      }
      if (error.status === 403) {
        return "Vous n'avez pas le droit d'effectuer cette action.";
      }
    }
    return fallback;
  }
}
