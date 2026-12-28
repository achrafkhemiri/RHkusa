import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type CalendarEventType = 'EVENT' | 'DELIVERY' | 'MEETING' | 'CLOSURE' | 'TRAINING';

export const CALENDAR_EVENT_LABELS: Record<CalendarEventType, string> = {
  EVENT: 'Événement',
  DELIVERY: 'Livraison',
  MEETING: 'Réunion',
  CLOSURE: 'Fermeture',
  TRAINING: 'Formation',
};

/**
 * Public d'un événement : tout le personnel, ou une sélection (GROUPS) qui mêle branches,
 * départements, équipes et personnes. BRANCH/DEPARTMENT/TEAM/EMPLOYEES : anciens événements.
 */
export type CalendarAudience = 'ALL' | 'GROUPS' | 'BRANCH' | 'DEPARTMENT' | 'TEAM' | 'EMPLOYEES';

/** Organisation pour choisir le public : chaque niveau connaît son parent. */
export interface EventAudiences {
  /** Niveau le plus haut : absent ou vide, l'arbre commence aux branches. */
  companies?: { id: string; name: string }[];
  branches: { id: string; name: string; companyId?: string | null }[];
  departments: { id: string; name: string; branchId: string | null; companyId?: string | null }[];
  teams: { id: string; name: string; departmentId: string }[];
  employees: {
    id: string;
    employeeNumber: string;
    name: string;
    group: string | null;
    companyId?: string | null;
    branchId: string | null;
    departmentId: string | null;
    teamId: string | null;
  }[];
}

export interface PlanningLeave {
  id: string;
  status: 'APPROVED' | 'PENDING';
  startDate: string;
  endDate: string;
  requestedDays: number;
  leaveType: string;
  employee: { id: string; employeeNumber: string; name: string; team: string | null };
  /** Jours de la période non décomptés (repos de l'horaire, jours fériés) : pas affichés en congé. */
  offDays?: string[];
}

/** Jour de repos de l'horaire de la société (« Day Off »), hachuré dans le calendrier. */
export interface CalendarDayOff {
  date: string;
  /** Repos pour une partie seulement des entreprises affichées. */
  partial: boolean;
  label: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  type: CalendarEventType;
  startDate: string;
  endDate: string;
  description?: string | null;
  /** Heure locale « HH:mm » (formations) ; absente = toute la journée. */
  startTime?: string | null;
  audience?: CalendarAudience;
  targetIds?: string[];
  /** « Tout le personnel », « Équipe : Web, Mobile », « 2 personne(s) : … ». */
  audienceLabel?: string;
}

export interface PlanningProject {
  id: string;
  name: string;
  status: string;
  startDate: string;
  endDate: string;
}

/** Employé à horaire spécifique (calendrier du responsable). */
export interface SpecificPerson {
  id: string;
  name: string;
  team: string | null;
  /** Nom de son horaire spécifique. */
  schedule: string;
}

/** Jour où des horaires spécifiques diffèrent de celui de l'entreprise. */
export interface SpecificScheduleDay {
  date: string;
  /** Au repos alors que leur entreprise travaille. */
  resting: SpecificPerson[];
  /** Au travail un jour de repos de leur entreprise. */
  working: SpecificPerson[];
}

export interface PlanningMonth {
  year: number;
  month: number;
  leaves: PlanningLeave[];
  events: CalendarEvent[];
  projects: PlanningProject[];
  holidays: { name: string; date: string }[];
  /** Absent (ancienne API) : samedi et dimanche. */
  daysOff?: CalendarDayOff[];
  /** Calendrier du responsable : employés dont l'horaire spécifique diffère ce jour-là. */
  specificDays?: SpecificScheduleDay[];
}

/** Analyse d'un jour de la demande : collègues absents, en attente, encore présents. */
export interface ReviewDay {
  date: string;
  absent: string[];
  pending: string[];
  present: number;
  critical: boolean;
}

export interface ReviewFocus {
  request: {
    id: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    startDate: string;
    endDate: string;
    requestedDays: number;
    overBalanceDays: number;
    reason: string;
    leaveType: { name: string; isPaid: boolean };
    employee: { id: string; employeeNumber: string; firstName: string; lastName: string };
    currentStepLabel: string | null;
    canDecide: boolean;
  };
  group: { kind: 'TEAM' | 'DEPARTMENT' | null; name: string | null; size: number };
  conflicts: {
    id: string;
    status: 'APPROVED' | 'PENDING';
    startDate: string;
    endDate: string;
    employeeName: string;
    leaveType: string;
  }[];
  days: ReviewDay[];
}

export type ReviewCalendar = PlanningMonth & { focus: ReviewFocus };

export interface CalendarEventPayload {
  title: string;
  type: CalendarEventType;
  startDate: string;
  endDate: string;
  description?: string;
  audience: CalendarAudience;
  targetIds: string[];
  /** Prévenir les personnes concernées (création seulement). */
  notify?: boolean;
}

@Injectable({ providedIn: 'root' })
export class LeavePlanningApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/leaves`;

  /** Mois où commence un événement visible (ouvrir le calendrier depuis une notification). */
  locateEvent(id: string): Observable<{ id: string; year: number; month: number }> {
    return this.http.get<{ id: string; year: number; month: number }>(`${this.baseUrl}/events/${id}/month`);
  }

  planning(year: number, month: number): Observable<PlanningMonth> {
    return this.http.get<PlanningMonth>(`${this.baseUrl}/planning`, { params: { year, month } });
  }

  /** Calendrier d'une demande à valider (mois du début si year/month absents). */
  reviewCalendar(requestId: string, year?: number, month?: number): Observable<ReviewCalendar> {
    return this.http.get<ReviewCalendar>(`${this.baseUrl}/requests/${requestId}/review-calendar`, {
      params: year && month ? { year, month } : {},
    });
  }

  audiences(): Observable<EventAudiences> {
    return this.http.get<EventAudiences>(`${this.baseUrl}/events/audiences`);
  }

  createEvent(payload: CalendarEventPayload): Observable<CalendarEvent & { notified: number }> {
    return this.http.post<CalendarEvent & { notified: number }>(`${this.baseUrl}/events`, payload);
  }

  updateEvent(id: string, payload: CalendarEventPayload): Observable<CalendarEvent> {
    return this.http.patch<CalendarEvent>(`${this.baseUrl}/events/${id}`, payload);
  }

  deleteEvent(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/events/${id}`);
  }
}
