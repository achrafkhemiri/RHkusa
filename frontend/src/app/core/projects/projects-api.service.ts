import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type ProjectStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED';
export type ProjectRole = 'SCRUM_MASTER' | 'PRODUCT_OWNER' | 'DEVELOPER' | 'TESTER' | 'FRAME';

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  SCHEDULED: 'Planifié',
  ACTIVE: 'Actif',
  CLOSED: 'Clôturé',
};

export const PROJECT_ROLE_LABELS: Record<ProjectRole, string> = {
  SCRUM_MASTER: 'Scrum Master',
  PRODUCT_OWNER: 'Product Owner',
  DEVELOPER: 'Développeur',
  TESTER: 'Testeur',
  FRAME: 'Cadre',
};

export interface ProjectEmployee {
  id: string;
  firstName: string;
  lastName: string;
  employeeNumber: string;
}

/** Employé proposable, avec son affectation dans l'organisation. */
export interface ProjectCandidate extends ProjectEmployee {
  /** Qualification de l'employé : proposée par défaut comme son rôle dans le projet. */
  qualificationId?: string | null;
  /** Toutes ses spécialités du poste. */
  qualificationLinks?: { qualificationId: string }[];
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
}

export interface ProjectMember {
  id: string;
  role: ProjectRole;
  /** Cadre du type de projet tenu par ce membre (ex. PROJECT_MANAGER) et son libellé. */
  frameKey?: string | null;
  frameLabel?: string | null;
  /** Spécialité tenue dans le projet (prioritaire sur le rôle pour l'affichage). */
  qualification?: { id: string; label: string } | null;
  employee: ProjectEmployee & { userId?: string | null };
}

export interface Project {
  id: string;
  name: string;
  description?: string | null;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
  sprintDurationWeeks: number;
  isArchived: boolean;
  archivedReason?: string | null;
  archivedAt?: string | null;
  company?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
  department?: { id: string; name: string } | null;
  team?: { id: string; name: string } | null;
  members: ProjectMember[];
  /** Rôles qui créent et assignent les tâches de ce projet. */
  taskAssignerRoles?: TaskAssignerRole[];
  /** Type de projet (Configuration › Projets) et son nom à l'enregistrement. */
  projectTypeKey?: string | null;
  projectTypeName?: string | null;
  objective?: string | null;
  isDelayed: boolean;
  /** Share of the planned period elapsed, 0–100. */
  progress: number;
  canEdit: boolean;
}

export interface ProjectSummary {
  total: number;
  active: number;
  scheduled: number;
  closed: number;
  delayed: number;
}

export interface ProjectOptions {
  companies: { id: string; name: string }[];
  employees: ProjectCandidate[];
  branches: { id: string; name: string; companyId: string }[];
  departments: { id: string; name: string; companyId: string; branchId?: string | null }[];
  teams: { id: string; name: string; departmentId: string }[];
  /** Spécialités (qualifications), avec le poste auquel elles appartiennent. */
  qualifications?: ProjectSpecialty[];
}

export interface ProjectSpecialty {
  id: string;
  label: string;
  role?: { id: string; name: string } | null;
}

/** Libellé du rôle d'un membre : son cadre, sinon sa spécialité dans le projet, sinon son rôle. */
export function memberRoleLabel(member: {
  role: ProjectRole;
  frameLabel?: string | null;
  qualification?: { label: string } | null;
}): string {
  return member.frameLabel ?? member.qualification?.label ?? PROJECT_ROLE_LABELS[member.role];
}

/** Clé de cadre d'un membre : son cadre, sinon son ancien rôle (SCRUM_MASTER, DEVELOPER…). */
export function memberKey(member: { role: ProjectRole; frameKey?: string | null }): string {
  return member.frameKey ?? member.role;
}

export type ProjectTaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type ProjectTaskPriority = 'LOW' | 'MEDIUM' | 'HIGH';

export const TASK_STATUS_LABELS: Record<ProjectTaskStatus, string> = {
  TODO: 'À faire',
  IN_PROGRESS: 'En cours',
  DONE: 'Terminée',
};

export const TASK_PRIORITY_LABELS: Record<ProjectTaskPriority, string> = {
  LOW: 'Basse',
  MEDIUM: 'Moyenne',
  HIGH: 'Haute',
};

