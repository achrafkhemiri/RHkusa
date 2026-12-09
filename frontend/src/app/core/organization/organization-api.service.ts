import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export interface Company {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  phone?: string | null;
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  companyId: string;
  company: { id: string; name: string };
}

export interface Department {
  id: string;
  code: string;
  name: string;
  companyId: string;
  branchId?: string | null;
  company: { id: string; name: string };
  branch?: { id: string; name: string } | null;
}

export interface Team {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  department: { id: string; name: string };
}

export interface Position {
  id: string;
  code: string;
  title: string;
  departmentId: string;
  teamId?: string | null;
  parentPositionId?: string | null;
  department: { id: string; name: string };
  team?: { id: string; name: string } | null;
  parentPosition?: { id: string; title: string } | null;
  employees: { id: string; firstName: string; lastName: string }[];
}

export interface Employee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  status: 'ACTIVE' | 'INACTIVE';
  hiredAt?: string | null;
  userId?: string | null;
  positionId?: string | null;
  position?: { id: string; code: string; title: string } | null;
}

export interface OrganizationChart {
  companies: Company[];
  branches: Branch[];
  departments: Department[];
  teams: Team[];
  positions: Position[];
  employees: Employee[];
}

@Injectable({ providedIn: 'root' })
export class OrganizationApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/organization`;

  getOrgChart(): Observable<OrganizationChart> {
    return this.http.get<OrganizationChart>(`${this.baseUrl}/org-chart`);
  }

  createCompany(payload: {
    code: string;
    name: string;
    address?: string;
    phone?: string;
  }): Observable<Company> {
    return this.http.post<Company>(`${this.baseUrl}/companies`, payload);
  }

  createBranch(payload: {
    companyId: string;
    code: string;
    name: string;
    address?: string;
  }): Observable<Branch> {
    return this.http.post<Branch>(`${this.baseUrl}/branches`, payload);
  }

  createDepartment(payload: {
    companyId: string;
    branchId?: string;
    code: string;
    name: string;
  }): Observable<Department> {
    return this.http.post<Department>(`${this.baseUrl}/departments`, payload);
  }

  createTeam(payload: {
    departmentId: string;
    code: string;
    name: string;
  }): Observable<Team> {
    return this.http.post<Team>(`${this.baseUrl}/teams`, payload);
  }

  createPosition(payload: {
    departmentId: string;
    teamId?: string;
    parentPositionId?: string;
    code: string;
    title: string;
  }): Observable<Position> {
    return this.http.post<Position>(`${this.baseUrl}/positions`, payload);
  }

  createEmployee(payload: {
    employeeNumber: string;
    firstName: string;
    lastName: string;
    hiredAt?: string;
    positionId?: string;
  }): Observable<Employee> {
    return this.http.post<Employee>(`${this.baseUrl}/employees`, payload);
  }

  assignEmployeePosition(
    employeeId: string,
    positionId: string | null,
  ): Observable<Employee> {
    return this.http.patch<Employee>(
      `${this.baseUrl}/employees/${employeeId}/position`,
      { positionId },
    );
  }

  updateCompany(id: string, payload: { code: string; name: string; address?: string; phone?: string }) {
    return this.http.patch<Company>(`${this.baseUrl}/companies/${id}`, payload);
  }

  updateBranch(id: string, payload: { code: string; name: string; address?: string }) {
    return this.http.patch<Branch>(`${this.baseUrl}/branches/${id}`, payload);
  }

  updateDepartment(id: string, payload: { code: string; name: string }) {
    return this.http.patch<Department>(`${this.baseUrl}/departments/${id}`, payload);
  }

  updateTeam(id: string, payload: { code: string; name: string }) {
    return this.http.patch<Team>(`${this.baseUrl}/teams/${id}`, payload);
  }

  updatePosition(id: string, payload: { code: string; title: string }) {
    return this.http.patch<Position>(`${this.baseUrl}/positions/${id}`, payload);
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
