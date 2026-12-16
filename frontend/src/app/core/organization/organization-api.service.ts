import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

/** Hiérarchie : Entreprise -> (Branche facultative) -> Département -> Équipe -> Poste. */
export interface Company {
  id: string;
  name: string;
  address?: string | null;
  phone?: string | null;
}

export interface Branch {
  id: string;
  name: string;
  address?: string | null;
  companyId: string;
  company: { id: string; name: string };
}

export interface Department {
  id: string;
  name: string;
  companyId: string;
  branchId?: string | null;
  company: { id: string; name: string };
  branch?: { id: string; name: string } | null;
}

export interface Team {
  id: string;
  name: string;
  departmentId: string;
  department: { id: string; name: string };
}

export interface Position {
  id: string;
  title: string;
  departmentId: string;
  teamId?: string | null;
  parentPositionId?: string | null;
  department: { id: string; name: string };
  team?: { id: string; name: string } | null;
  parentPosition?: { id: string; title: string } | null;
  employees: { id: string; firstName: string; lastName: string }[];
  /** Missions du poste (gérées dans Rôles et permissions). */
  responsibilities?: string[];
  _count?: { permissions: number };
}

export interface Employee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  status: 'ACTIVE' | 'INACTIVE';
  branchId?: string | null;
  positionId?: string | null;
  position?: {
    id: string;
    title: string;
    departmentId: string;
    teamId?: string | null;
    department: { id: string; name: string };
    team?: { id: string; name: string } | null;
  } | null;
  departments?: { isPrimary: boolean; department: { id: string; name: string } }[];
}

export interface OrganizationChart {
  companies: Company[];
  branches: Branch[];
  departments: Department[];
  teams: Team[];
  positions: Position[];
  employees: Employee[];
}

export interface CompanyPayload {
  name: string;
  address?: string | null;
  phone?: string | null;
}

export interface BranchPayload {
  companyId: string;
  name: string;
  address?: string | null;
}

export interface DepartmentPayload {
  companyId: string;
  branchId?: string | null;
  name: string;
}

export interface TeamPayload {
  departmentId: string;
  name: string;
}

export interface PositionPayload {
  departmentId: string;
  teamId?: string | null;
  parentPositionId?: string | null;
  title: string;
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

  createPosition(payload: PositionPayload): Observable<Position> {
    return this.http.post<Position>(`${this.baseUrl}/positions`, payload);
  }

  updateCompany(id: string, payload: Partial<CompanyPayload>): Observable<Company> {
    return this.http.patch<Company>(`${this.baseUrl}/companies/${id}`, payload);
  }

  updateBranch(id: string, payload: { name?: string; address?: string | null }): Observable<Branch> {
    return this.http.patch<Branch>(`${this.baseUrl}/branches/${id}`, payload);
  }

  updateDepartment(id: string, payload: { name: string }): Observable<Department> {
    return this.http.patch<Department>(`${this.baseUrl}/departments/${id}`, payload);
  }

  updateTeam(id: string, payload: { name: string }): Observable<Team> {
    return this.http.patch<Team>(`${this.baseUrl}/teams/${id}`, payload);
  }

  updatePosition(
    id: string,
    payload: { title?: string; teamId?: string | null; parentPositionId?: string | null },
  ): Observable<Position> {
    return this.http.patch<Position>(`${this.baseUrl}/positions/${id}`, payload);
  }

  /** Affecte un poste : le département (et la branche) du poste sont repris dans le dossier employé. */
  assignEmployeePosition(employeeId: string, positionId: string): Observable<Employee> {
    return this.http.patch<Employee>(`${this.baseUrl}/employees/${employeeId}/position`, {
      positionId,
    });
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

  deleteTeam(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/teams/${id}`);
  }

  deletePosition(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/positions/${id}`);
  }
}