export interface ProjectTask {
  id: string;
  projectId: string;
  title: string;
  description?: string | null;
  status: ProjectTaskStatus;
  priority: ProjectTaskPriority;
  dueDate?: string | null;
  completedAt?: string | null;
  assigneeEmployeeId?: string | null;
  assignee?: ProjectEmployee | null;
  project: { id: string; name: string; status: ProjectStatus; company?: { id: string; name: string } | null };
  canEdit?: boolean;
  canChangeStatus: boolean;
}

export interface ProjectTaskBoard {
  project: { id: string; name: string };
  canEdit: boolean;
  members: { employeeId: string; name: string; role: string; roles?: string[]; roleLabels?: string[] }[];
  tasks: ProjectTask[];
}

export interface ProjectTaskPayload {
  title: string;
  description?: string | null;
  priority: ProjectTaskPriority;
  dueDate?: string | null;
  assigneeEmployeeId?: string | null;
  status?: ProjectTaskStatus;
}

/** Projet vu depuis le compte de l'employé. */
export interface MyProject {
  id: string;
  name: string;
  description?: string | null;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
  company?: { id: string; name: string } | null;
  role: string;
  roles?: string[];
  roleLabels?: string[];
  canEditTasks: boolean;
  taskCount: number;
  doneCount: number;
  myOpenTasks: number;
}

export interface MyProjectWork {
  hasEmployee: boolean;
  projects: MyProject[];
  tasks: ProjectTask[];
}

/** Champ « Objectif » d'un type de projet. */
export type ObjectiveMode = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED';
export type ObjectiveKind = 'TEXT' | 'KPI' | 'DELIVERABLE';

export const OBJECTIVE_MODE_LABELS: Record<ObjectiveMode, string> = {
  HIDDEN: 'Masqué',
  OPTIONAL: 'Facultatif',
  REQUIRED: 'Obligatoire',
};

export const OBJECTIVE_KIND_LABELS: Record<ObjectiveKind, string> = {
  TEXT: 'Texte libre',
  KPI: 'KPI / résultat clé',
  DELIVERABLE: 'Livrable',
};

/** Dénomination d'un cadre de projet et ses bornes (min >= 1 : obligatoire ; max null : illimité). */
export interface ProjectFrame {
  key: string;
  label: string;
  min: number;
  max: number | null;
  canEditProject: boolean;
}

/** Type de projet : cadres attendus, objectif, qui assigne les tâches par défaut. */
export interface ProjectType {
  key: string;
  name: string;
  description: string | null;
  isActive: boolean;
  frames: ProjectFrame[];
  objectiveMode: ObjectiveMode;
  objectiveLabel: string | null;
  objectiveKind: ObjectiveKind;
  objectiveTemplates: string[];
  taskAssignerRoles: TaskAssignerRole[];
}

/** Règles de composition des projets d'une entreprise (Configuration › Projets). */
export interface ProjectRules {
  allowMultipleRoles: boolean;
  projectTypes: ProjectType[];
}

/** Qui crée et assigne les tâches : des clés de cadres, ou MEMBER pour tous les membres. */
export type TaskAssignerRole = string;
export const ALL_MEMBERS = 'MEMBER';
/** Projets d'avant les types de projets. */
export const DEFAULT_TASK_ASSIGNERS: TaskAssignerRole[] = ['SCRUM_MASTER', 'PRODUCT_OWNER'];
const LEGACY_FRAME_LABELS: Record<string, string> = {
  SCRUM_MASTER: 'Scrum Master',
  PRODUCT_OWNER: 'Product Owner',
};

/** Bornes lisibles d'un cadre : « 1 », « 0..1 », « 1..N ». */
export function frameBounds(frame: Pick<ProjectFrame, 'min' | 'max'>): string {
  if (frame.max === frame.min) return String(frame.min);
  return `${frame.min}..${frame.max ?? 'N'}`;
}

/** Libellé lisible, ex. « Chef de projet et Sponsor » ou « tous les membres ». */
export function taskAssignersLabel(roles: TaskAssignerRole[] | undefined, frames: ProjectFrame[] = []): string {
  const list = roles?.length ? roles : DEFAULT_TASK_ASSIGNERS;
  if (list.includes(ALL_MEMBERS)) return 'tous les membres';
  return list
    .map((role) => frames.find((frame) => frame.key === role)?.label ?? LEGACY_FRAME_LABELS[role] ?? role)
    .join(' et ');
}

