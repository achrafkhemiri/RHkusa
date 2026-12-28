import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

/** ONSITE, ONLINE, EXTERNAL : types proposés ; INTERNAL, YOUTUBE, PLAYLIST : anciens cours. */
export type CourseType = 'ONSITE' | 'ONLINE' | 'EXTERNAL' | 'INTERNAL' | 'YOUTUBE' | 'PLAYLIST';
export type CourseVisibility = 'PUBLIC' | 'TARGETED';
export type CourseAudienceScope = 'COMPANY' | 'BRANCH' | 'DEPARTMENT' | 'TEAM' | 'USER';
export type EnrollmentStatus = 'ENROLLED' | 'COMPLETED' | 'CANCELLED';
export type EnrollmentSource = 'MANUAL' | 'MANDATORY' | 'REQUEST_APPROVED' | 'SELF';
export type CourseRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export const COURSE_TYPE_LABELS: Record<CourseType, string> = {
  ONSITE: 'En présentiel',
  ONLINE: 'En ligne',
  EXTERNAL: 'Externe',
  INTERNAL: 'Interne',
  YOUTUBE: 'Vidéo YouTube',
  PLAYLIST: 'Playlist YouTube',
};

/** Types proposés à la création d'un cours. */
export const CREATABLE_COURSE_TYPES: CourseType[] = ['ONSITE', 'ONLINE', 'EXTERNAL'];

/** Types d'une liste de cours, pour les filtres : les trois types proposés, puis les anciens présents. */
export function courseTypesOf(courses: { courseType: CourseType }[]): CourseType[] {
  const present = new Set(courses.map((course) => course.courseType));
  return (Object.keys(COURSE_TYPE_LABELS) as CourseType[]).filter(
    (type) => CREATABLE_COURSE_TYPES.includes(type) || present.has(type),
  );
}

/** Cours suivi en vidéo dans l'application (progression enregistrée) : vidéo ou playlist YouTube. */
export function hasVideo(course: {
  courseType: CourseType;
  youtubeVideoId?: string | null;
  playlistId?: string | null;
}): boolean {
  return !!course.youtubeVideoId || !!course.playlistId || course.courseType === 'YOUTUBE' || course.courseType === 'PLAYLIST';
}

