import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type EmployeeStatus = 'ACTIVE' | 'INACTIVE';
export type EmploymentContractStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'TERMINATED';

export interface EmployeeRecord {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  status: EmployeeStatus;
  hiredAt?: string | null;
  userId?: string | null;
  positionId?: string | null;
  position?: {
    id: string;
    code: string;
    title: string;
    department: { id: string; name: string };
  } | null;
  user?: { id: string; email: string } | null;
  contracts?: EmploymentContract[];
  documents?: EmployeeDocument[];
  history?: EmployeeHistory[];
}

export interface EmploymentContract {
  id: string;
  employeeId: string;
  reference: string;
  contractType: string;
  startDate: string;
  endDate?: string | null;
  trialPeriodEnd?: string | null;
  weeklyHours?: number | null;
  status: EmploymentContractStatus;
  notes?: string | null;
}

export interface EmployeeDocument {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface EmployeeHistory {
  id: string;
  type: string;
  description: string;
  createdAt: string;
  actor?: { id: string; email: string } | null;
}

export interface EmployeePayload {
  employeeNumber: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  hiredAt?: string | null;
  userId?: string | null;
  positionId?: string | null;
  status?: EmployeeStatus;
}

export interface ContractPayload {
  reference: string;
  contractType: string;
  startDate: string;
  endDate?: string | null;
  trialPeriodEnd?: string | null;
  weeklyHours?: number | null;
  status?: EmploymentContractStatus;
  notes?: string | null;
}

@Injectable({ providedIn: 'root' })
export class EmployeesApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/employees`;

  list(): Observable<EmployeeRecord[]> {
    return this.http.get<EmployeeRecord[]>(this.baseUrl);
  }

  ownProfile(): Observable<EmployeeRecord> {
    return this.http.get<EmployeeRecord>(`${this.baseUrl}/me`);
  }

  get(id: string): Observable<EmployeeRecord> {
    return this.http.get<EmployeeRecord>(`${this.baseUrl}/${id}`);
  }

  create(payload: EmployeePayload): Observable<EmployeeRecord> {
    return this.http.post<EmployeeRecord>(this.baseUrl, payload);
  }

  update(id: string, payload: Partial<EmployeePayload>): Observable<EmployeeRecord> {
    return this.http.patch<EmployeeRecord>(`${this.baseUrl}/${id}`, payload);
  }

  delete(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/${id}`);
  }

  createContract(employeeId: string, payload: ContractPayload): Observable<EmploymentContract> {
    return this.http.post<EmploymentContract>(`${this.baseUrl}/${employeeId}/contracts`, payload);
  }

  updateContract(
    employeeId: string,
    contractId: string,
    payload: Partial<ContractPayload>,
  ): Observable<EmploymentContract> {
    return this.http.patch<EmploymentContract>(
      `${this.baseUrl}/${employeeId}/contracts/${contractId}`,
      payload,
    );
  }

  deleteContract(employeeId: string, contractId: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/${employeeId}/contracts/${contractId}`);
  }

  uploadDocument(employeeId: string, file: File): Observable<EmployeeDocument> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<EmployeeDocument>(`${this.baseUrl}/${employeeId}/documents`, formData);
  }

  downloadDocument(employeeId: string, documentId: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/${employeeId}/documents/${documentId}/download`, {
      responseType: 'blob',
    });
  }

  deleteDocument(employeeId: string, documentId: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/${employeeId}/documents/${documentId}`);
  }
}
