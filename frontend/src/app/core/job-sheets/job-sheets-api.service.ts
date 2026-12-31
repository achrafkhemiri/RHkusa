import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { EventAudiences } from '../leaves/leave-planning-api.service';

export type JobSheetStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

export const JOB_SHEET_STATUS_LABELS: Record<JobSheetStatus, string> = {
  DRAFT: 'Brouillon',
  ACTIVE: 'Active',
  ARCHIVED: 'Archivée',
};

export interface JobSheetCategory {
  id: string;
  name: string;
  description?: string | null;
  position: number;
  sheetCount?: number;
}

export interface JobSheetSummary {
  id: string;
  code: string;
  title: string;
  summary?: string | null;
  status: JobSheetStatus;
  version: number;
  allowDownload: boolean;
  updatedAt: string;
  category: { id: string; name: string };
}

/** Fiche de la liste RH : ciblage (suggestions) et nombre d'employés qui l'ont. */
export interface JobSheet extends JobSheetSummary {
  categoryId: string;
  roleIds: string[];
  departmentIds: string[];
  qualificationIds: string[];
  createdAt: string;
  assignedCount?: number;
  contentHtml?: string;
}

export interface JobSheetPayload {
  title: string;
  summary: string | null;
  categoryId: string;
  contentHtml: string;
  status: JobSheetStatus;
  allowDownload?: boolean;
  /** Suggestions à la création d'un employé (anciennes fiches) : inchangées si absentes. */
  roleIds?: string[];
  departmentIds?: string[];
  qualificationIds?: string[];
  /** Employés à qui la fiche est affectée (liste complète) ; absent : affectations inchangées. */
  employeeIds?: string[];
}

/** Attribution d'une fiche à un employé (en cours, ou retirée : historique). */
export interface JobSheetAssignment {
  id: string;
  sheet: JobSheetSummary;
  assignedAt: string;
  assignedBy: string | null;
  removedAt: string | null;
  removedBy: string | null;
}

export interface JobSheetAssignee {
  id: string;
  assignedAt: string;
  employee: { id: string; firstName: string; lastName: string; employeeNumber: string };
}

/** Une de mes fiches (lecture seule), avec son contenu. */
export interface MyJobSheet extends JobSheetSummary {
  contentHtml: string;
  assignedAt: string;
}

@Injectable({ providedIn: 'root' })
export class JobSheetsApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${API_URL}/job-sheets`;

  categories(): Observable<JobSheetCategory[]> {
    return this.http.get<JobSheetCategory[]>(`${this.url}/categories`);
  }

  createCategory(payload: {
    name: string;
    description?: string | null;
  }): Observable<JobSheetCategory> {
    return this.http.post<JobSheetCategory>(`${this.url}/categories`, payload);
  }

  updateCategory(
    id: string,
    payload: { name?: string; description?: string | null; position?: number },
  ): Observable<JobSheetCategory> {
    return this.http.patch<JobSheetCategory>(`${this.url}/categories/${id}`, payload);
  }

  deleteCategory(id: string): Observable<unknown> {
    return this.http.delete(`${this.url}/categories/${id}`);
  }

  list(): Observable<JobSheet[]> {
    return this.http.get<JobSheet[]>(this.url);
  }

  /** Organisation de son périmètre (entreprises > … > employés), pour affecter une fiche. */
  audiences(): Observable<EventAudiences> {
    return this.http.get<EventAudiences>(`${this.url}/audiences`);
  }

  get(id: string): Observable<JobSheet> {
    return this.http.get<JobSheet>(`${this.url}/${id}`);
  }

  create(payload: JobSheetPayload): Observable<JobSheet> {
    return this.http.post<JobSheet>(this.url, payload);
  }

  update(id: string, payload: Partial<JobSheetPayload>): Observable<JobSheet> {
    return this.http.patch<JobSheet>(`${this.url}/${id}`, payload);
  }

  duplicate(id: string): Observable<JobSheet> {
    return this.http.post<JobSheet>(`${this.url}/${id}/duplicate`, {});
  }

  delete(id: string): Observable<unknown> {
    return this.http.delete(`${this.url}/${id}`);
  }

  assignees(id: string): Observable<JobSheetAssignee[]> {
    return this.http.get<JobSheetAssignee[]>(`${this.url}/${id}/assignments`);
  }

  employeeSheets(employeeId: string): Observable<JobSheetAssignment[]> {
    return this.http.get<JobSheetAssignment[]>(`${this.url}/employee/${employeeId}`);
  }

  setEmployeeSheets(employeeId: string, sheetIds: string[]): Observable<JobSheetAssignment[]> {
    return this.http.put<JobSheetAssignment[]>(`${this.url}/employee/${employeeId}`, { sheetIds });
  }

  mine(): Observable<MyJobSheet[]> {
    return this.http.get<MyJobSheet[]>(`${this.url}/mine`);
  }
}

/** Ce qui rapproche un employé d'une fiche : son poste, son département, ses spécialités. */
export interface SheetTarget {
  roleId?: string | null;
  departmentId?: string | null;
  qualificationIds?: readonly string[];
}

/** Raisons de suggérer la fiche (vide : pas de suggestion). */
export function suggestionReasons(
  sheet: Pick<JobSheet, 'roleIds' | 'departmentIds' | 'qualificationIds'>,
  target: SheetTarget,
): ('poste' | 'département' | 'fonction')[] {
  const reasons: ('poste' | 'département' | 'fonction')[] = [];
  if (target.roleId && sheet.roleIds.includes(target.roleId)) reasons.push('poste');
  if (target.departmentId && sheet.departmentIds.includes(target.departmentId))
    reasons.push('département');
  if (target.qualificationIds?.some((id) => sheet.qualificationIds.includes(id)))
    reasons.push('fonction');
  return reasons;
}

/** Fiches actives, les suggérées d'abord (les plus pertinentes en tête), puis par titre. */
export function rankActiveSheets<T extends JobSheet>(
  sheets: readonly T[],
  target: SheetTarget,
): T[] {
  return sheets
    .filter((sheet) => sheet.status === 'ACTIVE')
    .map((sheet) => ({ sheet, score: suggestionReasons(sheet, target).length }))
    .sort((a, b) => b.score - a.score || a.sheet.title.localeCompare(b.sheet.title, 'fr'))
    .map(({ sheet }) => sheet);
}