/** « 2 h 30 », « 45 min » ; vide sans durée. */
export function durationText(hours?: number | null, minutes?: number | null): string {
  const h = hours ?? 0;
  const m = minutes ?? 0;
  if (!h && !m) return '';
  if (!h) return `${m} min`;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

/** « 12/01/2027 à 09:30 » ; vide sans date. */
export function slotText(date?: string | null, time?: string | null): string {
  if (!date) return '';
  const [year, month, day] = date.slice(0, 10).split('-');
  return `${day}/${month}/${year}${time ? ` à ${time}` : ''}`;
}

export const ENROLLMENT_STATUS_LABELS: Record<EnrollmentStatus, string> = {
  ENROLLED: 'Inscrit',
  COMPLETED: 'Terminé',
  CANCELLED: 'Annulé',
};

export const ENROLLMENT_SOURCE_LABELS: Record<EnrollmentSource, string> = {
  MANUAL: 'Inscription RH',
  MANDATORY: 'Obligatoire',
  REQUEST_APPROVED: 'Demande approuvée',
  SELF: 'Inscription libre',
};

/** Motifs d'archivage proposés (identiques à la liste du backend). */
export const ARCHIVE_REASONS = [
  'Formation obsolète',
  'Remplacée par une autre formation',
  'Prestataire ou formateur indisponible',
  'Budget non reconduit',
  'Participation insuffisante',
  'Autre',
] as const;
export type ArchiveReason = (typeof ARCHIVE_REASONS)[number];

export const REQUEST_STATUS_LABELS: Record<CourseRequestStatus, string> = {
  PENDING: 'En attente',
  APPROVED: 'Approuvée',
  REJECTED: 'Refusée',
  CANCELLED: 'Annulée',
};

/** Share of the video to watch before the course counts as completed. */
export const COMPLETION_PERCENT = 80;

export interface Person {
  id: string;
  email: string;
  employee?: { firstName: string; lastName: string; employeeNumber: string } | null;
}

export function personName(person?: Person | null): string {
  if (!person) {
    return '—';
  }
  return person.employee ? `${person.employee.firstName} ${person.employee.lastName}` : person.email;
}

export interface CourseCategory {
  id: string;
  name: string;
  description?: string | null;
  isActive: boolean;
}

export interface CourseAudience {
  id?: string;
  scope: CourseAudienceScope;
  companyId?: string | null;
  branchId?: string | null;
  departmentId?: string | null;
  teamId?: string | null;
  userId?: string | null;
  company?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
  department?: { id: string; name: string } | null;
  team?: { id: string; name: string } | null;
  user?: Person | null;
}

export interface CourseSession {
  id?: string;
  title?: string | null;
  startAt: string;
  endAt: string;
  location?: string | null;
  isOnline: boolean;
  meetingLink?: string | null;
  capacity?: number | null;
}

export interface Course {
  id: string;
  title: string;
  code?: string | null;
  description?: string | null;
  courseType: CourseType;
  youtubeVideoId?: string | null;
  playlistId?: string | null;
  isMandatory: boolean;
  isPublished: boolean;
  isArchived: boolean;
  archivedReason?: string | null;
  archivedComment?: string | null;
  archivedAt?: string | null;
  archivedBy?: Person | null;
  restoredAt?: string | null;
  restoreComment?: string | null;
  /** Vrai : bouton « S'inscrire » dans le catalogue ; sinon l'employé fait une demande. */
  selfEnrollment?: boolean | null;
  visibility: CourseVisibility;
  availableFrom?: string | null;
  availableUntil?: string | null;
  seats?: number | null;
  seatsLeft?: number | null;
  provider?: string | null;
  instructorName?: string | null;
  location?: string | null;
  meetingLink?: string | null;
  materialUrl?: string | null;
  durationHours?: number | null;
  durationMinutes?: number | null;
  /** Tarification : faux = gratuit ; vide = non précisé (anciens cours). */
  isPaid?: boolean | null;
  budget?: number | null;
  /** Date (AAAA-MM-JJ…) et heure « HH:mm » de la formation. */
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  /** Présence obligatoire : employés prévenus, formation ajoutée à leur calendrier. */
  attendanceRequired?: boolean | null;
  category?: { id: string; name: string } | null;
  audiences: CourseAudience[];
  sessions: CourseSession[];
  enrolledCount: number;
  myEnrollment?: { id: string; status: EnrollmentStatus; watchedPercent: number } | null;
  hasPendingRequest: boolean;
  createdAt: string;
}

export type CoursePayload = Omit<
  Course,
  | 'id'
  | 'code'
  | 'isArchived'
  | 'archivedReason'
  | 'archivedComment'
  | 'archivedAt'
  | 'archivedBy'
  | 'restoredAt'
  | 'restoreComment'
  | 'seatsLeft'
  | 'category'
  | 'enrolledCount'
  | 'myEnrollment'
  | 'hasPendingRequest'
  | 'createdAt'
  | 'audiences'
  | 'scheduledDate'
> & {
  scheduledDate?: string | null;
  categoryId?: string | null;
  audiences: Pick<CourseAudience, 'scope' | 'companyId' | 'branchId' | 'departmentId' | 'teamId' | 'userId'>[];
};

export interface Enrollment {
  id: string;
  status: EnrollmentStatus;
  source: EnrollmentSource;
  watchedPercent: number;
  enrolledAt: string;
  completedAt?: string | null;
  user: Person;
  course: {
    id: string;
    title: string;
    courseType: CourseType;
    youtubeVideoId?: string | null;
    playlistId?: string | null;
    isArchived: boolean;
    location?: string | null;
    meetingLink?: string | null;
    materialUrl?: string | null;
    category?: { name: string } | null;
    sessions: CourseSession[];
  };
}

export interface CourseRequest {
  id: string;
  status: CourseRequestStatus;
  justification?: string | null;
  isCustomRequest: boolean;
  customCourseTitle?: string | null;
  customCourseDescription?: string | null;
  /** Hors catalogue, saisi par l'employé : organisme ou plateforme, lien, montant estimé (TND). */
  provider?: string | null;
  providerUrl?: string | null;
  requestedAmount?: number | null;
  /** Hors catalogue : date, heure et lieu (ou lien de réunion) souhaités. */
  preferredDate?: string | null;
  preferredTime?: string | null;
  preferredPlace?: string | null;
  /** Événement ajouté au calendrier à l'approbation. */
  calendarEventId?: string | null;
  /** Saisi par le RH à l'approbation finale d'une demande hors catalogue. */
  isPaid?: boolean | null;
  paidAmount?: number | null;
  /** Motif de la décision ; pour un hors catalogue approuvé : informations d'accès. */
  reviewComment?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  course?: { id: string; title: string; courseType: CourseType } | null;
  requester: Person;
  reviewer?: Person | null;
  /** Étape en attente (Configuration › Workflows), ex. « Chef d’équipe ». */
  currentStepLabel?: string | null;
  /** Vrai si c'est à l'utilisateur connecté de décider. */
  canDecide?: boolean;
  /** Vrai si l'étape en cours est la dernière du circuit. */
  isFinalStep?: boolean;
  /** Circuit de validation (Configuration › Workflows). */
  approvalSteps?: RequestApprovalStep[];
  /** Suivi RH d'un hors catalogue approuvé ; null = en cours. */
  followUpStatus?: FollowUpStatus | null;
  followUpNote?: string | null;
  followUpAt?: string | null;
}

export type FollowUpStatus = 'IN_PROGRESS' | 'COMPLETED' | 'ABANDONED';

export const FOLLOW_UP_LABELS: Record<FollowUpStatus, string> = {
  IN_PROGRESS: 'En cours',
  COMPLETED: 'Terminée',
  ABANDONED: 'Abandonnée',
};

/** Suivi d'un hors catalogue approuvé (« En cours » par défaut) ; null sinon. */
export function followUpOf(request: CourseRequest): FollowUpStatus | null {
  if (!request.isCustomRequest || request.status !== 'APPROVED') {
    return null;
  }
  return request.followUpStatus ?? 'IN_PROGRESS';
}

export interface ExternalTrainings {
  stats: {
    pending: number;
    inProgress: number;
    completed: number;
    abandoned: number;
    paidCount: number;
    freeCount: number;
    /** Somme des montants payés, en TND. */
    totalSpent: number;
  };
  requests: CourseRequest[];
}

export interface RequestApprovalStep {
  role: 'TEAM_LEAD' | 'MANAGER' | 'BRANCH_DIRECTOR' | 'HR' | 'ROLE' | 'ADMIN';
  /** Nom du rôle au moment de la demande (ex. « Manager »). */
  roleName?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SKIPPED';
  decidedAt?: string | null;
  note?: string | null;
}

export const APPROVAL_ROLE_LABELS: Record<RequestApprovalStep['role'], string> = {
  TEAM_LEAD: 'Chef d’équipe',
  MANAGER: 'Chef de département',
  BRANCH_DIRECTOR: 'Directeur de branche',
  HR: 'Ressources humaines',
  ROLE: 'Rôle',
  ADMIN: 'Administrateur',
};

export const APPROVAL_STEP_LABELS: Record<RequestApprovalStep['status'], string> = {
  PENDING: 'En attente',
  APPROVED: 'Validée',
  REJECTED: 'Refusée',
  SKIPPED: 'Sans objet',
};

export interface RequestDecision {
  action: 'APPROVE' | 'REJECT';
  comment?: string;
  isPaid?: boolean;
  paidAmount?: number;
}

export interface ManagerOverview {
  mode: 'manage';
  stats: {
    totalCourses: number;
    publishedCourses: number;
    mandatoryCourses: number;
    totalEnrollments: number;
    completedEnrollments: number;
    completionRate: number;
    pendingRequests: number;
    enrollmentRate: number;
  };
  pendingRequests: CourseRequest[];
  topCourses: { id: string; title: string; courseType: CourseType; enrolledCount: number; category?: { name: string } | null }[];
  recentCourses: { id: string; title: string; courseType: CourseType; isMandatory: boolean; isPublished: boolean; createdAt: string; category?: { name: string } | null }[];
  upcomingSessions: (CourseSession & { course: { id: string; title: string } })[];
  alerts: {
    pendingRequests: number;
    mandatoryWithoutEnrollment: { id: string; title: string }[];
    publishedThisWeek: number;
  };
}

export interface PersonalOverview {
  mode: 'personal';
  stats: {
    availableCourses: number;
    activeEnrollments: number;
    completedEnrollments: number;
    pendingRequests: number;
  };
  inProgress: { id: string; watchedPercent: number; course: { id: string; title: string; courseType: CourseType } }[];
  mandatoryToFollow: { id: string; title: string }[];
  upcomingSessions: (CourseSession & { course: { id: string; title: string } })[];
}

/** « Mon équipe » : ce que voit un chef d'équipe ou un manager de département. */
export interface TeamMemberEnrollment {
  id: string;
  status: EnrollmentStatus;
  source: EnrollmentSource;
  watchedPercent: number;
  enrolledAt: string;
  completedAt?: string | null;
  course: {
    id: string;
    title: string;
    courseType: CourseType;
    youtubeVideoId?: string | null;
    playlistId?: string | null;
    isMandatory: boolean;
  };
}

export interface TeamMember {
  id: string;
  userId: string;
  firstName: string;
  lastName: string;
  employeeNumber: string;
  team: string | null;
  department: string | null;
  stats: { total: number; inProgress: number; completed: number; completionRate: number };
  mandatoryMissing: { id: string; title: string }[];
  enrollments: TeamMemberEnrollment[];
}

export interface TeamTraining {
  isLead: boolean;
  teams: string[];
  departments: string[];
  pendingToValidate: number;
  members: TeamMember[];
}

export interface TrainingOptions {
  users: Person[];
  /** Ciblage hiérarchique : entreprises > branches > départements > équipes > personnes (id = compte). */
  companies?: { id: string; name: string }[];
  branches?: { id: string; name: string; companyId?: string | null }[];
  departments: { id: string; name: string; branchId?: string | null; companyId?: string | null }[];
  teams: { id: string; name: string; departmentId: string }[];
  people?: {
    id: string;
    employeeNumber: string;
    name: string;
    group: string | null;
    companyId?: string | null;
    branchId: string | null;
    departmentId: string | null;
    teamId: string | null;
  }[];
  categories: CourseCategory[];
}

/** What the employee can do with a catalog course, as shown on its card. */
export type CatalogState = 'enrolled' | 'completed' | 'pending' | 'full' | 'soon' | 'closed' | 'self' | 'request';

/** Décide le bouton d'une carte du catalogue (mêmes règles que le backend). */
export function catalogState(course: Course, today = new Date().toISOString().slice(0, 10)): CatalogState {
  const enrollment = course.myEnrollment;
  if (enrollment && enrollment.status !== 'CANCELLED') {
    return enrollment.status === 'COMPLETED' ? 'completed' : 'enrolled';
  }
  if (course.hasPendingRequest) {
    return 'pending';
  }
  if (course.availableFrom && course.availableFrom.slice(0, 10) > today) {
    return 'soon';
  }
  if (course.availableUntil && course.availableUntil.slice(0, 10) < today) {
    return 'closed';
  }
  if (course.seatsLeft === 0) {
    return 'full';
  }
  return course.selfEnrollment ? 'self' : 'request';
}

/** Reads a YouTube video id from an id or any usual YouTube URL. */
export function youtubeVideoId(input: string): string | null {
  const value = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) {
    return value;
  }
  const match = value.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/);
  return match ? match[1] : null;
}

