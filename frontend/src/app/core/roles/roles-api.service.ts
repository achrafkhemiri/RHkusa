import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import type { AccessGrantLevel, AccessUnitType, DataScope } from '../../features/roles/data-scope';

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
  /** Rôles et configuration : réservés au super administrateur, jamais accordés à une personne seule. */
  superAdminOnly?: boolean;
}

/**
 * Personne qui a un rôle, avec son périmètre propre éventuel (null : celui du rôle)
 * et ses permissions en plus de celles du rôle (codes du catalogue).
 */
export interface RoleMember {
  userId: string;
  email: string;
  active: boolean;
  name: string;
  employeeNumber: string | null;
  dataScope: DataScope | null;
  extraPermissions: string[];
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
  /** Périmètre des données : ce que ses permissions couvrent dans l'organigramme. */
  dataScope?: DataScope;
}

/** Accès supplémentaire d'un utilisateur à une unité précise de l'organigramme. */
export interface AccessGrant {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  unitType: AccessUnitType;
  unitId: string;
  unitName: string;
  unitPath: string;
  level: AccessGrantLevel;
  expiresAt: string | null;
  expired: boolean;
  note: string | null;
  createdAt: string;
}

export interface AccessUnitOption {
  type: AccessUnitType;
  id: string;
  name: string;
  path: string;
}

export interface AccessUserOption {
  id: string;
  name: string;
  email: string;
  roleNames: string[];
}

export interface AccessGrantPayload {
  level?: AccessGrantLevel;
  expiresAt?: string | null;
  note?: string | null;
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
    name: string;
    permissionIds: string[];
    dataScope?: DataScope;
  }): Observable<ManagedRole> {
    return this.http.post<ManagedRole>(`${API_URL}/roles`, input);
  }

  renameRole(id: string, name: string): Observable<ManagedRole> {
    return this.http.patch<ManagedRole>(`${API_URL}/roles/${id}`, { name });
  }

  deleteRole(id: string): Observable<{ id: string }> {
    return this.http.delete<{ id: string }>(`${API_URL}/roles/${id}`);
  }

  updateRoleScope(id: string, dataScope: DataScope): Observable<ManagedRole> {
    return this.http.put<ManagedRole>(`${API_URL}/roles/${id}/scope`, { dataScope });
  }

  listRoleMembers(id: string): Observable<RoleMember[]> {
    return this.http.get<RoleMember[]>(`${API_URL}/roles/${id}/members`);
  }

  /** Périmètre propre à une personne pour ce rôle ; null : elle reprend celui du rôle. */
  updateMemberScope(
    id: string,
    userId: string,
    dataScope: DataScope | null,
  ): Observable<{ userId: string; dataScope: DataScope | null }> {
    return this.http.put<{ userId: string; dataScope: DataScope | null }>(
      `${API_URL}/roles/${id}/members/${userId}/scope`,
      { dataScope },
    );
  }

  /** Permissions en plus d'une personne pour ce rôle (codes) ; [] : seulement celles du rôle. */
  updateMemberPermissions(
    id: string,
    userId: string,
    permissionCodes: string[],
  ): Observable<{ userId: string; extraPermissions: string[] }> {
    return this.http.put<{ userId: string; extraPermissions: string[] }>(
      `${API_URL}/roles/${id}/members/${userId}/permissions`,
      { permissionCodes },
    );
  }

  listAccessGrants(): Observable<AccessGrant[]> {
    return this.http.get<AccessGrant[]>(`${API_URL}/access-grants`);
  }

  accessGrantOptions(): Observable<{ users: AccessUserOption[]; units: AccessUnitOption[] }> {
    return this.http.get<{ users: AccessUserOption[]; units: AccessUnitOption[] }>(
      `${API_URL}/access-grants/options`,
    );
  }

  createAccessGrant(
    input: AccessGrantPayload & { userId: string; unitType: AccessUnitType; unitId: string },
  ): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(`${API_URL}/access-grants`, input);
  }

  updateAccessGrant(id: string, input: AccessGrantPayload): Observable<{ id: string }> {
    return this.http.patch<{ id: string }>(`${API_URL}/access-grants/${id}`, input);
  }

  deleteAccessGrant(id: string): Observable<{ id: string }> {
    return this.http.delete<{ id: string }>(`${API_URL}/access-grants/${id}`);
  }

  updateRolePermissions(id: string, permissionIds: string[]): Observable<ManagedRole> {
    return this.http.put<ManagedRole>(`${API_URL}/roles/${id}/permissions`, {
      permissionIds,
    });
  }
}
