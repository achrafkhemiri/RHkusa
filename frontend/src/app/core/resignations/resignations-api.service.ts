import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type ResignationStatus = 'PENDING' | 'NOTICE' | 'CLOSED' | 'REJECTED' | 'CANCELLED';

export interface HandoverTask {
  id?: string;
  label: string;
  done: boolean;
  doneAt?: string | null;
}

export interface Resignation {
  id: string;
  status: ResignationStatus;
  initiatedBy: 'EMPLOYEE' | 'HR';
  contractTypeLabel?: string | null;
  noticeDays: number;
  handoverDays: number;
  reason: string;
  desiredLastDay?: string | null;
  noticeStartDate: string;
  lastWorkingDay: string;
  handoverStartDate?: string | null;
  handoverEndDate?: string | null;
  successorEmployeeId?: string | null;
  successor?: { id: string; firstName: string; lastName: string; employeeNumber: string } | null;
  handoverTasks: HandoverTask[];
  reviewerNote?: string | null;
  reviewedAt?: string | null;
  closedAt?: string | null;
  closingNote?: string | null;
  /** Retour de l'employé après la clôture (réintégration). */
  returnDate?: string | null;
  returnNote?: string | null;
  createdAt: string;
  currentStepLabel?: string | null;
  canDecide?: boolean;
  isFinalStep?: boolean;
  /** L'utilisateur suit cette procédure (dates, passation, clôture). */
  canManage?: boolean;
  /** Dernier jour atteint : la procédure peut être close. */
  readyToClose?: boolean;
  employee: { id: string; employeeNumber: string; firstName: string; lastName: string; status: string };
}

/** Avant le dépôt : contrat de l'employé et règle de préavis. */
export interface ResignationPreview {
  contractType: string | null;
  noticeDays: number;
  handoverDays: number;
  configured: boolean;
  earliestLastDay: string;
  handoverStartDate: string | null;
  hasOpenProcedure: boolean;
}

export interface ResignationCandidate {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  contractType: string | null;
  noticeDays: number;
  handoverDays: number;
  configured: boolean;
  hasOpenProcedure: boolean;
}

export interface ResignationRuleRow {
  id: string;
  label: string;
  isActive: boolean;
  noticeDays: number;
  handoverDays: number;
  configured: boolean;
  defaults: { noticeDays: number; handoverDays: number };
}

/** Avant la réactivation d'une fiche : dernière démission clôturée. */
export interface ReinstatementInfo {
  employee: { id: string; firstName: string; lastName: string; employeeNumber: string };
  resignation: {
    id: string;
    contractTypeLabel: string | null;
    reason: string;
    noticeStartDate: string;
    lastWorkingDay: string;
    closedAt: string | null;
  } | null;
}

export interface ResignationUpdate {
  lastWorkingDay?: string;
  handoverStartDate?: string | null;
  handoverEndDate?: string | null;
  successorEmployeeId?: string | null;
  handoverTasks?: HandoverTask[];
}

@Injectable({ providedIn: 'root' })
export class ResignationsApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/resignations`;

  preview(): Observable<ResignationPreview> {
    return this.http.get<ResignationPreview>(`${this.baseUrl}/preview`);
  }

  mine(): Observable<Resignation[]> {
    return this.http.get<Resignation[]>(`${this.baseUrl}/mine`);
  }

  all(): Observable<Resignation[]> {
    return this.http.get<Resignation[]>(this.baseUrl);
  }

  toApprove(): Observable<Resignation[]> {
    return this.http.get<Resignation[]>(`${this.baseUrl}/to-approve`);
  }

  candidates(): Observable<ResignationCandidate[]> {
    return this.http.get<ResignationCandidate[]>(`${this.baseUrl}/candidates`);
  }

  create(payload: { reason: string; desiredLastDay?: string }): Observable<Resignation> {
    return this.http.post<Resignation>(this.baseUrl, payload);
  }

  start(payload: { employeeId: string; reason: string; noticeStartDate?: string; desiredLastDay?: string }): Observable<Resignation> {
    return this.http.post<Resignation>(`${this.baseUrl}/start`, payload);
  }

  decide(id: string, decision: 'APPROVE' | 'REJECT', reviewerNote?: string): Observable<Resignation> {
    return this.http.patch<Resignation>(`${this.baseUrl}/${id}/decision`, { decision, reviewerNote });
  }

  update(id: string, payload: ResignationUpdate): Observable<Resignation> {
    return this.http.patch<Resignation>(`${this.baseUrl}/${id}`, payload);
  }

  close(id: string, note?: string): Observable<Resignation> {
    return this.http.patch<Resignation>(`${this.baseUrl}/${id}/close`, { note });
  }

  cancel(id: string, note?: string): Observable<Resignation> {
    return this.http.patch<Resignation>(`${this.baseUrl}/${id}/cancel`, { note });
  }

  reinstatement(employeeId: string): Observable<ReinstatementInfo> {
    return this.http.get<ReinstatementInfo>(`${this.baseUrl}/employees/${employeeId}/reinstatement`);
  }

  reinstate(employeeId: string, payload: { returnDate: string; reason?: string }): Observable<{ id: string; returnDate: string }> {
    return this.http.post<{ id: string; returnDate: string }>(`${this.baseUrl}/employees/${employeeId}/reinstate`, payload);
  }

  rules(): Observable<ResignationRuleRow[]> {
    return this.http.get<ResignationRuleRow[]>(`${this.baseUrl}/rules`);
  }

  setRule(contractTypeId: string, rule: { noticeDays: number; handoverDays: number }): Observable<ResignationRuleRow> {
    return this.http.put<ResignationRuleRow>(`${this.baseUrl}/rules/${contractTypeId}`, rule);
  }

  resetRule(contractTypeId: string): Observable<ResignationRuleRow> {
    return this.http.delete<ResignationRuleRow>(`${this.baseUrl}/rules/${contractTypeId}`);
  }
}

/** Règle lisible : « Préavis de 30 jours, dont 15 jours de passation ». */
export function ruleSummary(rule: { noticeDays: number; handoverDays: number }): string {
  if (rule.noticeDays === 0 && rule.handoverDays === 0) return 'Sans préavis : départ possible le jour même';
  const notice = `Préavis de ${rule.noticeDays} jour${rule.noticeDays > 1 ? 's' : ''}`;
  return rule.handoverDays > 0
    ? `${notice}, dont ${rule.handoverDays} jour${rule.handoverDays > 1 ? 's' : ''} de passation`
    : `${notice}, sans passation`;
}