/** Reads a YouTube playlist id from an id or a URL with `list=`. */
export function youtubePlaylistId(input: string): string | null {
  const value = input.trim();
  const match = value.match(/[?&]list=([A-Za-z0-9_-]{10,64})/);
  if (match) {
    return match[1];
  }
  return /^[A-Za-z0-9_-]{10,64}$/.test(value) ? value : null;
}

@Injectable({ providedIn: 'root' })
export class TrainingApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${API_URL}/training`;

  overview(): Observable<ManagerOverview | PersonalOverview> {
    return this.http.get<ManagerOverview | PersonalOverview>(`${this.baseUrl}/overview`);
  }

  options(): Observable<TrainingOptions> {
    return this.http.get<TrainingOptions>(`${this.baseUrl}/options`);
  }

  categories(): Observable<CourseCategory[]> {
    return this.http.get<CourseCategory[]>(`${this.baseUrl}/categories`);
  }

  createCategory(payload: Pick<CourseCategory, 'name' | 'description' | 'isActive'>): Observable<CourseCategory> {
    return this.http.post<CourseCategory>(`${this.baseUrl}/categories`, payload);
  }

  updateCategory(id: string, payload: Pick<CourseCategory, 'name' | 'description' | 'isActive'>): Observable<CourseCategory> {
    return this.http.patch<CourseCategory>(`${this.baseUrl}/categories/${id}`, payload);
  }

  deleteCategory(id: string): Observable<{ id: string }> {
    return this.http.delete<{ id: string }>(`${this.baseUrl}/categories/${id}`);
  }

  courses(archived = false): Observable<Course[]> {
    const params = archived ? new HttpParams().set('archived', 'true') : undefined;
    return this.http.get<Course[]>(`${this.baseUrl}/courses`, { params });
  }

  course(id: string): Observable<Course> {
    return this.http.get<Course>(`${this.baseUrl}/courses/${id}`);
  }

  deleteCourse(id: string): Observable<{ id: string }> {
    return this.http.delete<{ id: string }>(`${this.baseUrl}/courses/${id}`);
  }

  /** « S'inscrire » depuis le catalogue (formation en inscription libre). */
  selfEnroll(courseId: string): Observable<Pick<Enrollment, 'id' | 'status'>> {
    return this.http.post<Pick<Enrollment, 'id' | 'status'>>(`${this.baseUrl}/courses/${courseId}/self-enroll`, {});
  }

  team(): Observable<TeamTraining> {
    return this.http.get<TeamTraining>(`${this.baseUrl}/team`);
  }

  createCourse(payload: CoursePayload): Observable<Course> {
    return this.http.post<Course>(`${this.baseUrl}/courses`, payload);
  }

  updateCourse(id: string, payload: CoursePayload): Observable<Course> {
    return this.http.patch<Course>(`${this.baseUrl}/courses/${id}`, payload);
  }

  archiveCourse(id: string, reason: ArchiveReason, comment?: string): Observable<Course> {
    return this.http.post<Course>(`${this.baseUrl}/courses/${id}/archive`, { reason, comment });
  }

  restoreCourse(id: string, comment?: string): Observable<Course> {
    return this.http.post<Course>(`${this.baseUrl}/courses/${id}/restore`, { comment });
  }

  enrollUsers(courseId: string, userIds: string[]): Observable<{ enrolled: number; alreadyEnrolled: number }> {
    return this.http.post<{ enrolled: number; alreadyEnrolled: number }>(
      `${this.baseUrl}/courses/${courseId}/enrollments`,
      { userIds },
    );
  }

  enrollAudience(courseId: string): Observable<{ enrolled: number; alreadyEnrolled: number }> {
    return this.http.post<{ enrolled: number; alreadyEnrolled: number }>(
      `${this.baseUrl}/courses/${courseId}/enroll-audience`,
      {},
    );
  }

  enrollments(scope: 'mine' | 'all'): Observable<Enrollment[]> {
    return this.http.get<Enrollment[]>(`${this.baseUrl}/enrollments`, {
      params: new HttpParams().set('scope', scope),
    });
  }

  updateEnrollmentStatus(id: string, status: EnrollmentStatus): Observable<Enrollment> {
    return this.http.patch<Enrollment>(`${this.baseUrl}/enrollments/${id}/status`, { status });
  }

  updateProgress(id: string, watchedPercent: number): Observable<Pick<Enrollment, 'id' | 'status' | 'watchedPercent'>> {
    return this.http.patch<Pick<Enrollment, 'id' | 'status' | 'watchedPercent'>>(
      `${this.baseUrl}/enrollments/${id}/progress`,
      { watchedPercent },
    );
  }

  requests(scope: 'mine' | 'pending'): Observable<CourseRequest[]> {
    return this.http.get<CourseRequest[]>(`${this.baseUrl}/requests`, {
      params: new HttpParams().set('scope', scope),
    });
  }

  history(): Observable<CourseRequest[]> {
    return this.http.get<CourseRequest[]>(`${this.baseUrl}/requests/history`);
  }

  createRequest(payload: {
    courseId?: string;
    justification?: string;
    customCourseTitle?: string;
    customCourseDescription?: string;
    provider?: string;
    providerUrl?: string;
    requestedAmount?: number;
    preferredDate?: string;
    preferredTime?: string;
    preferredPlace?: string;
  }): Observable<CourseRequest> {
    return this.http.post<CourseRequest>(`${this.baseUrl}/requests`, payload);
  }

  cancelRequest(id: string): Observable<CourseRequest> {
    return this.http.post<CourseRequest>(`${this.baseUrl}/requests/${id}/cancel`, {});
  }

  decideRequest(id: string, decision: RequestDecision): Observable<CourseRequest> {
    return this.http.patch<CourseRequest>(`${this.baseUrl}/requests/${id}/decision`, decision);
  }

  /** « Hors catalogue » (RH) : demandes, suivi et budget. */
  external(): Observable<ExternalTrainings> {
    return this.http.get<ExternalTrainings>(`${this.baseUrl}/external`);
  }

  updateFollowUp(id: string, status: FollowUpStatus, note?: string): Observable<CourseRequest> {
    return this.http.patch<CourseRequest>(`${this.baseUrl}/requests/${id}/follow-up`, { status, note });
  }
}

/** « 1 250,5 TND » ; « Gratuite » sans montant. */
export function tndLabel(amount: number | null | undefined): string {
  if (!amount) {
    return 'Gratuite';
  }
  return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(amount)} TND`;
}