export interface AppliedProjectRules extends ProjectRules {
  source: 'company' | 'general' | 'default';
}

export interface ProjectRulesOverview {
  general: ProjectRules;
  companies: { id: string; name: string; rules: ProjectRules | null }[];
}

export interface ProjectFilters {
  name?: string;
  status?: ProjectStatus | '';
  from?: string;
  to?: string;
  archived?: boolean;
}

export interface ProjectPayload {
  name: string;
  description?: string | null;
  status: ProjectStatus;
  startDate: string;
  endDate: string;
  sprintDurationWeeks: number;
  companyId: string;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  members: { employeeId: string; role: ProjectRole; frameKey?: string | null; qualificationId?: string | null }[];
  taskAssignerRoles?: TaskAssignerRole[];
  projectTypeKey: string;
  objective?: string | null;
}

@Injectable({ providedIn: 'root' })
export class ProjectsApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/projects`;

  list(filters: ProjectFilters = {}): Observable<Project[]> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== '' && value !== false) {
        params = params.set(key, String(value));
      }
    }
    return this.http.get<Project[]>(this.baseUrl, { params });
  }

  summary(): Observable<ProjectSummary> {
    return this.http.get<ProjectSummary>(`${this.baseUrl}/summary`);
  }

  options(): Observable<ProjectOptions> {
    return this.http.get<ProjectOptions>(`${this.baseUrl}/options`);
  }

  /** Le nom d'un projet est unique : vérifié pendant la saisie. */
  nameAvailability(name: string, excludeId?: string | null): Observable<{ name: string; available: boolean }> {
    let params = new HttpParams().set('name', name);
    if (excludeId) params = params.set('excludeId', excludeId);
    return this.http.get<{ name: string; available: boolean }>(`${this.baseUrl}/name-availability`, { params });
  }

  create(payload: ProjectPayload): Observable<Project> {
    return this.http.post<Project>(this.baseUrl, payload);
  }

  update(id: string, payload: ProjectPayload): Observable<Project> {
    return this.http.patch<Project>(`${this.baseUrl}/${id}`, payload);
  }

  archive(id: string, reason: string): Observable<Project> {
    return this.http.post<Project>(`${this.baseUrl}/${id}/archive`, { reason });
  }

  restore(id: string): Observable<Project> {
    return this.http.post<Project>(`${this.baseUrl}/${id}/restore`, {});
  }

  rules(companyId: string): Observable<AppliedProjectRules> {
    return this.http.get<AppliedProjectRules>(`${this.baseUrl}/rules`, { params: { companyId } });
  }

  rulesOverview(): Observable<ProjectRulesOverview> {
    return this.http.get<ProjectRulesOverview>(`${API_URL}/configuration/project-rules`);
  }

  saveRules(rules: ProjectRules & { companyId?: string }): Observable<ProjectRules> {
    return this.http.put<ProjectRules>(`${API_URL}/configuration/project-rules`, rules);
  }

  resetCompanyRules(companyId: string): Observable<AppliedProjectRules> {
    return this.http.delete<AppliedProjectRules>(`${API_URL}/configuration/project-rules/${companyId}`);
  }

  myWork(): Observable<MyProjectWork> {
    return this.http.get<MyProjectWork>(`${this.baseUrl}/my-work`);
  }

  tasks(projectId: string): Observable<ProjectTaskBoard> {
    return this.http.get<ProjectTaskBoard>(`${this.baseUrl}/${projectId}/tasks`);
  }

  createTask(projectId: string, payload: ProjectTaskPayload): Observable<ProjectTask> {
    return this.http.post<ProjectTask>(`${this.baseUrl}/${projectId}/tasks`, payload);
  }

  updateTask(taskId: string, payload: Partial<ProjectTaskPayload>): Observable<ProjectTask> {
    return this.http.patch<ProjectTask>(`${this.baseUrl}/tasks/${taskId}`, payload);
  }

  updateTaskStatus(taskId: string, status: ProjectTaskStatus): Observable<ProjectTask> {
    return this.http.patch<ProjectTask>(`${this.baseUrl}/tasks/${taskId}/status`, { status });
  }

  deleteTask(taskId: string): Observable<{ id: string }> {
    return this.http.delete<{ id: string }>(`${this.baseUrl}/tasks/${taskId}`);
  }
}
