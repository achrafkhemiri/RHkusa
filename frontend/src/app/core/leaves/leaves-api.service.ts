import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isPaid: boolean;
  tracksBalance: boolean;
  isActive: boolean;
}

export interface LeaveEmployee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
}

export interface LeaveBalance {
  id: string;
  employeeId: string;
  leaveTypeId: string;
  year: number;
  entitledDays: number;
  usedDays: number;
  employee?: LeaveEmployee;
  leaveType: LeaveType;
}

export type LeaveRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface LeaveRequest {
  id: string;
  employeeId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  requestedDays: number;
  reason: string;
  status: LeaveRequestStatus;
  reviewerNote?: string | null;
  reviewedAt?: string | null;
  employee: LeaveEmployee & { userId?: string | null };
  leaveType: LeaveType;
  reviewer?: { id: string; email: string } | null;
}

@Injectable({ providedIn: 'root' })
export class LeavesApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/leaves`;

  listTypes(): Observable<LeaveType[]> {
    return this.http.get<LeaveType[]>(`${this.baseUrl}/types`);
  }

  createType(payload: {
    code: string;
    name: string;
    description?: string;
    isPaid: boolean;
    tracksBalance: boolean;
  }): Observable<LeaveType> {
    return this.http.post<LeaveType>(`${this.baseUrl}/types`, payload);
  }

  updateType(
    id: string,
    payload: {
      name: string;
      description?: string;
      isPaid: boolean;
      isActive?: boolean;
    },
  ): Observable<LeaveType> {
    return this.http.patch<LeaveType>(`${this.baseUrl}/types/${id}`, payload);
  }

  deleteType(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/types/${id}`);
  }

  listEmployees(): Observable<LeaveEmployee[]> {
    return this.http.get<LeaveEmployee[]>(`${this.baseUrl}/employees`);
  }

  myBalances(year: number): Observable<LeaveBalance[]> {
    return this.http.get<LeaveBalance[]>(`${this.baseUrl}/balances/mine`, {
      params: { year },
    });
  }

  listBalances(year: number): Observable<LeaveBalance[]> {
    return this.http.get<LeaveBalance[]>(`${this.baseUrl}/balances`, {
      params: { year },
    });
  }

  setBalance(payload: {
    employeeId: string;
    leaveTypeId: string;
    year: number;
    entitledDays: number;
  }): Observable<LeaveBalance> {
    return this.http.put<LeaveBalance>(`${this.baseUrl}/balances`, payload);
  }

  myRequests(): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.baseUrl}/requests/mine`);
  }

  listRequests(): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.baseUrl}/requests`);
  }

  createRequest(payload: {
    leaveTypeId: string;
    startDate: string;
    endDate: string;
    reason: string;
  }): Observable<LeaveRequest> {
    return this.http.post<LeaveRequest>(`${this.baseUrl}/requests`, payload);
  }

  decideRequest(
    id: string,
    decision: 'APPROVE' | 'REJECT',
    reviewerNote?: string,
  ): Observable<LeaveRequest> {
    return this.http.patch<LeaveRequest>(`${this.baseUrl}/requests/${id}/decision`, {
      decision,
      ...(reviewerNote ? { reviewerNote } : {}),
    });
  }

  cancelRequest(id: string): Observable<LeaveRequest> {
    return this.http.patch<LeaveRequest>(`${this.baseUrl}/requests/${id}/cancel`, {});
  }

  calendar(year: number, month: number): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.baseUrl}/calendar`, {
      params: { year, month },
    });
  }
}
