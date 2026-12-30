import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import type { LeadershipPermissionMode } from '../employees/employees-api.service';

/** Hiérarchie : Entreprise -> (Branche facultative) -> Département -> Équipe -> employés. */
export interface Company {
  id: string;
  name: string;
  /** Directeur de l'entreprise (rôle « Directeur d'entreprise »). */
  directorEmployeeId?: string | null;
  /** Matricule fiscal normalisé (ex. 1234567A/A/M/000). */
  taxId?: string | null;
  address?: string | null;
  phone?: string | null;
  /** Le logo se lit avec getCompanyLogo (requête authentifiée). */
  hasLogo?: boolean;
  logoUpdatedAt?: string | null;
}

export interface Branch {
  id: string;
  name: string;
  address?: string | null;
  companyId: string;
  company: { id: string; name: string };
  /** Directeur de la branche. */
  directorEmployeeId?: string | null;
}

export interface Department {
  id: string;
  name: string;
  companyId: string;
  branchId?: string | null;
  /** Manager : valide l'étape « Manager » des workflows. */
  managerEmployeeId?: string | null;
  company: { id: string; name: string };
  branch?: { id: string; name: string } | null;
}

export interface Team {
  id: string;
  name: string;
  departmentId: string;
  /** Chef d'équipe : valide l'étape « Chef d'équipe » des workflows. */
  leadEmployeeId?: string | null;
  department: { id: string; name: string };
}

export interface Employee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  status: 'ACTIVE' | 'INACTIVE';
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  /** Poste = rôle du compte de l'employé. */
  user?: { roles: { role: { id: string; code: string; name: string } }[] } | null;
  /** Responsable : permissions fusionnées (défaut) ou remplacées par celles du poste. */
  leadershipPermissionMode?: LeadershipPermissionMode | null;
}

/** Projet actif rattaché à une entreprise (cartes « Entreprises »). */
export interface CompanyProject {
  id: string;
  name: string;
  status: 'SCHEDULED' | 'ACTIVE' | 'CLOSED';
  startDate: string;
  endDate: string;
  companyId: string;
  memberCount: number;
  taskCount: number;
}

export interface OrganizationChart {
  companies: Company[];
  branches: Branch[];
  departments: Department[];
  teams: Team[];
  employees: Employee[];
  projects?: CompanyProject[];
}

export interface CompanyPayload {
  name: string;
  taxId: string;
  address?: string | null;
  phone?: string | null;
  /** Directeur d'entreprise (modification seulement) ; null pour retirer. */
  directorEmployeeId?: string | null;
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export interface BranchPayload {
  companyId: string;
  name: string;
  address?: string | null;
  /** Directeur (facultatif) : employé actif de l'entreprise, rattaché automatiquement à la branche. */
  directorEmployeeId?: string | null;
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export interface DepartmentPayload {
  companyId: string;
  branchId?: string | null;
  name: string;
  /** Chef (facultatif) : employé actif de l'entreprise, rattaché automatiquement au département. */
  managerEmployeeId?: string | null;
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export interface TeamPayload {
  departmentId: string;
  name: string;
  /** Chef d'équipe facultatif : rattaché automatiquement à la nouvelle équipe. */
  leadEmployeeId?: string | null;
  leadershipPermissionMode?: LeadershipPermissionMode;
}

@Injectable({ providedIn: 'root' })
export class OrganizationApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/organization`;

  getOrgChart(): Observable<OrganizationChart> {
    return this.http.get<OrganizationChart>(`${this.baseUrl}/org-chart`);
  }

  createCompany(payload: CompanyPayload): Observable<Company> {
    return this.http.post<Company>(`${this.baseUrl}/companies`, payload);
  }

  createBranch(payload: BranchPayload): Observable<Branch> {
    return this.http.post<Branch>(`${this.baseUrl}/branches`, payload);
  }

  createDepartment(payload: DepartmentPayload): Observable<Department> {
    return this.http.post<Department>(`${this.baseUrl}/departments`, payload);
  }

  createTeam(payload: TeamPayload): Observable<Team> {
    return this.http.post<Team>(`${this.baseUrl}/teams`, payload);
  }

  updateCompany(id: string, payload: Partial<CompanyPayload>): Observable<Company> {
    return this.http.patch<Company>(`${this.baseUrl}/companies/${id}`, payload);
  }

  updateBranch(
    id: string,
    payload: {
      name?: string;
      address?: string | null;
      directorEmployeeId?: string | null;
      leadershipPermissionMode?: LeadershipPermissionMode;
    },
  ): Observable<Branch> {
    return this.http.patch<Branch>(`${this.baseUrl}/branches/${id}`, payload);
  }

  updateDepartment(
    id: string,
    payload: { name: string; managerEmployeeId?: string | null; leadershipPermissionMode?: LeadershipPermissionMode },
  ): Observable<Department> {
    return this.http.patch<Department>(`${this.baseUrl}/departments/${id}`, payload);
  }

  updateTeam(
    id: string,
    payload: { name: string; leadEmployeeId?: string | null; leadershipPermissionMode?: LeadershipPermissionMode },
  ): Observable<Team> {
    return this.http.patch<Team>(`${this.baseUrl}/teams/${id}`, payload);
  }

  uploadCompanyLogo(id: string, file: File): Observable<Company> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<Company>(`${this.baseUrl}/companies/${id}/logo`, body);
  }

  deleteCompanyLogo(id: string): Observable<Company> {
    return this.http.delete<Company>(`${this.baseUrl}/companies/${id}/logo`);
  }

  getCompanyLogo(id: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/companies/${id}/logo`, { responseType: 'blob', params: { v: Date.now() } });
  }

  deleteCompany(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/companies/${id}`);
  }

  deleteBranch(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/branches/${id}`);
  }

  deleteDepartment(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/departments/${id}`);
  }

  /** Rattache un employé existant de l'entreprise au département (sans équipe). */
  assignToDepartment(departmentId: string, employeeId: string): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/departments/${departmentId}/employees`, { employeeId });
  }

  /** Rattache un employé existant de l'entreprise à l'équipe (et à son département). */
  assignToTeam(teamId: string, employeeId: string): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/teams/${teamId}/employees`, { employeeId });
  }

  deleteTeam(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/teams/${id}`);
  }
}
