import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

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
    code: string;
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
      { responseType: 'blob' },
    );
  }
}
