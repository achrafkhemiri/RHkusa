import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type ProjectStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED';
export type ProjectRole = 'SCRUM_MASTER' | 'PRODUCT_OWNER' | 'DEVELOPER' | 'TESTER';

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
};

export interface ProjectEmployee {
  id: string;
  firstName: string;
  lastName: string;
  employeeNumber: string;
}

/** Employé proposable, avec son affectation dans l'organisation. */
export interface ProjectCandidate extends ProjectEmployee {
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
}

export interface ProjectMember {
  id: string;
  role: ProjectRole;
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
  members: { employeeId: string; name: string; role: ProjectRole; roles?: ProjectRole[] }[];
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
  role: ProjectRole;
  roles?: ProjectRole[];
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

/** Règles de composition des projets d'une entreprise (Configuration › Projets). */
export interface ProjectRules {
  maxScrumMasters: number;
  maxProductOwners: number;
  allowMultipleRoles: boolean;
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
  members: { employeeId: string; role: ProjectRole }[];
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
