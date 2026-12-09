import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type LegalRecordType = 'CONTRACT' | 'DOSSIER';
export type LegalRecordStatus = 'ACTIVE' | 'CLOSED' | 'ARCHIVED';
export type LegalDeadlineStatus = 'OPEN' | 'COMPLETED' | 'CANCELLED';

export interface LegalDocument {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  uploadedBy?: { id: string; email: string };
}

export interface LegalDeadline {
  id: string;
  title: string;
  description?: string | null;
  dueDate: string;
  status: LegalDeadlineStatus;
  alertSentAt?: string | null;
  record?: { id: string; reference: string; title: string } | null;
  createdBy: { id: string; email: string };
}

export interface LegalRecord {
  id: string;
  type: LegalRecordType;
  reference: string;
  title: string;
  counterparty?: string | null;
  description?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  status: LegalRecordStatus;
  createdBy: { id: string; email: string };
  documents: LegalDocument[];
  deadlines: LegalDeadline[];
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class LegalApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/legal`;

  records(): Observable<LegalRecord[]> {
    return this.http.get<LegalRecord[]>(`${this.baseUrl}/records`);
  }

  createRecord(payload: {
    type: LegalRecordType;
    reference: string;
    title: string;
    counterparty?: string;
    description?: string;
    startDate?: string;
    endDate?: string;
  }): Observable<LegalRecord> {
    return this.http.post<LegalRecord>(`${this.baseUrl}/records`, payload);
  }

  updateRecord(
    id: string,
    payload: {
      title?: string;
      counterparty?: string | null;
      description?: string | null;
      startDate?: string | null;
      endDate?: string | null;
      status?: LegalRecordStatus;
    },
  ): Observable<LegalRecord> {
    return this.http.patch<LegalRecord>(`${this.baseUrl}/records/${id}`, payload);
  }

  uploadDocument(recordId: string, file: File): Observable<LegalDocument> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<LegalDocument>(`${this.baseUrl}/records/${recordId}/documents`, formData);
  }

  downloadDocument(recordId: string, documentId: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/records/${recordId}/documents/${documentId}/download`, {
      responseType: 'blob',
    });
  }

  deadlines(): Observable<LegalDeadline[]> {
    return this.http.get<LegalDeadline[]>(`${this.baseUrl}/deadlines`);
  }

  createDeadline(payload: {
    recordId?: string;
    title: string;
    description?: string;
    dueDate: string;
  }): Observable<LegalDeadline> {
    return this.http.post<LegalDeadline>(`${this.baseUrl}/deadlines`, payload);
  }

  updateDeadline(
    id: string,
    payload: {
      title?: string;
      description?: string | null;
      dueDate?: string;
      status?: LegalDeadlineStatus;
    },
  ): Observable<LegalDeadline> {
    return this.http.patch<LegalDeadline>(`${this.baseUrl}/deadlines/${id}`, payload);
  }
}
