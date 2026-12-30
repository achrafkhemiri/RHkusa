import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { EventAudiences } from '../leaves/leave-planning-api.service';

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
  /** Entreprise du jour férié propre ; null = toutes les entreprises. */
  companyId?: string | null;
}

export interface HolidayPayload {
  name: string;
  date: string;
  isRecurring: boolean;
  isActive?: boolean;
  /** Seulement à la création : entreprise concernée, ou null pour toutes. */
  companyId?: string | null;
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

/** Régime horaire (Code du travail tunisien). */
export type WorkRegime = 'REGIME_48H' | 'REGIME_40H' | 'PART_TIME' | 'CUSTOM';

export interface WorkRegimeOption {
  value: WorkRegime;
  label: string;
  hint: string;
  /** Durée hebdomadaire maximale (heures) ; null = libre. Temps partiel : strictement en dessous. */
  maxHours: number | null;
  /** Préréglage appliqué quand on choisit ce régime. */
  preset?: Pick<Session, 'startTime' | 'endTime' | 'hasDoubleSession' | 'afternoonStartTime' | 'afternoonEndTime'> & {
    workingDays: WeekDay[];
  };
}

export const WORK_REGIMES: WorkRegimeOption[] = [
  {
    value: 'REGIME_48H',
    label: 'Régime 48 h — 6 jours',
    hint: 'Régime général : 48 h au plus par semaine, du lundi au samedi.',
    maxHours: 48,
    preset: {
      workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'],
      startTime: '08:00',
      endTime: '12:00',
      hasDoubleSession: true,
      afternoonStartTime: '14:00',
      afternoonEndTime: '18:00',
    },
  },
  {
    value: 'REGIME_40H',
    label: 'Régime 40 h — 5 jours',
    hint: '40 h au plus par semaine, du lundi au vendredi (samedi et dimanche de repos).',
    maxHours: 40,
    preset: {
      workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
      startTime: '08:00',
      endTime: '12:00',
      hasDoubleSession: true,
      afternoonStartTime: '13:00',
      afternoonEndTime: '17:00',
    },
  },
  {
    value: 'PART_TIME',
    label: 'Temps partiel',
    hint: 'Durée inférieure à la durée normale (moins de 40 h par semaine).',
    maxHours: 40,
    preset: {
      workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
      startTime: '08:00',
      endTime: '12:00',
      hasDoubleSession: false,
      afternoonStartTime: null,
      afternoonEndTime: null,
    },
  },
  {
    value: 'CUSTOM',
    label: 'Personnalisé',
    hint: 'Jours et heures libres, sans plafond contrôlé.',
    maxHours: null,
  },
];

const toMinutes = (time?: string | null) => {
  if (!time) return 0;
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** Minutes travaillées dans une journée (une ou deux séances). */
export function sessionMinutes(session: Session): number {
  let total = toMinutes(session.endTime) - toMinutes(session.startTime);
  if (session.hasDoubleSession) total += toMinutes(session.afternoonEndTime) - toMinutes(session.afternoonStartTime);
  return Math.max(0, total);
}

/** Minutes travaillées sur la semaine (horaire du jour particulier, sinon horaire général). */
export function weeklyMinutes(schedule: Session & { workingDays: string[]; dayOverrides?: DayOverride[] }): number {
  return schedule.workingDays.reduce((total, day) => {
    const override = schedule.dayOverrides?.find((item) => item.day === day);
    return total + sessionMinutes(override ?? schedule);
  }, 0);
}

/** « 47 h 30 » */
export function formatWeeklyHours(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const rest = totalMinutes % 60;
  return rest ? `${hours} h ${String(rest).padStart(2, '0')}` : `${hours} h`;
}

export interface WorkSchedulePayload extends Session {
  name: string;
  /** Régime horaire ; null = non précisé. */
  regime?: WorkRegime | null;
  /** Entreprise concernée ; null = horaire général (toutes les entreprises). */
  companyId?: string | null;
  isStandard: boolean;
  /** Horaire spécifique : permanent, pour les employés choisis (employeeIds). */
  isSpecific?: boolean;
  /** Employés de l'horaire spécifique (un employé n'en a qu'un). */
  employeeIds?: string[];
  startDate?: string | null;
  endDate?: string | null;
  workingDays: WeekDay[];
  dayOverrides: DayOverride[];
  priority: number;
  isActive: boolean;
}

export interface WorkSchedule extends WorkSchedulePayload {
  id: string;
  /** Employés de l'horaire spécifique. */
  employees?: { id: string; employeeNumber: string; name: string }[];
}

/** Organisation pour affecter un horaire spécifique (employés avec leur horaire spécifique actuel). */
export interface SchedulePeople extends EventAudiences {
  employees: (EventAudiences['employees'][number] & { workScheduleId?: string | null })[];
}

// ─── Workflows de validation ───────────────────────────────────────────────

export type WorkflowRequestType = 'LEAVE' | 'TRAINING' | 'CERTIFICATE' | 'ABSENCE' | 'RESIGNATION';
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

/** Rôle proposable comme étape : types de demande qu'il peut traiter dans l'entreprise. */
export interface AvailableWorkflowStep extends WorkflowChainStep {
  eligibleFor: WorkflowRequestType[];
  /** Le rôle existe dans l'entreprise (ou l'organisation, en vue générale). */
  present: boolean;
}

export interface WorkflowChain {
  requestType: WorkflowRequestType;
  subTypeCode: string | null;
  /** Étapes dans l'ordre de validation. */
  steps: WorkflowChainStep[];
  /** Rien d'enregistré : circuit par défaut (RH seuls). */
  isDefault: boolean;
  /** Entreprise du circuit ; null = général. */
  companyId?: string | null;
  /** Vu depuis une entreprise : circuit général appliqué faute de circuit propre. */
  inherited?: boolean;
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
  /** Entreprise du circuit ; null = général. */
  companyId?: string | null;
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

  listSchedulePeople(): Observable<SchedulePeople> {
    return this.http.get<SchedulePeople>(`${this.baseUrl}/work-schedules/people`);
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

  /** Circuits généraux, ou ceux d'une entreprise (avec ce qu'elle hérite du général). */
  listWorkflows(companyId?: string | null): Observable<WorkflowGroup[]> {
    return this.http.get<WorkflowGroup[]>(`${this.baseUrl}/workflows`, {
      params: companyId ? { companyId } : {},
    });
  }

  /** Rôles proposés comme étapes (ceux de « Rôles et permissions »). */
  listWorkflowRoles(companyId?: string | null): Observable<AvailableWorkflowStep[]> {
    return this.http.get<AvailableWorkflowStep[]>(`${this.baseUrl}/workflows/roles`, {
      params: companyId ? { companyId } : {},
    });
  }

  saveWorkflow(payload: WorkflowPayload): Observable<WorkflowChain> {
    return this.http.put<WorkflowChain>(`${this.baseUrl}/workflows`, payload);
  }

  resetWorkflow(payload: WorkflowPayload): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/workflows/reset`, {
      requestType: payload.requestType,
      subTypeCode: payload.subTypeCode ?? undefined,
      companyId: payload.companyId ?? null,
    });
  }
}
