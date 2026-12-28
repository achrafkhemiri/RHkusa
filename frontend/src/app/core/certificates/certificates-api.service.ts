import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { SKIP_SUCCESS_DIALOG } from '../../shared/success-dialog/success.interceptor';

export interface CertificateTemplate {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  body: string;
  isActive: boolean;
}

export interface CertificateVariable {
  key: string;
  label: string;
  /** Thème (Identité, Pièces d’identité, Poste…) pour regrouper la liste. */
  group?: string;
}

export type CertificateRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

/** Type d'attestation demandable (modèle actif : travail, stage…). */
export interface CertificateRequestType {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  /** Le motif saisi est imprimé sur l'attestation : il devient obligatoire. */
  usesReason?: boolean;
}

export interface CertificateRequest {
  id: string;
  status: CertificateRequestStatus;
  reason?: string | null;
  reviewerNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  employee: { id: string; employeeNumber: string; firstName: string; lastName: string; userId?: string | null };
  template: { id: string; code: string; name: string };
  reviewer?: { id: string; email: string } | null;
  /** Étape en attente (Configuration › Workflows), ex. « Ressources humaines ». */
  currentStepLabel?: string | null;
  /** Vrai si c'est à l'utilisateur connecté de décider. */
  canDecide?: boolean;
  /** Vrai si l'accord de l'étape en cours termine le circuit : l'attestation signée est alors exigée. */
  isFinalStep?: boolean;
  /** Une attestation signée a été déposée. */
  hasSignedPdf?: boolean;
}

@Injectable({ providedIn: 'root' })
export class CertificatesApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/certificates`;

  variables(): Observable<CertificateVariable[]> {
    return this.http.get<CertificateVariable[]>(`${this.baseUrl}/variables`);
  }

  templates(includeInactive: boolean): Observable<CertificateTemplate[]> {
    const params = new HttpParams().set('includeInactive', includeInactive);
    return this.http.get<CertificateTemplate[]>(`${this.baseUrl}/templates`, {
      params,
    });
  }

  createTemplate(payload: {
    name: string;
    description?: string;
    body: string;
  }): Observable<CertificateTemplate> {
    return this.http.post<CertificateTemplate>(`${this.baseUrl}/templates`, payload);
  }

  updateTemplate(
    id: string,
    payload: {
      name?: string;
      description?: string;
      body?: string;
      isActive?: boolean;
    },
  ): Observable<CertificateTemplate> {
    return this.http.patch<CertificateTemplate>(`${this.baseUrl}/templates/${id}`, payload);
  }

  deleteTemplate(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/templates/${id}`);
  }

  generate(templateId: string, employeeId: string): Observable<Blob> {
    return this.http.post(
      `${this.baseUrl}/generate`,
      { templateId, employeeId },
      // Le PDF s'affiche directement (aperçu, téléchargement ou impression) : pas de fenêtre « Document généré ».
      { responseType: 'blob', context: new HttpContext().set(SKIP_SUCCESS_DIALOG, true) },
    );
  }

  // ─── Demandes d'attestation ───

  requestTypes(): Observable<CertificateRequestType[]> {
    return this.http.get<CertificateRequestType[]>(`${this.baseUrl}/requests/types`);
  }

  myRequests(): Observable<CertificateRequest[]> {
    return this.http.get<CertificateRequest[]>(`${this.baseUrl}/requests/mine`);
  }

  allRequests(): Observable<CertificateRequest[]> {
    return this.http.get<CertificateRequest[]>(`${this.baseUrl}/requests`);
  }

  requestsToApprove(): Observable<CertificateRequest[]> {
    return this.http.get<CertificateRequest[]>(`${this.baseUrl}/requests/to-approve`);
  }

  createRequest(payload: { templateId: string; reason?: string }): Observable<CertificateRequest> {
    return this.http.post<CertificateRequest>(`${this.baseUrl}/requests`, payload);
  }

  decideRequest(id: string, decision: 'APPROVE' | 'REJECT', reviewerNote?: string): Observable<CertificateRequest> {
    return this.http.patch<CertificateRequest>(`${this.baseUrl}/requests/${id}/decision`, { decision, reviewerNote });
  }

  cancelRequest(id: string): Observable<CertificateRequest> {
    return this.http.patch<CertificateRequest>(`${this.baseUrl}/requests/${id}/cancel`, {});
  }

  /** Attestation avant signature (valideur de l'étape en cours). */
  requestDraftPdf(id: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/requests/${id}/draft-pdf`, { responseType: 'blob' });
  }

  /** Dépôt de l'attestation signée, avant l'accord final. */
  uploadSignedPdf(id: string, file: File): Observable<CertificateRequest> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<CertificateRequest>(`${this.baseUrl}/requests/${id}/signed-pdf`, body, {
      context: new HttpContext().set(SKIP_SUCCESS_DIALOG, true),
    });
  }

  requestPdf(id: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/requests/${id}/pdf`, { responseType: 'blob' });
  }
}
