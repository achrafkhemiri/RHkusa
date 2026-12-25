import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type ReferenceKind =
  | 'degreeLevels'
  | 'degreeNames'
  | 'institutions'
  | 'skillDomains'
  | 'skillCategories'
  | 'experiences'
  | 'contractTypes'
  | 'qualifications';

/** Les listes du dossier employé, dans l'ordre d'affichage. */
export const REFERENCE_LISTS: { kind: ReferenceKind; label: string; hint: string }[] = [
  { kind: 'degreeLevels', label: 'Niveaux d’études', hint: 'Bac, Licence, Master, Ingénieur…' },
  { kind: 'degreeNames', label: 'Spécialités de diplôme', hint: 'Génie logiciel, Gestion…' },
  { kind: 'institutions', label: 'Établissements', hint: 'Universités, écoles, instituts' },
  { kind: 'skillDomains', label: 'Domaines de compétences', hint: 'Informatique, Finance…' },
  { kind: 'skillCategories', label: 'Spécialités de compétences', hint: 'Rattachées à un domaine' },
  { kind: 'experiences', label: 'Niveaux d’expérience', hint: 'Débutant, Junior, Senior…' },
  { kind: 'contractTypes', label: 'Types de contrat', hint: 'CDI, CDD, SIVP…' },
  { kind: 'qualifications', label: 'Qualifications (spécialités des postes)', hint: 'Développeur Front-End, Chargé(e) de recrutement… rattachées à un poste' },
];

export interface ReferenceItem {
  id: string;
  label: string;
  isActive: boolean;
  skillDomainId?: string | null;
  /** Qualification : poste auquel elle appartient (absent = commune). */
  roleId?: string | null;
  _count: { employees: number; skillCategories?: number };
}

export interface PublicHoliday {
  id: string;
  name: string;
  /** ISO ; pour un jour annuel seuls le mois et le jour comptent. */
  date: string;
  isRecurring: boolean;
  isActive: boolean;
}

export interface HolidayPayload {
  name: string;
  date: string;
  isRecurring: boolean;
  isActive?: boolean;
}

export type WeekDay =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

export const WEEK_DAYS: { value: WeekDay; label: string; short: string }[] = [
  { value: 'MONDAY', label: 'Lundi', short: 'Lun' },
  { value: 'TUESDAY', label: 'Mardi', short: 'Mar' },
  { value: 'WEDNESDAY', label: 'Mercredi', short: 'Mer' },
  { value: 'THURSDAY', label: 'Jeudi', short: 'Jeu' },
  { value: 'FRIDAY', label: 'Vendredi', short: 'Ven' },
  { value: 'SATURDAY', label: 'Samedi', short: 'Sam' },
  { value: 'SUNDAY', label: 'Dimanche', short: 'Dim' },
];

export interface Session {
  startTime: string;
  endTime: string;
  hasDoubleSession: boolean;
  afternoonStartTime?: string | null;
  afternoonEndTime?: string | null;
}

export interface DayOverride extends Session {
  day: WeekDay;
}

export interface WorkSchedulePayload extends Session {
  name: string;
  /** Entreprise concernée ; null = horaire général (toutes les entreprises). */
  companyId?: string | null;
  isStandard: boolean;
  startDate?: string | null;
  endDate?: string | null;
  workingDays: WeekDay[];
  dayOverrides: DayOverride[];
  priority: number;
  isActive: boolean;
}

export interface WorkSchedule extends WorkSchedulePayload {
  id: string;
}

// ─── Workflows de validation ───────────────────────────────────────────────

export type WorkflowRequestType = 'LEAVE' | 'TRAINING' | 'CERTIFICATE';
/**
 * Nature d'une étape : responsable du demandeur dans l'organigramme (LEADER), comptes
 * d'un rôle choisi (ROLE), administrateurs (ADMIN), ou ancien groupe RH (HR).
 */
export type WorkflowStepKind = 'LEADER' | 'ROLE' | 'ADMIN' | 'HR';

/** Étape d'un circuit : code du rôle (Rôles et permissions), nom actuel et nature. */
export interface WorkflowChainStep {
  code: string;
  name: string;
  kind: WorkflowStepKind;
}

