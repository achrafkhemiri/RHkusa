import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export interface RoleSummary {
  id: string;
  code: string;
  name: string;
}

export interface ManagedUser {
  id: string;
  email: string;
  username: string;
  status: 'ACTIVE' | 'INACTIVE';
  roles: RoleSummary[];
  createdAt: string;
  updatedAt: string;
}

export interface PermissionSummary {
  id: string;
  code: string;
  description: string | null;
}

export interface ManagedRole extends RoleSummary {
  permissions: PermissionSummary[];
}

/**
 * Poste de l'organisation (Directeur technique, Développeur...) avec ses missions
 * et les droits qu'il ajoute au rôle de ses occupants.
 */
export interface PositionAccess {
  id: string;
  title: string;
  company: { id: string; name: string };
  branch: { id: string; name: string } | null;
  department: { id: string; name: string };
  team: { id: string; name: string } | null;
  responsibilities: string[];
  permissions: PermissionSummary[];
  employees: {
    id: string;
    firstName: string;
    lastName: string;
    roles: { code: string; name: string }[];
  }[];
}

@Injectable({ providedIn: 'root' })
export class UsersApiService {
  private readonly http = inject(HttpClient);

  listUsers(): Observable<ManagedUser[]> {
    return this.http.get<ManagedUser[]>(`${API_URL}/users`);
  }

  listRoles(): Observable<ManagedRole[]> {
    return this.http.get<ManagedRole[]>(`${API_URL}/roles`);
  }

  listPermissions(): Observable<PermissionSummary[]> {
    return this.http.get<PermissionSummary[]>(`${API_URL}/roles/permissions`);
  }

  createUser(input: {
    email: string;
    password: string;
    roleIds: string[];
  }): Observable<ManagedUser> {
    return this.http.post<ManagedUser>(`${API_URL}/users`, input);
  }

  updateUser(
    id: string,
    input: { email: string; password?: string; roleIds: string[] },
  ): Observable<ManagedUser> {
    return this.http.patch<ManagedUser>(`${API_URL}/users/${id}`, input);
  }

  deactivateUser(id: string): Observable<ManagedUser> {
    return this.http.patch<ManagedUser>(`${API_URL}/users/${id}/deactivate`, {});
  }

  createRole(input: {
    code: string;
    name: string;
    permissionIds: string[];
  }): Observable<ManagedRole> {
    return this.http.post<ManagedRole>(`${API_URL}/roles`, input);
  }

  listPositionAccess(): Observable<PositionAccess[]> {
    return this.http.get<PositionAccess[]>(`${API_URL}/roles/positions`);
  }

  updatePositionAccess(
    id: string,
    input: { responsibilities: string[]; permissionIds: string[] },
  ): Observable<PositionAccess> {
    return this.http.put<PositionAccess>(`${API_URL}/roles/positions/${id}`, input);
  }

  updateRolePermissions(id: string, permissionIds: string[]): Observable<ManagedRole> {
    return this.http.put<ManagedRole>(`${API_URL}/roles/${id}/permissions`, {
      permissionIds,
    });
  }
}
