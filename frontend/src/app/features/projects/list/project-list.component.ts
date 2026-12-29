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
  ALL_MEMBERS,
  AppliedProjectRules,
  frameBounds,
  memberKey,
  OBJECTIVE_KIND_LABELS,
  Project,
  PROJECT_ROLE_LABELS,
  PROJECT_STATUS_LABELS,
  ProjectFilters,
  ProjectFrame,
  ProjectOptions,
  ProjectPayload,
  ProjectRole,
  ProjectsApiService,
  ProjectStatus,
  ProjectType,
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
  /** Type de projet (Configuration › Projets). */
  projectTypeKey: string;
  objective: string;
  /** Cadres du type : les employés choisis pour chaque dénomination (une case par personne). */
  frames: Record<string, string[]>;
  /** Autres membres. choice : « q:<id> » pour une spécialité (qualification), sinon un rôle. */
  team: { employeeId: string; choice: string }[];
  /** Qui crée et assigne les tâches (pré-rempli par le type de projet). */
  taskAssignerRoles: TaskAssignerRole[];
}

/** Options du champ « Rôle » d'une ligne Membre, groupées par poste. */
interface RoleGroup {
  label: string;
  options: { value: string; label: string }[];
}

const SPECIALTY_PREFIX = 'q:';
/** Anciens rôles enregistrés tels quels (les autres cadres : rôle FRAME + clé du cadre). */
const LEGACY_FRAME_ROLES: string[] = ['SCRUM_MASTER', 'PRODUCT_OWNER'];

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
    projectTypeKey: '',
    objective: '',
    frames: {},
    team: [],
    taskAssignerRoles: [],
  };
}

