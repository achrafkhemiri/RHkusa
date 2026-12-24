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
  /** Place dans le catalogue (fournie par GET /roles/permissions). */
  module?: string;
  moduleLabel?: string;
  resource?: string;
  resourceLabel?: string;
  resourceHint?: string | null;
  /** read : lecture seule ; manage : gestion (inclut la lecture) ; self : libre-service de tout employé. */
  level?: 'read' | 'manage' | 'self';
}

export interface ManagedRole extends RoleSummary {
  permissions: PermissionSummary[];
  /** Nombre de comptes ayant ce rôle. */
  userCount?: number;
  /** Rôle du système (super administrateur, RH, employé) : non supprimable. */
  isSystem?: boolean;
  /**
   * Rôle de responsabilité (directeur de branche, chef de département, chef d'équipe) :
   * attribué automatiquement par l'organigramme, ses droits s'ajoutent à ceux du poste.
   * userCount compte alors les employés qui détiennent cette responsabilité.
   */
  isLeadership?: boolean;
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

  renameRole(id: string, name: string): Observable<ManagedRole> {
    return this.http.patch<ManagedRole>(`${API_URL}/roles/${id}`, { name });
  }

  deleteRole(id: string): Observable<{ id: string }> {
    return this.http.delete<{ id: string }>(`${API_URL}/roles/${id}`);
  }

  updateRolePermissions(id: string, permissionIds: string[]): Observable<ManagedRole> {
    return this.http.put<ManagedRole>(`${API_URL}/roles/${id}/permissions`, {
      permissionIds,
    });
  }
}
