import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type PayrollPeriodStatus = 'OPEN' | 'CALCULATED' | 'VALIDATED';
export type PayrollItemType = 'EARNING' | 'DEDUCTION';

export interface PayrollEmployee {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
}

export interface SalarySetting {
  id: string;
  employeeId: string;
  monthlyGrossSalary: number;
  effectiveFrom: string;
  createdAt: string;
  employee: PayrollEmployee;
}

export interface PayrollPeriodSummary {
  id: string;
  year: number;
  month: number;
  status: PayrollPeriodStatus;
  createdAt: string;
  createdBy?: { id: string; email: string } | null;
  validatedAt?: string | null;
  validatedBy?: { id: string; email: string } | null;
  entryCount: number;
}

export interface PayrollItem {
  id: string;
  type: PayrollItemType;
  label: string;
  amount: number;
  createdAt: string;
}

export interface PayrollEntry {
  id: string;
  employee: PayrollEmployee;
  baseSalary: number;
  otherEarnings: number;
  grossSalary: number;
  deductions: number;
  netSalary: number;
  items: PayrollItem[];
}

export interface PayrollPeriod extends Omit<PayrollPeriodSummary, 'entryCount'> {
  startDate: string;
  endDate: string;
  entries: PayrollEntry[];
}

@Injectable({ providedIn: 'root' })
export class PayrollApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/payroll`;

  employees(): Observable<PayrollEmployee[]> {
    return this.http.get<PayrollEmployee[]>(`${this.baseUrl}/employees`);
  }

  salarySettings(): Observable<SalarySetting[]> {
    return this.http.get<SalarySetting[]>(`${this.baseUrl}/salary-settings`);
  }

  createSalarySetting(payload: {
    employeeId: string;
    monthlyGrossSalary: number;
    effectiveFrom: string;
  }): Observable<SalarySetting> {
    return this.http.post<SalarySetting>(`${this.baseUrl}/salary-settings`, payload);
  }

  periods(): Observable<PayrollPeriodSummary[]> {
    return this.http.get<PayrollPeriodSummary[]>(`${this.baseUrl}/periods`);
  }

  period(id: string): Observable<PayrollPeriod> {
    return this.http.get<PayrollPeriod>(`${this.baseUrl}/periods/${id}`);
  }

  createPeriod(payload: { year: number; month: number }): Observable<PayrollPeriodSummary> {
    return this.http.post<PayrollPeriodSummary>(`${this.baseUrl}/periods`, payload);
  }

  calculatePeriod(id: string): Observable<PayrollPeriod> {
    return this.http.post<PayrollPeriod>(`${this.baseUrl}/periods/${id}/calculate`, {});
  }

  validatePeriod(id: string): Observable<PayrollPeriod> {
    return this.http.post<PayrollPeriod>(`${this.baseUrl}/periods/${id}/validate`, {});
  }

  addItem(
    entryId: string,
    payload: { type: PayrollItemType; label: string; amount: number },
  ): Observable<PayrollPeriod> {
    return this.http.post<PayrollPeriod>(`${this.baseUrl}/entries/${entryId}/items`, payload);
  }

  deleteItem(entryId: string, itemId: string): Observable<PayrollPeriod> {
    return this.http.delete<PayrollPeriod>(`${this.baseUrl}/entries/${entryId}/items/${itemId}`);
  }

  payslip(entryId: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/entries/${entryId}/payslip`, {
      responseType: 'blob',
    });
  }
}
