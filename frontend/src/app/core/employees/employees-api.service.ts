import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';
import { SKIP_SUCCESS_TOAST } from '../../shared/toast/success.interceptor';

export type EmployeeStatus = 'ACTIVE' | 'INACTIVE';
export type EmploymentContractStatus = 'DRAFT' | 'ACTIVE' | 'COMPLETED' | 'TERMINATED';
/** Identifiants uniques d'une fiche, vérifiés avant l'enregistrement. */
export type IdentityField = 'username' | 'cin' | 'email' | 'phone';

/** Valeur d'une liste du formulaire (niveau d'études, établissement, expérience...). */
export interface ReferenceValue {
  id: string;
  label: string;
}

/** Qualification : spécialité d'un poste (roleId absent = commune à tous les postes). */
export interface QualificationValue extends ReferenceValue {
  roleId?: string | null;
}

export interface SkillCategoryValue extends ReferenceValue {
  skillDomainId?: string | null;
}

export interface RoleOption {
  id: string;
  code: string;
  name: string;
}

/** Postes de responsabilité : attribués en dirigeant une unité de l'organigramme. */
export type LeadershipCode = 'COMPANY_DIRECTOR' | 'BRANCH_DIRECTOR' | 'DEPARTMENT_HEAD' | 'TEAM_LEAD';

/**
 * Permissions d'un responsable : fusionnées avec celles de son rôle d'origine (MERGE, défaut)
 * ou remplacées par celles du poste (REPLACE). Son rôle d'origine est sauvegardé à la
 * nomination et rétabli quand il ne dirige plus rien.
 */
export type LeadershipPermissionMode = 'MERGE' | 'REPLACE';

export interface CompanyOption {
  id: string;
  name: string;
  /** Directeur actuel de l'entreprise. */
  directorEmployeeId?: string | null;
}

export interface BranchOption {
  id: string;
  name: string;
  companyId?: string;
  /** Directeur actuel de la branche. */
  directorEmployeeId?: string | null;
}

export interface DepartmentOption {
  id: string;
  name: string;
  companyId?: string;
  branchId?: string | null;
  /** Chef (manager) actuel du département. */
  managerEmployeeId?: string | null;
}

export interface TeamOption {
  id: string;
  name: string;
  departmentId?: string;
  /** Chef actuel de l'équipe. */
  leadEmployeeId?: string | null;
}

/** Toutes les listes déroulantes du formulaire employé. */
export interface EmployeeReferenceData {
  degreeLevels: ReferenceValue[];
  degreeNames: ReferenceValue[];
  institutions: ReferenceValue[];
  skillDomains: ReferenceValue[];
  skillCategories: SkillCategoryValue[];
  experiences: ReferenceValue[];
  contractTypes: ReferenceValue[];
  qualifications: QualificationValue[];
  roles: RoleOption[];
  /** Directeur d'entreprise, Directeur de branche, Chef de département, Chef d'équipe (dans cet ordre). */
  leadershipPosts?: RoleOption[];
  companies: CompanyOption[];
  branches: BranchOption[];
  departments: DepartmentOption[];
  teams: TeamOption[];
  /** Types de congé à solde, pour l'étape « Soldes initiaux » de la création. */
  leaveTypes?: OpeningLeaveType[];
}

/** Règle d'un type de congé utile à la saisie des soldes initiaux. */
export interface OpeningLeaveRule {
  name: string;
  isActive: boolean;
  accrualMethod: 'MANUAL' | 'MONTHLY' | 'ANNUAL';
  accrualDays: number;
  accrueAtPeriodStart: boolean;
  /** Période de la date d'initialisation : comprise dans le solde initial (false) ou au prorata. */
  prorateOpeningPeriod?: boolean | null;
  maxDaysPerYear?: number | null;
}

/** Type de congé à solde : commun (personnalisable par entreprise) ou propre à une entreprise. */
export interface OpeningLeaveType extends OpeningLeaveRule {
  id: string;
  code: string;
  companyId?: string | null;
  companySettings?: (Partial<OpeningLeaveRule> & { companyId: string })[];
}

/** Solde de départ d'un type de congé, à la date d'initialisation. */
export interface OpeningBalancePayload {
  leaveTypeId: string;
  days: number;
}

/** Listes que l'on peut compléter depuis le formulaire. */
export type ReferenceKind =
  | 'degreeLevels'
  | 'degreeNames'
  | 'institutions'
  | 'skillDomains'
  | 'skillCategories'
  | 'experiences'
  | 'contractTypes'
  | 'qualifications';

export interface EmployeeAccount {
  id: string;
  email: string;
  username: string;
  status: 'ACTIVE' | 'INACTIVE';
  roles: { role: RoleOption }[];
}

