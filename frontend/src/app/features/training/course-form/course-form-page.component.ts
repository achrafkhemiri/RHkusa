import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  Course,
  CourseAudience,
  CourseAudienceScope,
  CoursePayload,
  CourseType,
  COURSE_TYPE_LABELS,
  personName,
  TrainingApiService,
  trainingError,
  TrainingOptions,
  youtubePlaylistId,
  youtubeVideoId,
} from '../../../core/training/training-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { findDuplicate } from '../../../shared/duplicates';
import { EventAudiences } from '../../../core/leaves/leave-planning-api.service';
import { AudienceTreeComponent } from '../../leaves/calendar/audience-tree.component';

interface AudienceRow {
  scope: CourseAudienceScope;
  companyId: string | null;
  branchId: string | null;
  departmentId: string | null;
  teamId: string | null;
  userId: string | null;
}

/** Élément visé par une ligne du public du cours. */
function audienceTarget(audience: CourseAudience): string {
  return (
    audience.companyId ?? audience.branchId ?? audience.departmentId ?? audience.teamId ?? audience.userId ?? ''
  );
}

/** Lignes du ciblage arborescent, pour l'arbre (mêmes listes que les événements du calendrier). */
export function audienceLists(options: TrainingOptions): EventAudiences {
  return {
    companies: options.companies ?? [],
    branches: options.branches ?? [],
    departments: options.departments.map((item) => ({ ...item, branchId: item.branchId ?? null })),
    teams: options.teams,
    employees: options.people ?? [],
  };
}

/**
 * Éléments cochés dans l'arbre → public du cours : entreprise, branche, département, équipe ou personne
 * (compte). Un élément hors des listes (hors périmètre, compte sans fiche) garde sa portée d'origine.
 */
export function audienceRowsFor(
  ids: string[],
  options: TrainingOptions,
  previous: ReadonlyMap<string, CourseAudienceScope> = new Map(),
): AudienceRow[] {
  const scopeOf = (id: string): CourseAudienceScope | null => {
    if (options.companies?.some((item) => item.id === id)) return 'COMPANY';
    if (options.branches?.some((item) => item.id === id)) return 'BRANCH';
    if (options.departments.some((item) => item.id === id)) return 'DEPARTMENT';
    if (options.teams.some((item) => item.id === id)) return 'TEAM';
    if (options.people?.some((item) => item.id === id) || options.users.some((item) => item.id === id)) return 'USER';
    return previous.get(id) ?? null;
  };
  return [...new Set(ids)].flatMap((id) => {
    const scope = scopeOf(id);
    return scope
      ? [
          {
            scope,
            companyId: scope === 'COMPANY' ? id : null,
            branchId: scope === 'BRANCH' ? id : null,
            departmentId: scope === 'DEPARTMENT' ? id : null,
            teamId: scope === 'TEAM' ? id : null,
            userId: scope === 'USER' ? id : null,
          },
        ]
      : [];
  });
}

interface SessionRow {
  title: string;
  date: string;
  start: string;
  end: string;
  isOnline: boolean;
  location: string;
  meetingLink: string;
  capacity: number | null;
}

export interface CourseForm {
  title: string;
  code: string;
  description: string;
  courseType: CourseType;
  categoryId: string;
  /** Affiché « Demande d'accès » (rôle inchangé). */
  isMandatory: boolean;
  /** « Obligatoire » : présence obligatoire, ajoutée au calendrier des employés. */
  attendanceRequired: boolean;
  isPublished: boolean;
  selfEnrollment: boolean;
  visibility: 'PUBLIC' | 'TARGETED';
  availableFrom: string;
  availableUntil: string;
  seats: number | null;
  provider: string;
  instructorName: string;
  location: string;
  meetingLink: string;
  materialUrl: string;
  durationHours: number | null;
  durationMinutes: number | null;
  isPaid: boolean;
  budget: number | null;
  scheduledDate: string;
  scheduledTime: string;
  /** Éléments cochés dans l'arbre du ciblage (branches, départements, équipes, comptes). */
  audienceIds: string[];
  sessions: SessionRow[];
}

type Mode = 'create' | 'edit' | 'view';

export function emptyCourseForm(): CourseForm {
  return {
    title: '',
    code: '',
    description: '',
    courseType: 'ONSITE',
    categoryId: '',
    isMandatory: false,
    attendanceRequired: false,
    isPublished: true,
    selfEnrollment: true,
    visibility: 'PUBLIC',
    availableFrom: '',
    availableUntil: '',
    seats: null,
    provider: '',
    instructorName: '',
    location: '',
    meetingLink: '',
    materialUrl: '',
    durationHours: null,
    durationMinutes: null,
    isPaid: false,
    budget: null,
    scheduledDate: '',
    scheduledTime: '',
    audienceIds: [],
    sessions: [],
  };
}

