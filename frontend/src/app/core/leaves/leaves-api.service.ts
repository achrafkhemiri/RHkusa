import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

/** MANUAL : saisi par les RH ; MONTHLY : X jours par mois ; ANNUAL : X jours par an. */
export type LeaveAccrualMethod = 'MANUAL' | 'MONTHLY' | 'ANNUAL';

/** Règle de calcul automatique du solde d'un type de congé. */
export interface LeaveAccrualRule {
  accrualMethod: LeaveAccrualMethod;
  accrualDays: number;
  accrueAtPeriodStart: boolean;
  prorateOnHire: boolean;
  maxDaysPerYear: number | null;
  /** Report maximal du reliquat (facultatif : vide avec le report activé = tout le reliquat). */
  carryOverMaxDays: number | null;
  /** Report du reliquat activé ; vide (anciens types) = report seulement avec un maximum. */
  carryOverEnabled?: boolean | null;
  /**
   * Période de la date d'initialisation des soldes : false = comprise dans le solde initial
   * (calcul à partir de la période suivante) ; true = prorata des jours restants.
   */
  prorateOpeningPeriod?: boolean | null;
}

export interface LeaveType extends Partial<LeaveAccrualRule>, LeaveDeadlineRule {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  isPaid: boolean;
  tracksBalance: boolean;
  isActive: boolean;
  /** Entreprise du type propre ; vide = commun à toutes les entreprises. */
  companyId?: string | null;
  /** Personnalisations d'un type commun, par entreprise (vue des gestionnaires). */
  companySettings?: LeaveTypeCompanySetting[];
  /** Alerte des RH déjà envoyée pour cette année. */
  reminderSentYear?: number | null;
  /** Dernier rappel envoyé aux employés. */
  employeesRemindedAt?: string | null;
}

/** Règle d'un type commun personnalisée pour une entreprise. */
export interface LeaveTypeCompanySetting extends LeaveAccrualRule, LeaveDeadlineRule {
  id: string;
  leaveTypeId: string;
  companyId: string;
  name: string;
  description?: string | null;
  isPaid: boolean;
  isActive: boolean;
}

/** Échéance du solde : à prendre avant le JJ/MM de l'année du solde, rappel N jours avant. */
export interface LeaveDeadlineRule {
  balanceDeadlineDay?: number | null;
  balanceDeadlineMonth?: number | null;
  reminderDaysBefore?: number | null;
}

export type LeaveTypePayload = {
  name: string;
  description?: string;
  isPaid: boolean;
} & LeaveAccrualRule &
  LeaveDeadlineRule;

/** Employé qui a encore des jours avant l'échéance. */
export interface ExpiringBalance {
  employeeId: string;
  employeeNumber: string;
  name: string;
  team: string | null;
  userId: string | null;
  remainingDays: number;
  pendingDays: number;
  unplannedDays: number;
}

/** Type de congé à échéance, vu par les RH. */
export interface ExpiryType {
  id: string;
  /** Entreprise à échéance personnalisée ; null = règle commune. */
  companyId?: string | null;
  companyName?: string | null;
  code: string;
  name: string;
  deadline: string;
  daysLeft: number;
  reminderDaysBefore: number | null;
  reminderFrom: string | null;
  status: 'UPCOMING' | 'REMINDER' | 'PASSED';
  hrAlertSent: boolean;
  employeesRemindedAt: string | null;
  totalRemainingDays: number;
  employees: ExpiringBalance[];
}

export interface ExpiryOverview {
  year: number;
  types: ExpiryType[];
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
  /** Droit total = acquis + report + solde initial + ajustement. */
  entitledDays: number;
  accruedDays?: number;
  carriedOverDays?: number;
  /** Solde initial saisi à la création de l'employé (année d'initialisation). */
  openingDays?: number | null;
  adjustmentDays?: number;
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
  /** Jours au-delà du solde disponible au moment de la demande. */
  overBalanceDays?: number;
  reason: string;
  status: LeaveRequestStatus;
  reviewerNote?: string | null;
  reviewedAt?: string | null;
  employee: LeaveEmployee & { userId?: string | null };
  leaveType: LeaveType;
  reviewer?: { id: string; email: string } | null;
  /** Circuit de validation (Configuration › Workflows). */
  approvalSteps?: ApprovalStep[];
  /** Étape en attente, ex. « Chef d’équipe ». */
  currentStepLabel?: string | null;
  /** Vrai si c'est à l'utilisateur connecté de valider l'étape en cours. */
  canDecide?: boolean;
}