/**
 * Collègue d'un binôme d'intérim : les deux employés se remplacent l'un l'autre pendant leurs
 * congés, et la relation apparaît dans les deux profils.
 */
export interface EmployeeInterim {
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  status: EmployeeStatus;
}

export interface EmployeeRecord {
  gender?: string | null;
  birthPlace?: string | null;
  nationality?: string | null;
  maritalStatus?: string | null;
  childrenCount?: number | null;
  cinIssuedAt?: string | null;
  cinIssuedPlace?: string | null;
  passportNumber?: string | null;
  passportExpiresAt?: string | null;
  cnssNumber?: string | null;
  rib?: string | null;
  /** Présente si l'employé a une photo (lue avec photo()). */
  photoUpdatedAt?: string | null;
  /** Salaire en vigueur (réglage de paie le plus récent). */
  salarySettings?: { monthlyGrossSalaryMillimes: number; effectiveFrom: string }[];
  id: string;
  employeeNumber: string;
  firstName: string;
  lastName: string;
  birthDate?: string | null;
  cin?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  status: EmployeeStatus;
  hiredAt?: string | null;
  userId?: string | null;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  degreeLevelId?: string | null;
  degreeNameId?: string | null;
  institutionId?: string | null;
  skillDomainId?: string | null;
  experienceId?: string | null;
  contractTypeId?: string | null;
  qualificationId?: string | null;
  qualificationIds?: string[];
  user?: EmployeeAccount | null;
  /** Binômes d'intérim (réciproques) : ils le remplacent pendant ses congés et en sont prévenus. */
  interims?: EmployeeInterim[];
  company?: CompanyOption | null;
  branch?: BranchOption | null;
  department?: DepartmentOption | null;
  team?: TeamOption | null;
  degreeLevel?: ReferenceValue | null;
  degreeName?: ReferenceValue | null;
  institution?: ReferenceValue | null;
  skillDomain?: ReferenceValue | null;
  skillCategories?: { skillCategory: SkillCategoryValue }[];
  experience?: ReferenceValue | null;
  contractType?: ReferenceValue | null;
  qualification?: ReferenceValue | null;
  /** Spécialités du poste choisies (plusieurs possibles). */
  qualificationLinks?: { qualification: QualificationValue }[];
  /** Mode des permissions quand il dirige une unité (vide = fusionnées). */
  leadershipPermissionMode?: LeadershipPermissionMode | null;
  contracts?: EmploymentContract[];
  documents?: EmployeeDocument[];
  history?: EmployeeHistory[];
}

/** Renvoyé une seule fois, à la création du compte de connexion. */
export interface CreatedAccount {
  username: string;
  temporaryPassword: string;
}

export type SavedEmployee = EmployeeRecord & { account?: CreatedAccount };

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

/** Données du formulaire employé (même principe que kusa-erp). */
export interface EmployeePayload {
  gender?: string | null;
  birthPlace?: string | null;
  nationality?: string | null;
  maritalStatus?: string | null;
  childrenCount?: number | null;
  cinIssuedAt?: string | null;
  cinIssuedPlace?: string | null;
  passportNumber?: string | null;
  passportExpiresAt?: string | null;
  cnssNumber?: string | null;
  rib?: string | null;
  /** Salaire mensuel brut en dinars. */
  monthlyGrossSalary?: number | null;
  lastName: string;
  firstName: string;
  username?: string;
  birthDate: string;
  cin: string;
  address: string;
  email: string;
  phone: string;
  degreeLevelId?: string | null;
  degreeNameId?: string | null;
  institutionId?: string | null;
  /** Poste (rôle) ; facultatif pour un responsable (rôle d'origine réglé plus tard). */
  roleId?: string;
  skillDomainId?: string | null;
  skillCategoryIds?: string[];
  hiredAt: string;
  experienceId: string;
  contractTypeId: string;
  qualificationId?: string | null;
  qualificationIds?: string[];
  companyId: string;
  branchId?: string | null;
  /** Obligatoire, sauf pour un directeur de branche. */
  departmentId: string | null;
  teamId?: string | null;
  /** Responsabilités : entreprise, branche, département et équipe dirigés (null = aucune). */
  directedCompanyId?: string | null;
  directedBranchId?: string | null;
  managedDepartmentId?: string | null;
  ledTeamId?: string | null;
  leadershipPermissionMode?: LeadershipPermissionMode;
}

export type EmployeeUpdatePayload = Partial<EmployeePayload> & { status?: EmployeeStatus };

