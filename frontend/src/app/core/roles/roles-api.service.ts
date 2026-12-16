import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export interface RoleSummary {
  id: string;
  code: string;
  name: string;
}

export interface PermissionSummary {
  id: string;
  code: string;
  description: string | null;
}

export interface ManagedRole extends RoleSummary {
  permissions: PermissionSummary[];
}

@Injectable({ providedIn: 'root' })
export class RolesApiService {
  private readonly http = inject(HttpClient);

  listRoles(): Observable<ManagedRole[]> {
    return this.http.get<ManagedRole[]>(`${API_URL}/roles`);
  }

  listPermissions(): Observable<PermissionSummary[]> {
    return this.http.get<PermissionSummary[]>(`${API_URL}/roles/permissions`);
  }

  createRole(input: {
    code: string;
    name: string;
    permissionIds: string[];
  }): Observable<ManagedRole> {
    return this.http.post<ManagedRole>(`${API_URL}/roles`, input);
  }

  updateRolePermissions(id: string, permissionIds: string[]): Observable<ManagedRole> {
    return this.http.put<ManagedRole>(`${API_URL}/roles/${id}/permissions`, {
      permissionIds,
    });
  }
}