const pad = (value: number) => String(value).padStart(2, '0');
const localDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const localTime = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** Champs pratiques demandés selon le type (les autres sont effacés à l'enregistrement). */
export function courseDetails(type: CourseType): { provider: boolean; location: boolean; meetingLink: boolean; video: boolean } {
  switch (type) {
    case 'ONSITE':
      return { provider: false, location: true, meetingLink: false, video: false };
    case 'ONLINE':
      return { provider: true, location: false, meetingLink: true, video: true };
    default:
      return { provider: true, location: true, meetingLink: true, video: false };
  }
}

/** Vidéo ou playlist YouTube d'un lien de support (cours en ligne suivi dans l'application). */
export function supportVideo(url: string): { videoId: string | null; playlistId: string | null } {
  const value = url.trim();
  if (!/^https?:\/\/([a-z0-9-]+\.)*(youtube\.com|youtu\.be)\//i.test(value)) {
    return { videoId: null, playlistId: null };
  }
  const playlistId = /[?&]list=/.test(value) ? youtubePlaylistId(value) : null;
  return { videoId: playlistId ? null : youtubeVideoId(value), playlistId };
}

/** Ancien cours ouvert dans le formulaire : son type parmi les trois proposés. */
export function modernType(course: Pick<Course, 'courseType' | 'location' | 'meetingLink' | 'provider'>): CourseType {
  switch (course.courseType) {
    case 'YOUTUBE':
    case 'PLAYLIST':
      return 'ONLINE';
    case 'INTERNAL':
      return course.meetingLink && !course.location ? 'ONLINE' : 'ONSITE';
    default:
      return course.courseType;
  }
}

/**
 * Page « Créer / Modifier / Consulter un cours » (comme kusa-erp) : type de cours en cartes,
 * informations générales, détails selon le type, paramètres, ciblage et sessions.
 */
@Component({
  selector: 'app-course-form-page',
  imports: [AudienceTreeComponent, DatePipe, FormsModule, RouterLink],
  templateUrl: './course-form-page.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './course-form-page.component.scss'],
})
export class CourseFormPageComponent implements OnInit {
  private readonly api = inject(TrainingApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  readonly canManage = () => this.auth.hasPermission('training.manage');
  private readonly router = inject(Router);
  private readonly categoryDialog = viewChild<ElementRef<HTMLDialogElement>>('categoryDialog');

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly typeCards: { type: CourseType; title: string; text: string; icon: string }[] = [
    {
      type: 'ONSITE',
      title: 'En présentiel',
      text: 'Formation réalisée sur place (en salle / dans les locaux).',
      icon: 'M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6M9 11h.01M15 11h.01',
    },
    {
      type: 'ONLINE',
      title: 'En ligne',
      text: 'Formation à distance via un lien de réunion ou plateforme web.',
      icon: 'M3 5h18v11H3zM8 20h8M12 16v4M10 8.5l4 2-4 2z',
    },
    {
      type: 'EXTERNAL',
      title: 'Externe',
      text: 'Formation assurée par un organisme ou prestataire externe.',
      icon: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16M11 13v2h2v-2',
    },
  ];
  /** Ligne « Détails de la formation » selon le type. */
  readonly detailsText: Partial<Record<CourseType, string>> = {
    ONSITE: 'Sur place : formateur et salle. Tous les champs sont facultatifs.',
    ONLINE: 'À distance : plateforme, lien de réunion. Un lien de support YouTube est suivi dans l’application (terminé à 80 %).',
    EXTERNAL: 'Assurée par un organisme : prestataire, formateur, lieu ou lien. Tous les champs sont facultatifs.',
  };
  readonly personName = personName;
  /** Portée des cibles du cours ouvert, pour garder celles absentes de l'arbre. */
  private previousScopes = new Map<string, CourseAudienceScope>();

  readonly mode = signal<Mode>((this.route.snapshot.data['mode'] as Mode | undefined) ?? 'create');
  readonly readOnly = computed(() => this.mode() === 'view');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly categoryError = signal('');
  readonly options = signal<TrainingOptions>({ users: [], departments: [], teams: [], categories: [] });
  readonly treeLists = computed(() => audienceLists(this.options()));
  readonly course = signal<Course | null>(null);
  form: CourseForm = emptyCourseForm();
  categoryDraft = { name: '', description: '' };

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    this.api.options().subscribe({
      next: (options) => {
        this.options.set(options);
        if (!id) {
          this.loading.set(false);
          return;
        }
        this.api.course(id).subscribe({
          next: (course) => {
            this.course.set(course);
            this.previousScopes = new Map(
              course.audiences.map((audience) => [
                audienceTarget(audience),
                audience.scope,
              ]),
            );
            this.form = this.fromCourse(course);
            this.loading.set(false);
          },
          error: (error: unknown) => {
            this.error.set(trainingError(error, 'Formation introuvable.'));
            this.loading.set(false);
          },
        });
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger les employés et les catégories.'));
        this.loading.set(false);
      },
    });
  }

  heading(): string {
    if (this.mode() === 'create') {
      return 'Créer un cours';
    }
    return this.mode() === 'edit' ? 'Modifier le cours' : (this.course()?.title ?? 'Cours');
  }

  chooseType(type: CourseType): void {
    if (this.readOnly() || this.form.courseType === type) {
      return;
    }
    this.form.courseType = type;
  }

  details() {
    return courseDetails(this.form.courseType);
  }

  /** Tarification : « Gratuit » efface le budget. */
  setPaid(paid: boolean): void {
    this.form.isPaid = paid;
    if (!paid) {
      this.form.budget = null;
    }
  }

  /** Vidéo YouTube reconnue dans le lien du support (cours en ligne). */
  previewId(): string | null {
    return this.details().video ? supportVideo(this.form.materialUrl).videoId : null;
  }

  /** Playlist YouTube reconnue dans le lien du support (cours en ligne). */
  previewPlaylist(): string | null {
    return this.details().video ? supportVideo(this.form.materialUrl).playlistId : null;
  }

  activeCategories() {
    return this.options().categories.filter((item) => item.isActive || item.id === this.form.categoryId);
  }

  categoryName(): string {
    return this.options().categories.find((item) => item.id === this.form.categoryId)?.name ?? 'Sans catégorie';
  }


  addSession(): void {
    this.form.sessions = [
      ...this.form.sessions,
      {
        title: '',
        date: this.form.scheduledDate || localDate(new Date()),
        start: '09:00',
        end: '12:00',
        isOnline: this.form.courseType === 'ONLINE',
        location: '',
        meetingLink: '',
        capacity: null,
      },
    ];
  }

  removeSession(index: number): void {
    this.form.sessions = this.form.sessions.filter((_, position) => position !== index);
  }

  // ── Nouvelle catégorie (modale) ──

  openCategory(): void {
    this.categoryDraft = { name: '', description: '' };
    this.categoryError.set('');
    this.categoryDialog()?.nativeElement.showModal();
  }

  closeCategory(): void {
    this.categoryDialog()?.nativeElement.close();
  }

  /** Catégorie qui porte déjà ce nom (règle du serveur : nom exact) : elle sera sélectionnée. */
  existingCategory() {
    return findDuplicate(this.options().categories, this.categoryDraft.name, (item) => item.name, null, (a, b) => a.trim() === b.trim());
  }

  saveCategory(): void {
    const name = this.categoryDraft.name.trim();
    if (name.length < 2) {
      this.categoryError.set('Le nom de la catégorie doit contenir au moins 2 caractères.');
      return;
    }
    const existing = this.existingCategory();
    if (existing) {
      this.form.categoryId = existing.id;
      this.closeCategory();
      return;
    }
    this.api
      .createCategory({ name, description: this.categoryDraft.description.trim() || null, isActive: true })
      .subscribe({
        next: (category) => {
          this.options.update((options) => ({ ...options, categories: [...options.categories, category] }));
          this.form.categoryId = category.id;
          this.closeCategory();
        },
        error: (error: unknown) =>
          this.categoryError.set(trainingError(error, "La catégorie n'a pas pu être créée.")),
      });
  }

  // ── Enregistrement ──

  save(): void {
    if (this.readOnly()) {
      return;
    }
    const payload = this.payload();
    if (!payload) {
      return;
    }
    const id = this.course()?.id;
    this.saving.set(true);
    this.error.set('');
    (id ? this.api.updateCourse(id, payload) : this.api.createCourse(payload)).subscribe({
      next: (course) => {
        this.saving.set(false);
        void this.router.navigate(['/training/courses'], {
          state: { flash: `« ${course.title} » a été ${id ? 'mise à jour' : 'créée'}.` },
        });
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(trainingError(error, "La formation n'a pas pu être enregistrée."));
      },
    });
  }

  /** Checks the form and builds the API payload; shows the first problem found. */
  private payload(): CoursePayload | null {
    const form = this.form;
    const fail = (message: string) => {
      this.error.set(message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return null;
    };
    if (form.title.trim().length < 2) {
      return fail('Le titre doit contenir au moins 2 caractères.');
    }
    const details = courseDetails(form.courseType);
    const { videoId, playlistId } = details.video ? supportVideo(form.materialUrl) : { videoId: null, playlistId: null };
    if (form.scheduledTime && !form.scheduledDate) {
      return fail('Renseignez la date de la formation avec son heure.');
    }
    if (form.attendanceRequired && !form.scheduledDate) {
      return fail('Une formation obligatoire doit avoir une date : elle est ajoutée au calendrier des employés.');
    }
    if (form.durationMinutes !== null && (form.durationMinutes < 0 || form.durationMinutes > 59)) {
      return fail('Les minutes de la durée vont de 0 à 59.');
    }
    if (form.isPaid && form.budget !== null && form.budget < 0) {
      return fail('Le budget ne peut pas être négatif.');
    }
    if (form.availableFrom && form.availableUntil && form.availableUntil < form.availableFrom) {
      return fail('La fin de disponibilité doit suivre son début.');
    }
    if (form.visibility === 'TARGETED') {
      if (form.audienceIds.length === 0) {
        return fail('Cochez au moins une branche, un département, une équipe ou une personne pour un cours ciblé.');
      }
    }
    const sessions = [];
    for (const session of form.sessions) {
      const startAt = new Date(`${session.date}T${session.start}`);
      const endAt = new Date(`${session.date}T${session.end}`);
      if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt <= startAt) {
        return fail('Chaque session doit avoir une date et une heure de fin après l’heure de début.');
      }
      sessions.push({
        title: session.title.trim() || null,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        isOnline: session.isOnline,
        location: session.isOnline ? null : session.location.trim() || null,
        meetingLink: session.isOnline ? session.meetingLink.trim() || null : null,
        capacity: session.capacity || null,
      });
    }
    const text = (value: string) => value.trim() || null;
    return {
      title: form.title.trim(),
      description: text(form.description),
      courseType: form.courseType,
      youtubeVideoId: videoId,
      playlistId,
      categoryId: form.categoryId || null,
      isMandatory: form.isMandatory,
      attendanceRequired: form.attendanceRequired,
      isPublished: form.isPublished,
      selfEnrollment: form.selfEnrollment,
      visibility: form.visibility,
      availableFrom: form.availableFrom || null,
      availableUntil: form.availableUntil || null,
      seats: form.seats || null,
      provider: details.provider ? text(form.provider) : null,
      instructorName: text(form.instructorName),
      location: details.location ? text(form.location) : null,
      meetingLink: details.meetingLink ? text(form.meetingLink) : null,
      materialUrl: text(form.materialUrl),
      durationHours: form.durationHours || null,
      durationMinutes: form.durationMinutes || null,
      isPaid: form.isPaid,
      budget: form.isPaid ? (form.budget ?? null) : null,
      scheduledDate: form.scheduledDate || null,
      scheduledTime: form.scheduledDate ? form.scheduledTime || null : null,
      audiences:
        form.visibility === 'TARGETED' ? audienceRowsFor(form.audienceIds, this.options(), this.previousScopes) : [],
      sessions,
    };
  }

  private fromCourse(course: Course): CourseForm {
    return {
      title: course.title,
      code: course.code ?? '',
      description: course.description ?? '',
      // Anciens types : ouverts comme l'un des trois types proposés.
      courseType: modernType(course),
      categoryId: course.category?.id ?? '',
      isMandatory: course.isMandatory,
      attendanceRequired: course.attendanceRequired === true,
      isPublished: course.isPublished,
      selfEnrollment: course.selfEnrollment === true,
      visibility: course.visibility,
      availableFrom: course.availableFrom?.slice(0, 10) ?? '',
      availableUntil: course.availableUntil?.slice(0, 10) ?? '',
      seats: course.seats ?? null,
      provider: course.provider ?? '',
      instructorName: course.instructorName ?? '',
      location: course.location ?? '',
      meetingLink: course.meetingLink ?? '',
      // Ancienne vidéo ou playlist : son lien devient le lien du support (toujours suivi).
      materialUrl:
        course.materialUrl ||
        (course.playlistId
          ? `https://www.youtube.com/playlist?list=${course.playlistId}`
          : course.youtubeVideoId
            ? `https://www.youtube.com/watch?v=${course.youtubeVideoId}`
            : ''),
      durationHours: course.durationHours ?? null,
      durationMinutes: course.durationMinutes ?? null,
      isPaid: course.isPaid ?? (course.budget ?? 0) > 0,
      budget: course.budget ?? null,
      scheduledDate: course.scheduledDate?.slice(0, 10) ?? '',
      scheduledTime: course.scheduledTime ?? '',
      audienceIds: course.audiences
        .map(audienceTarget)
        .filter(Boolean),
      sessions: course.sessions.map((session) => {
        const start = new Date(session.startAt);
        const end = new Date(session.endAt);
        return {
          title: session.title ?? '',
          date: localDate(start),
          start: localTime(start),
          end: localTime(end),
          isOnline: session.isOnline,
          location: session.location ?? '',
          meetingLink: session.meetingLink ?? '',
          capacity: session.capacity ?? null,
        };
      }),
    };
  }
}