/** Coût d'une demande hors catalogue approuvée : « Payante · 250 TND », « Gratuite », sinon « — ». */
export function requestCost(request: CourseRequest): string {
  if (!request.isCustomRequest || request.status !== 'APPROVED' || request.isPaid == null) {
    return '—';
  }
  return request.isPaid ? `Payante · ${tndLabel(request.paidAmount)}` : 'Gratuite';
}

/** French message for a failed call; falls back to the given text. */
export function trainingError(error: unknown, fallback: string): string {
  const status = (error as { status?: number })?.status;
  const message = (error as { error?: { message?: string | string[] } })?.error?.message;
  const text = Array.isArray(message) ? message[0] : message;
  const known: Record<string, string> = {
    'A YouTube course needs a video': 'Indiquez la vidéo YouTube.',
    'A playlist course needs a playlist': 'Indiquez la playlist YouTube.',
    'A targeted course needs at least one audience': 'Ajoutez au moins un public pour une formation ciblée.',
    'A course with this code already exists': 'Une formation porte déjà ce code.',
    'A category with this name already exists': 'Une catégorie porte déjà ce nom.',
    'You are already enrolled in this course': 'Vous êtes déjà inscrit à cette formation.',
    'You already have a pending request for this course': 'Vous avez déjà une demande en attente pour cette formation.',
    'You cannot decide on your own request': 'Vous ne pouvez pas traiter votre propre demande.',
    'This request has already been handled': 'Cette demande a déjà été traitée.',
    'The course is archived': 'La formation est archivée.',
    'Only mandatory courses enroll their whole audience': 'Seules les formations obligatoires inscrivent tout leur public.',
    'A session must end after it starts': 'Une session doit se terminer après son début.',
    'The availability end must follow its start': 'La fin de disponibilité doit suivre son début.',
    'This course needs an approved request': 'Cette formation demande une validation : faites une demande d’inscription.',
    'Add the access details for the employee in the reason':
      'Renseignez le motif : les informations d’accès que l’employé recevra.',
    'Say whether the training is paid or free': 'Indiquez si la formation est payante ou gratuite.',
    'Enter the amount paid for the training': 'Indiquez le montant payé pour la formation.',
    'Only approved off-catalogue requests are followed up':
      'Seules les formations hors catalogue approuvées ont un suivi.',
    'providerUrl must be a URL address': 'Le lien de la formation n’est pas valide (ex. https://…).',
    'This course is not open yet': 'Cette formation n’est pas encore ouverte.',
    'This course is no longer available': 'Cette formation n’est plus disponible.',
    'Course not found in your catalog': 'Cette formation ne fait pas partie de votre catalogue.',
    'This course has enrollments or requests; archive it instead':
      'Cette formation a des inscriptions ou des demandes : archivez-la plutôt que de la supprimer.',
    'This category is used by courses; deactivate it instead':
      'Des formations utilisent cette catégorie : désactivez-la plutôt que de la supprimer.',
    'Explain the reason in the comment': 'Précisez le motif « Autre » dans le commentaire.',
    'The course is already archived': 'La formation est déjà archivée.',
    'The course is not archived': 'La formation n’est pas archivée.',
    'Category not found or inactive': 'La catégorie choisie n’existe pas ou est désactivée.',
  };
  if (text && known[text]) {
    return known[text];
  }
  if (text?.startsWith('Not enough seats')) {
    return 'Il ne reste pas assez de places pour cette formation.';
  }
  if (text?.includes('seats cannot be lower')) {
    return 'Le nombre de places ne peut pas être inférieur au nombre d’inscrits.';
  }
  if (status === 403) {
    return "Vous n'avez pas le droit d'effectuer cette action.";
  }
  return fallback;
}
