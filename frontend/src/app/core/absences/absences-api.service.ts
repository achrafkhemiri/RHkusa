import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type AbsenceRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export interface AbsenceSlot {
  start: string;
  end: string;
}

/** Horaire du demandeur un jour donné : séances de travail et demi-journées proposées. */
export interface AbsenceDay {
  date: string;
  working: boolean;
  holiday: boolean;
  sessions: AbsenceSlot[];
  morning: AbsenceSlot | null;
  afternoon: AbsenceSlot | null;
}

export interface AbsenceRequest {
  id: string;
  /** Jour de l'absence (minuit UTC). */
  date: string;
  startTime: string;
  endTime: string;
  /** Temps de travail manqué, pause exclue. */
  durationMinutes: number;
  reason: string;
  status: AbsenceRequestStatus;
  /** Choix de l'entreprise à l'accord : retenue sur salaire ou non. */
  salaryDeduction?: boolean | null;
  reviewerNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  currentStepLabel?: string | null;
  canDecide?: boolean;
  /** L'accord à cette étape est l'accord final : le choix de la retenue est demandé. */
  isFinalStep?: boolean;
  employee: { id: string; employeeNumber: string; firstName: string; lastName: string };
}

export interface AbsenceDecisionPayload {
  decision: 'APPROVE' | 'REJECT';
  reviewerNote?: string;
  salaryDeduction?: boolean;
}

/** Demandes d'absence de quelques heures (Gestion des demandes). */
@Injectable({ providedIn: 'root' })
export class AbsencesApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/absences/requests`;

  day(date: string): Observable<AbsenceDay> {
    return this.http.get<AbsenceDay>(`${this.baseUrl}/day`, { params: { date } });
  }

  mine(): Observable<AbsenceRequest[]> {
    return this.http.get<AbsenceRequest[]>(`${this.baseUrl}/mine`);
  }

  all(): Observable<AbsenceRequest[]> {
    return this.http.get<AbsenceRequest[]>(this.baseUrl);
  }

  toApprove(): Observable<AbsenceRequest[]> {
    return this.http.get<AbsenceRequest[]>(`${this.baseUrl}/to-approve`);
  }

  create(payload: { date: string; startTime: string; endTime: string; reason: string }): Observable<AbsenceRequest> {
    return this.http.post<AbsenceRequest>(this.baseUrl, payload);
  }

  decide(id: string, payload: AbsenceDecisionPayload): Observable<AbsenceRequest> {
    return this.http.patch<AbsenceRequest>(`${this.baseUrl}/${id}/decision`, payload);
  }

  cancel(id: string): Observable<AbsenceRequest> {
    return this.http.patch<AbsenceRequest>(`${this.baseUrl}/${id}/cancel`, {});
  }
}

/** « 2 h », « 1 h 30 », « 45 min » */
export function formatDuration(total: number): string {
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (!hours) return `${minutes} min`;
  return minutes ? `${hours} h ${String(minutes).padStart(2, '0')}` : `${hours} h`;
}

export function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

export function toTime(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** Temps de travail manqué dans le créneau : seules les heures des séances comptent. */
export function workedMinutes(sessions: AbsenceSlot[], start: string, end: string): number {
  const from = toMinutes(start);
  const to = toMinutes(end);
  return sessions.reduce(
    (total, session) =>
      total + Math.max(0, Math.min(to, toMinutes(session.end)) - Math.max(from, toMinutes(session.start))),
    0,
  );
}
