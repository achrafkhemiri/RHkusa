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
  employees: ProjectEmployee[];
  branches: { id: string; name: string }[];
  departments: { id: string; name: string; branchId?: string | null }[];
  teams: { id: string; name: string; departmentId: string }[];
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
}