export interface WorkflowChain {
  requestType: WorkflowRequestType;
  subTypeCode: string | null;
  /** Étapes dans l'ordre de validation. */
  steps: WorkflowChainStep[];
  /** Rien d'enregistré : circuit par défaut (RH seuls). */
  isDefault: boolean;
}

export interface WorkflowGroup {
  requestType: WorkflowRequestType;
  global: WorkflowChain;
  specific: WorkflowChain[];
}

export interface WorkflowPayload {
  requestType: WorkflowRequestType;
  subTypeCode?: string | null;
  /** Codes des rôles, dans l'ordre de validation. */
  steps?: string[];
}

@Injectable({ providedIn: 'root' })
export class ConfigurationApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/configuration`;

  listReference(kind: ReferenceKind): Observable<ReferenceItem[]> {
    return this.http.get<ReferenceItem[]>(`${this.baseUrl}/reference/${kind}`);
  }

  createReference(
    kind: ReferenceKind,
    payload: { label: string; skillDomainId?: string; roleId?: string },
  ): Observable<ReferenceItem> {
    return this.http.post<ReferenceItem>(`${this.baseUrl}/reference/${kind}`, payload);
  }

  updateReference(
    kind: ReferenceKind,
    id: string,
    payload: { label?: string; isActive?: boolean; skillDomainId?: string; roleId?: string | null },
  ): Observable<ReferenceItem> {
    return this.http.patch<ReferenceItem>(`${this.baseUrl}/reference/${kind}/${id}`, payload);
  }

  deleteReference(kind: ReferenceKind, id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/reference/${kind}/${id}`);
  }

  listHolidays(): Observable<PublicHoliday[]> {
    return this.http.get<PublicHoliday[]>(`${this.baseUrl}/holidays`);
  }

  createHoliday(payload: HolidayPayload): Observable<PublicHoliday> {
    return this.http.post<PublicHoliday>(`${this.baseUrl}/holidays`, payload);
  }

  updateHoliday(id: string, payload: Partial<HolidayPayload>): Observable<PublicHoliday> {
    return this.http.patch<PublicHoliday>(`${this.baseUrl}/holidays/${id}`, payload);
  }

  deleteHoliday(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/holidays/${id}`);
  }

  listCompanies(): Observable<{ id: string; name: string }[]> {
    return this.http.get<{ id: string; name: string }[]>(`${this.baseUrl}/companies`);
  }

  listSchedules(): Observable<WorkSchedule[]> {
    return this.http.get<WorkSchedule[]>(`${this.baseUrl}/work-schedules`);
  }

  createSchedule(payload: WorkSchedulePayload): Observable<WorkSchedule> {
    return this.http.post<WorkSchedule>(`${this.baseUrl}/work-schedules`, payload);
  }

  updateSchedule(id: string, payload: WorkSchedulePayload): Observable<WorkSchedule> {
    return this.http.put<WorkSchedule>(`${this.baseUrl}/work-schedules/${id}`, payload);
  }

  setScheduleActive(id: string, isActive: boolean): Observable<WorkSchedule> {
    return this.http.patch<WorkSchedule>(`${this.baseUrl}/work-schedules/${id}/active`, {
      isActive,
    });
  }

  deleteSchedule(id: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/work-schedules/${id}`);
  }

  listWorkflows(): Observable<WorkflowGroup[]> {
    return this.http.get<WorkflowGroup[]>(`${this.baseUrl}/workflows`);
  }

  /** Rôles proposés comme étapes (ceux de « Rôles et permissions »). */
  listWorkflowRoles(): Observable<WorkflowChainStep[]> {
    return this.http.get<WorkflowChainStep[]>(`${this.baseUrl}/workflows/roles`);
  }

  saveWorkflow(payload: WorkflowPayload): Observable<WorkflowChain> {
    return this.http.put<WorkflowChain>(`${this.baseUrl}/workflows`, payload);
  }

  resetWorkflow(payload: WorkflowPayload): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/workflows/reset`, {
      requestType: payload.requestType,
      subTypeCode: payload.subTypeCode ?? undefined,
    });
  }
}