/** Création : les fiches fonctionnelles choisies à l'étape « Fiches » (facultative). */
export type EmployeeCreatePayload = EmployeePayload & {
  jobSheetIds?: string[];
  /** Date d'initialisation des soldes de congé (AAAA-MM-JJ) : le calcul part de cette date. */
  balanceStartDate?: string;
  openingBalances?: OpeningBalancePayload[];
};

export interface ContractPayload {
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

  create(payload: EmployeeCreatePayload): Observable<SavedEmployee> {
    return this.http.post<SavedEmployee>(this.baseUrl, payload);
  }

  update(id: string, payload: EmployeeUpdatePayload): Observable<SavedEmployee> {
    return this.http.patch<SavedEmployee>(`${this.baseUrl}/${id}`, payload);
  }

  referenceData(): Observable<EmployeeReferenceData> {
    return this.http.get<EmployeeReferenceData>(`${this.baseUrl}/reference-data`);
  }

  addReferenceValue(
    kind: ReferenceKind,
    label: string,
    skillDomainId?: string,
    roleId?: string,
    /** silent : pas de fenêtre « Création réussie » (la valeur apparaît cochée dans le formulaire). */
    options: { silent?: boolean } = {},
  ): Observable<SkillCategoryValue & QualificationValue> {
    return this.http.post<SkillCategoryValue & QualificationValue>(
      `${this.baseUrl}/reference-data/${kind}`,
      {
        label,
        ...(skillDomainId ? { skillDomainId } : {}),
        ...(roleId ? { roleId } : {}),
      },
      { context: new HttpContext().set(SKIP_SUCCESS_TOAST, options.silent === true) },
    );
  }

  /** Nom d'utilisateur libre proposé à partir du nom et du prénom (nom.prenom). */
  suggestUsername(firstName: string, lastName: string): Observable<{ username: string }> {
    const params = new HttpParams().set('firstName', firstName).set('lastName', lastName);
    return this.http.get<{ username: string }>(`${this.baseUrl}/username-suggestion`, { params });
  }

  /** CIN, e-mail, téléphone, nom d'utilisateur : champs déjà utilisés, avec leur message. */
  identityAvailability(
    values: Partial<Record<IdentityField, string>>,
    employeeId?: string | null,
  ): Observable<{ conflicts: Partial<Record<IdentityField, string>> }> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(values)) {
      if (value?.trim()) params = params.set(key, value.trim());
    }
    if (employeeId) {
      params = params.set('employeeId', employeeId);
    }
    return this.http.get<{ conflicts: Partial<Record<IdentityField, string>> }>(
      `${this.baseUrl}/identity-availability`,
      { params },
    );
  }

  usernameAvailability(
    username: string,
    employeeId?: string | null,
  ): Observable<{ username: string; available: boolean; valid: boolean }> {
    let params = new HttpParams().set('username', username);
    if (employeeId) {
      params = params.set('employeeId', employeeId);
    }
    return this.http.get<{ username: string; available: boolean; valid: boolean }>(
      `${this.baseUrl}/username-availability`,
      { params },
    );
  }

  /** Binômes d'intérim de l'employé (liste complète, [] : aucun), réciproques. */
  setInterims(
    id: string,
    interimEmployeeIds: string[],
  ): Observable<{ id: string; interims: EmployeeInterim[] }> {
    return this.http.put<{ id: string; interims: EmployeeInterim[] }>(
      `${this.baseUrl}/${id}/interims`,
      { interimEmployeeIds },
    );
  }

  /** Remet le mot de passe par défaut ; l'employé devra le changer à sa connexion. */
  resetPassword(id: string): Observable<{ id: string; temporaryPassword: string }> {
    return this.http.post<{ id: string; temporaryPassword: string }>(
      `${this.baseUrl}/${id}/reset-password`,
      {},
    );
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

  /** Photo de la fiche : PNG, JPEG ou WebP, 2 Mo maximum. */
  uploadPhoto(
    employeeId: string,
    file: File,
  ): Observable<{ id: string; photoUpdatedAt: string | null }> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http.post<{ id: string; photoUpdatedAt: string | null }>(
      `${this.baseUrl}/${employeeId}/photo`,
      formData,
    );
  }

  deletePhoto(employeeId: string): Observable<{ id: string; photoUpdatedAt: string | null }> {
    return this.http.delete<{ id: string; photoUpdatedAt: string | null }>(
      `${this.baseUrl}/${employeeId}/photo`,
    );
  }

  /** La photo se lit avec une requête authentifiée (blob). */
  photo(employeeId: string): Observable<Blob> {
    return this.http.get(`${this.baseUrl}/${employeeId}/photo`, {
      responseType: 'blob',
      params: { v: Date.now() },
    });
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
