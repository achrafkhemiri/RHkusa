import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { API_URL } from '../api';

export type CourseType = 'INTERNAL' | 'YOUTUBE' | 'PLAYLIST';
export type CourseVisibility = 'PUBLIC' | 'TARGETED';
export type CourseAudienceScope = 'DEPARTMENT' | 'TEAM' | 'USER';
export type EnrollmentStatus = 'ENROLLED' | 'COMPLETED' | 'CANCELLED';
export type EnrollmentSource = 'MANUAL' | 'MANDATORY' | 'REQUEST_APPROVED';
export type CourseRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export const COURSE_TYPE_LABELS: Record<CourseType, string> = {
  INTERNAL: 'Interne',
  YOUTUBE: 'Vidéo YouTube',
  PLAYLIST: 'Playlist YouTube',
};

export const ENROLLMENT_STATUS_LABELS: Record<EnrollmentStatus, string> = {
  ENROLLED: 'Inscrit',
  COMPLETED: 'Terminé',
  CANCELLED: 'Annulé',
};

export const ENROLLMENT_SOURCE_LABELS: Record<EnrollmentSource, string> = {
  MANUAL: 'Inscription RH',
  MANDATORY: 'Obligatoire',
  REQUEST_APPROVED: 'Demande approuvée',
};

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
  departmentId?: string | null;
  teamId?: string | null;
  userId?: string | null;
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
  budget?: number | null;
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
  | 'isArchived'
  | 'archivedReason'
  | 'seatsLeft'
  | 'category'
  | 'enrolledCount'
  | 'myEnrollment'
  | 'hasPendingRequest'
  | 'createdAt'
  | 'audiences'
> & {
  categoryId?: string | null;
  audiences: Pick<CourseAudience, 'scope' | 'departmentId' | 'teamId' | 'userId'>[];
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

export interface TrainingOptions {
  users: Person[];
  departments: { id: string; name: string }[];
  teams: { id: string; name: string; departmentId: string }[];
  categories: CourseCategory[];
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

  courses(archived = false): Observable<Course[]> {
    const params = archived ? new HttpParams().set('archived', 'true') : undefined;
    return this.http.get<Course[]>(`${this.baseUrl}/courses`, { params });
  }

  createCourse(payload: CoursePayload): Observable<Course> {
    return this.http.post<Course>(`${this.baseUrl}/courses`, payload);
  }

  updateCourse(id: string, payload: CoursePayload): Observable<Course> {
    return this.http.patch<Course>(`${this.baseUrl}/courses/${id}`, payload);
  }

  archiveCourse(id: string, reason: string): Observable<Course> {
    return this.http.post<Course>(`${this.baseUrl}/courses/${id}/archive`, { reason });
  }

  restoreCourse(id: string): Observable<Course> {
    return this.http.post<Course>(`${this.baseUrl}/courses/${id}/restore`, {});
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
  }): Observable<CourseRequest> {
    return this.http.post<CourseRequest>(`${this.baseUrl}/requests`, payload);
  }

  cancelRequest(id: string): Observable<CourseRequest> {
    return this.http.post<CourseRequest>(`${this.baseUrl}/requests/${id}/cancel`, {});
  }

  decideRequest(id: string, action: 'APPROVE' | 'REJECT', comment?: string): Observable<CourseRequest> {
    return this.http.patch<CourseRequest>(`${this.baseUrl}/requests/${id}/decision`, { action, comment });
  }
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