const EMPTY_RULES: AppliedProjectRules = { allowMultipleRoles: false, projectTypes: [], source: 'default' };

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
  /** Règle de l'entreprise choisie (Configuration › Projets) : types de projets, cumul. */
  readonly rules = signal<AppliedProjectRules>(EMPTY_RULES);
  readonly objectiveKindLabels = OBJECTIVE_KIND_LABELS;
  readonly frameBounds = frameBounds;
  readonly allMembers = ALL_MEMBERS;

  /** Types proposés : les types actifs, et celui du projet modifié même s'il a été désactivé. */
  availableTypes(): ProjectType[] {
    return this.rules().projectTypes.filter((type) => type.isActive || type.key === this.form.projectTypeKey);
  }

  /** Type de projet choisi. */
  selectedType(): ProjectType | null {
    return this.rules().projectTypes.find((type) => type.key === this.form.projectTypeKey) ?? null;
  }

  /**
   * Choix du rôle d'un membre : uniquement les spécialités choisies dans sa fiche employé.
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
    if (member.choice && !member.choice.startsWith(SPECIALTY_PREFIX) && !generic.includes(member.choice as ProjectRole)) {
      generic.push(member.choice as ProjectRole);
    }
    return [
      ...(specialties.length ? [{ label: 'Ses spécialités du poste', options: specialties }] : []),
      ...(generic.length
        ? [{ label: 'Rôles du projet', options: generic.map((role) => ({ value: role, label: this.roleLabels[role] })) }]
        : []),
    ];
  }

  rulesSummary(): string {
    const rules = this.rules();
    const origin = rules.source === 'company' ? 'Règle de l’entreprise' : 'Règle générale';
    return `${origin} : ${rules.allowMultipleRoles ? 'une personne peut cumuler plusieurs rôles' : 'un seul rôle par personne (cumul désactivé)'}.`;
  }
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

  /** Cadres du projet, ex. « Chef de projet : Ali Ben Salah ». */
  frameMembers(project: Project): { label: string; names: string }[] {
    const byLabel = new Map<string, string[]>();
    for (const member of project.members) {
      const isFrame = !!member.frameKey || LEGACY_FRAME_ROLES.includes(member.role);
      if (!isFrame) continue;
      const label = member.frameLabel ?? this.roleLabels[member.role];
      byLabel.set(label, [...(byLabel.get(label) ?? []), `${member.employee.firstName} ${member.employee.lastName}`]);
    }
    return [...byLabel.entries()].map(([label, names]) => ({ label, names: names.join(', ') }));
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

  /** Tous les employés choisis dans le formulaire (cadres et membres). */
  private selectedIds(): string[] {
    return [...Object.values(this.form.frames).flat(), ...this.form.team.map((item) => item.employeeId)].filter(Boolean);
  }

  /**
   * Employés proposés pour une case. Cumul désactivé : chacun n'occupe qu'une case.
   * Cumul autorisé : pas deux fois la même personne sur la même dénomination.
   */
  availableEmployees(current: string, frameKey?: string) {
    const used = this.rules().allowMultipleRoles
      ? frameKey
        ? (this.form.frames[frameKey] ?? [])
        : this.form.team.map((item) => item.employeeId)
      : this.selectedIds();
    const taken = new Set(used.filter((id) => id && id !== current));
    return this.scopedEmployees().filter((employee) => !taken.has(employee.id));
  }

  /** Cumul désactivé : employés présents sur plusieurs cases (ex. projet enregistré avant la règle). */
  cumulConflicts(): string[] {
    if (this.rules().allowMultipleRoles) return [];
    const counts = new Map<string, number>();
    for (const id of this.selectedIds()) counts.set(id, (counts.get(id) ?? 0) + 1);
    const employees = this.options()?.employees ?? [];
    return [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([id]) => {
        const employee = employees.find((item) => item.id === id);
        return employee ? `${employee.firstName} ${employee.lastName}` : 'Un employé';
      });
  }

  // ── Type de projet, objectif et cadres ──

  /** Cases d'un cadre : au moins une, et au moins le minimum. */
  private initialSlots(frame: ProjectFrame, current: string[] = []): string[] {
    const wanted = Math.max(1, frame.min, current.length);
    const limit = frame.max ?? Number.POSITIVE_INFINITY;
    const slots = current.slice(0, limit);
    while (slots.length < Math.min(wanted, limit)) slots.push('');
    return slots;
  }

  frameSlots(frame: ProjectFrame): string[] {
    return this.form.frames[frame.key] ?? [];
  }

  canAddSlot(frame: ProjectFrame): boolean {
    return frame.max === null || this.frameSlots(frame).length < frame.max;
  }

  addSlot(frame: ProjectFrame): void {
    if (!this.canAddSlot(frame)) return;
    this.form.frames = { ...this.form.frames, [frame.key]: [...this.frameSlots(frame), ''] };
  }

  removeSlot(frame: ProjectFrame, index: number): void {
    this.form.frames = {
      ...this.form.frames,
      [frame.key]: this.frameSlots(frame).filter((_, position) => position !== index),
    };
  }

  setSlot(frame: ProjectFrame, index: number, employeeId: string): void {
    const slots = [...this.frameSlots(frame)];
    slots[index] = employeeId;
    this.form.frames = { ...this.form.frames, [frame.key]: slots };
  }

  /** Nombre de personnes choisies pour un cadre, et ce qui manque. */
  frameStatus(frame: ProjectFrame): { count: number; missing: number } {
    const count = this.frameSlots(frame).filter(Boolean).length;
    return { count, missing: Math.max(0, frame.min - count) };
  }

  /**
   * Nouveau type : les cadres qu'il garde conservent leurs employés, les autres sont retirés ;
   * « Qui assigne les tâches » reprend le défaut du type tant qu'on n'y a pas touché.
   */
  selectType(key: string): void {
    const type = this.rules().projectTypes.find((item) => item.key === key);
    if (!type) return;
    const previous = this.form.frames;
    const frames: Record<string, string[]> = {};
    for (const frame of type.frames) frames[frame.key] = this.initialSlots(frame, (previous[frame.key] ?? []).filter(Boolean));
    const dropped = Object.entries(previous)
      .filter(([frameKey]) => !type.frames.some((frame) => frame.key === frameKey))
      .reduce((total, [, ids]) => total + ids.filter(Boolean).length, 0);
    this.form.projectTypeKey = key;
    this.form.frames = frames;
    if (!this.assignersEdited || !this.form.taskAssignerRoles.every((role) => this.assignerAllowed(role))) {
      this.form.taskAssignerRoles = [...type.taskAssignerRoles];
      this.assignersEdited = false;
    }
    if (type.objectiveMode === 'HIDDEN') this.form.objective = '';
    this.typeNotice.set(
      dropped
        ? `${dropped} personne${dropped > 1 ? 's' : ''} retirée${dropped > 1 ? 's' : ''} : ce cadre n’existe pas pour « ${type.name} ».`
        : '',
    );
  }

  /** Message quand un changement de type retire des cadres. */
  readonly typeNotice = signal('');

  useTemplate(template: string): void {
    this.form.objective = template;
  }

  objectiveLabel(type: ProjectType): string {
    return type.objectiveLabel || 'Objectif du projet';
  }

  /** Charge la règle de l'entreprise (ou la règle générale) : types de projets, cumul. */
  private loadRules(companyId: string, then?: (rules: AppliedProjectRules) => void): void {
    this.api.rules(companyId).subscribe({
      next: (rules) => {
        this.rules.set(rules);
        if (then) {
          then(rules);
          return;
        }
        // Type choisi absent de la règle de cette entreprise : on prend son premier type actif.
        const keep = rules.projectTypes.find((type) => type.key === this.form.projectTypeKey && type.isActive);
        const fallback = rules.projectTypes.find((type) => type.isActive);
        if (keep) this.selectType(keep.key);
        else if (fallback) this.selectType(fallback.key);
      },
      error: (error: unknown) =>
        this.dialogError.set(this.messageOf(error, 'Impossible de charger les types de projets de cette entreprise.')),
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
    const frames: Record<string, string[]> = {};
    for (const [frameKey, ids] of Object.entries(this.form.frames)) {
      frames[frameKey] = ids.map((id) => {
        if (keep(id)) return id;
        removed++;
        return '';
      });
    }
    this.form.frames = frames;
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

  /** L'utilisateur a modifié « Qui assigne les tâches » : le défaut du type ne l'écrase plus. */
  private assignersEdited = false;

  /** Choix de « Qui assigne les tâches » : les cadres du type, puis tous les membres. */
  assignerOptions(): { value: string; label: string; hint: string }[] {
    const type = this.selectedType();
    return [
      ...(type?.frames ?? []).map((frame) => ({
        value: frame.key,
        label: frame.label,
        hint: frame.canEditProject ? 'peut aussi modifier le projet' : `cadre ${frameBounds(frame)}`,
      })),
      { value: ALL_MEMBERS, label: 'Tous les membres', hint: 'chacun peut créer et assigner' },
    ];
  }

  private assignerAllowed(role: string): boolean {
    return this.assignerOptions().some((option) => option.value === role);
  }

  toggleAssigner(role: TaskAssignerRole, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = this.form.taskAssignerRoles;
    this.form.taskAssignerRoles = checked ? [...new Set([...current, role])] : current.filter((item) => item !== role);
    this.assignersEdited = true;
  }

  /** Revenir au défaut du type de projet. */
  resetAssigners(): void {
    this.form.taskAssignerRoles = [...(this.selectedType()?.taskAssignerRoles ?? [])];
    this.assignersEdited = false;
  }

  assignersFollowRule(): boolean {
    const rule = [...(this.selectedType()?.taskAssignerRoles ?? [])].sort();
    return rule.join() === [...this.form.taskAssignerRoles].sort().join();
  }

  openCreate(): void {
    this.assignersEdited = false;
    this.form = emptyForm();
    this.rules.set(EMPTY_RULES);
    this.typeNotice.set('');
    this.editingId.set(null);
    // Types de la règle générale, en attendant le choix de l'entreprise.
    this.loadRules('');
    this.openFormDialog();
  }

  openEdit(project: Project): void {
    this.assignersEdited = true;
    this.typeNotice.set('');
    this.editingId.set(project.id);
    this.loadRules(project.company?.id ?? '', (rules) => {
      // Projet d'avant les types : Agile / Scrum (ses cadres sont le Scrum Master et le Product Owner).
      const type =
        rules.projectTypes.find((item) => item.key === project.projectTypeKey) ??
        rules.projectTypes.find((item) => item.key === 'SCRUM') ??
        rules.projectTypes.find((item) => item.isActive);
      const frames: Record<string, string[]> = {};
      const team: ProjectForm['team'] = [];
      let dropped = 0;
      for (const member of project.members) {
        const key = memberKey(member);
        const isFrame = !!member.frameKey || LEGACY_FRAME_ROLES.includes(member.role);
        if (isFrame) {
          if (type?.frames.some((frame) => frame.key === key)) frames[key] = [...(frames[key] ?? []), member.employee.id];
          else dropped++;
          continue;
        }
        team.push({
          employeeId: member.employee.id,
          choice: member.qualification ? SPECIALTY_PREFIX + member.qualification.id : member.role,
        });
      }
      for (const frame of type?.frames ?? []) frames[frame.key] = this.initialSlots(frame, frames[frame.key] ?? []);
      this.form = {
        name: project.name,
        description: project.description ?? '',
        status: project.status,
        startDate: project.startDate.slice(0, 10),
        endDate: project.endDate.slice(0, 10),
        sprintDurationWeeks: project.sprintDurationWeeks,
        companyId: project.company?.id ?? '',
        branchId: project.branch?.id ?? '',
        departmentId: project.department?.id ?? '',
        teamId: project.team?.id ?? '',
        projectTypeKey: type?.key ?? '',
        objective: project.objective ?? '',
        frames,
        team,
        taskAssignerRoles: [...(project.taskAssignerRoles?.length ? project.taskAssignerRoles : (type?.taskAssignerRoles ?? []))],
      };
      this.typeNotice.set(
        dropped ? `${dropped} cadre${dropped > 1 ? 's' : ''} retiré${dropped > 1 ? 's' : ''} : absent${dropped > 1 ? 's' : ''} du type « ${type?.name ?? ''} ».` : '',
      );
      this.openFormDialog();
    });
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
    const type = this.selectedType();
    if (!type) {
      this.dialogError.set('Choisissez le type de projet.');
      return null;
    }
    for (const frame of type.frames) {
      const { count, missing } = this.frameStatus(frame);
      if (missing) {
        this.dialogError.set(
          frame.min === 1
            ? `« ${frame.label} » est obligatoire pour un projet « ${type.name} ».`
            : `« ${frame.label} » : choisissez au moins ${frame.min} personnes (${count} actuellement).`,
        );
        return null;
      }
    }
    if (type.objectiveMode === 'REQUIRED' && !form.objective.trim()) {
      this.dialogError.set(`${this.objectiveLabel(type)} : champ obligatoire pour ce type de projet.`);
      return null;
    }
    const conflicts = this.cumulConflicts();
    if (conflicts.length) {
      this.dialogError.set(
        `${conflicts.join(', ')} occupe${conflicts.length > 1 ? 'nt' : ''} plusieurs rôles : le cumul des rôles est désactivé pour cette entreprise.`,
      );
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
      ...type.frames.flatMap((frame) =>
        this.frameSlots(frame)
          .filter(Boolean)
          .map((employeeId) => ({
            employeeId,
            role: (LEGACY_FRAME_ROLES.includes(frame.key) ? frame.key : 'FRAME') as ProjectRole,
            frameKey: frame.key,
          })),
      ),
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
      projectTypeKey: type.key,
      objective: type.objectiveMode === 'HIDDEN' ? null : form.objective.trim() || null,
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