export interface LeaveEstimate {
  days: number;
  hasEmployee: boolean;
  /** Solde disponible du type choisi (null : type non déduit d'un solde). */
  availableDays?: number | null;
  /** Jours au-delà du solde : la demande part avec une alerte pour les valideurs. */
  overBalanceDays?: number;
}

export interface ApprovalStep {
  role: 'TEAM_LEAD' | 'MANAGER' | 'BRANCH_DIRECTOR' | 'HR' | 'ROLE' | 'ADMIN';
  /** Nom du rôle au moment de la demande (ex. « Manager »). */
  roleName?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';
  approverUserId?: string | null;
  decidedAt?: string | null;
  note?: string | null;
}

@Injectable({ providedIn: 'root' })
export class LeavesApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/leaves`;

  listTypes(): Observable<LeaveType[]> {
    return this.http.get<LeaveType[]>(`${this.baseUrl}/types`);
  }

  createType(
    payload: LeaveTypePayload & { tracksBalance: boolean; companyId?: string | null },
  ): Observable<LeaveType> {
    return this.http.post<LeaveType>(`${this.baseUrl}/types`, payload);
  }

  updateType(
    id: string,
    payload: Partial<LeaveTypePayload> & { isActive?: boolean },
  ): Observable<LeaveType> {
    return this.http.patch<LeaveType>(`${this.baseUrl}/types/${id}`, payload);
  }

  /** Personnalise un type commun pour une entreprise (ses employés seulement). */
  saveCompanySetting(
    id: string,
    companyId: string,
    payload: Partial<LeaveTypePayload> & { isActive?: boolean },
  ): Observable<LeaveTypeCompanySetting> {
    return this.http.put<LeaveTypeCompanySetting>(
      `${this.baseUrl}/types/${id}/companies/${companyId}`,
      payload,
    );
  }

  /** L'entreprise revient à la règle commune du type. */
  resetCompanySetting(id: string, companyId: string): Observable<unknown> {
    return this.http.delete(`${this.baseUrl}/types/${id}/companies/${companyId}`);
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

  /** Demandes dont l'étape en cours revient à l'utilisateur (chef d'équipe, manager…). */
  requestsToApprove(): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.baseUrl}/requests/to-approve`);
  }

  /** Jours travaillés de la période selon l'horaire de l'entreprise de l'employé connecté. */
  estimateRequest(startDate: string, endDate: string, leaveTypeId?: string): Observable<LeaveEstimate> {
    return this.http.get<LeaveEstimate>(`${this.baseUrl}/requests/estimate`, {
      params: leaveTypeId ? { startDate, endDate, leaveTypeId } : { startDate, endDate },
    });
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

  /** Annulation par l'employé ; le motif (facultatif) est transmis à ses responsables. */
  cancelRequest(id: string, reason?: string): Observable<LeaveRequest> {
    return this.http.patch<LeaveRequest>(`${this.baseUrl}/requests/${id}/cancel`, reason ? { reason } : {});
  }

  /** Soldes à échéance (RH). */
  expiry(year: number): Observable<ExpiryOverview> {
    return this.http.get<ExpiryOverview>(`${this.baseUrl}/expiry`, { params: { year } });
  }

  /** Rappel aux employés concernés (tous, ou ceux choisis). */
  remindBalances(
    typeId: string,
    payload: { employeeIds?: string[]; message?: string; companyId?: string },
  ): Observable<{ notified: number; withoutAccount: string[] }> {
    return this.http.post<{ notified: number; withoutAccount: string[] }>(
      `${this.baseUrl}/types/${typeId}/expiry-reminders`,
      payload,
    );
  }

  calendar(year: number, month: number): Observable<LeaveRequest[]> {
    return this.http.get<LeaveRequest[]>(`${this.baseUrl}/calendar`, {
      params: { year, month },
    });
  }
}
