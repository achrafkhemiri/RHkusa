import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  Course,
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

interface AudienceRow {
  scope: CourseAudienceScope;
  targetId: string;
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
  video: string;
  categoryId: string;
  isMandatory: boolean;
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
  budget: number | null;
  audiences: AudienceRow[];
  sessions: SessionRow[];
}

type Mode = 'create' | 'edit' | 'view';

export function emptyCourseForm(): CourseForm {
  return {
    title: '',
    code: '',
    description: '',
    courseType: 'YOUTUBE',
    video: '',
    categoryId: '',
    isMandatory: false,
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
    budget: null,
    audiences: [],
    sessions: [],
  };
}

const pad = (value: number) => String(value).padStart(2, '0');
const localDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const localTime = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

/**
 * Page « Créer / Modifier / Consulter un cours » (comme kusa-erp) : type de cours en cartes,
 * informations générales, détails selon le type, paramètres, ciblage et sessions.
 */
@Component({
  selector: 'app-course-form-page',
  imports: [DatePipe, FormsModule, RouterLink],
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
      type: 'YOUTUBE',
      title: 'Vidéo YouTube',
      text: 'Une vidéo à regarder. Terminée à 80 % de visionnage.',
      icon: 'M2 8a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4zM10 9l5 3-5 3z',
    },
    {
      type: 'PLAYLIST',
      title: 'Playlist YouTube',
      text: 'Une série de vidéos suivie dans l’ordre.',
      icon: 'M3 6h13M3 10h13M3 14h8M16 14l5 3-5 3z',
    },
    {
      type: 'INTERNAL',
      title: 'Formation interne',
      text: 'En salle ou en ligne, avec formateur et sessions.',
      icon: 'M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2zM8 7h6M8 11h6',
    },
  ];
  readonly scopeLabels: Record<CourseAudienceScope, string> = {
    DEPARTMENT: 'Département',
    TEAM: 'Équipe',
    USER: 'Utilisateur',
  };
  readonly scopes = Object.keys(this.scopeLabels) as CourseAudienceScope[];
  readonly personName = personName;

  readonly mode = signal<Mode>((this.route.snapshot.data['mode'] as Mode | undefined) ?? 'create');
  readonly readOnly = computed(() => this.mode() === 'view');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly categoryError = signal('');
  readonly options = signal<TrainingOptions>({ users: [], departments: [], teams: [], categories: [] });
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
    this.form.video = '';
  }

  /** Miniature de la vidéo saisie, pour vérifier le lien. */
  previewId(): string | null {
    return this.form.courseType === 'YOUTUBE' ? youtubeVideoId(this.form.video) : null;
  }

  activeCategories() {
    return this.options().categories.filter((item) => item.isActive || item.id === this.form.categoryId);
  }

  categoryName(): string {
    return this.options().categories.find((item) => item.id === this.form.categoryId)?.name ?? 'Sans catégorie';
  }

  targetsFor(scope: CourseAudienceScope): { id: string; label: string }[] {
    const options = this.options();
    if (scope === 'DEPARTMENT') {
      return options.departments.map((item) => ({ id: item.id, label: item.name }));
    }
    if (scope === 'TEAM') {
      return options.teams.map((item) => ({ id: item.id, label: item.name }));
    }
    return options.users.map((item) => ({ id: item.id, label: `${personName(item)} (${item.email})` }));
  }

  targetLabel(audience: AudienceRow): string {
    return this.targetsFor(audience.scope).find((item) => item.id === audience.targetId)?.label ?? '—';
  }

  addAudience(): void {
    this.form.audiences = [...this.form.audiences, { scope: 'DEPARTMENT', targetId: '' }];
  }

  removeAudience(index: number): void {
    this.form.audiences = this.form.audiences.filter((_, position) => position !== index);
  }

  addSession(): void {
    this.form.sessions = [
      ...this.form.sessions,
      {
        title: '',
        date: localDate(new Date()),
        start: '09:00',
        end: '12:00',
        isOnline: false,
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
    let videoId: string | null = null;
    let playlistId: string | null = null;
    if (form.courseType === 'YOUTUBE') {
      videoId = youtubeVideoId(form.video);
      if (!videoId) {
        return fail('Collez le lien ou l’identifiant d’une vidéo YouTube.');
      }
    }
    if (form.courseType === 'PLAYLIST') {
      playlistId = youtubePlaylistId(form.video);
      if (!playlistId) {
        return fail('Collez le lien d’une playlist YouTube (il contient « list= »).');
      }
    }
    if (form.availableFrom && form.availableUntil && form.availableUntil < form.availableFrom) {
      return fail('La fin de disponibilité doit suivre son début.');
    }
    if (form.visibility === 'TARGETED') {
      if (form.audiences.length === 0) {
        return fail('Ajoutez au moins une cible pour un cours ciblé.');
      }
      if (form.audiences.some((audience) => !audience.targetId)) {
        return fail('Choisissez chaque cible, ou retirez la ligne vide.');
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
    const internal = form.courseType === 'INTERNAL';
    return {
      title: form.title.trim(),
      description: text(form.description),
      courseType: form.courseType,
      youtubeVideoId: videoId,
      playlistId,
      categoryId: form.categoryId || null,
      isMandatory: form.isMandatory,
      isPublished: form.isPublished,
      selfEnrollment: form.selfEnrollment,
      visibility: form.visibility,
      availableFrom: form.availableFrom || null,
      availableUntil: form.availableUntil || null,
      seats: form.seats || null,
      provider: internal ? text(form.provider) : null,
      instructorName: internal ? text(form.instructorName) : null,
      location: internal ? text(form.location) : null,
      meetingLink: internal ? text(form.meetingLink) : null,
      materialUrl: text(form.materialUrl),
      durationHours: form.durationHours || null,
      budget: internal ? (form.budget ?? null) : null,
      audiences:
        form.visibility === 'TARGETED'
          ? form.audiences.map(({ scope, targetId }) => ({
              scope,
              departmentId: scope === 'DEPARTMENT' ? targetId : null,
              teamId: scope === 'TEAM' ? targetId : null,
              userId: scope === 'USER' ? targetId : null,
            }))
          : [],
      sessions,
    };
  }

  private fromCourse(course: Course): CourseForm {
    return {
      title: course.title,
      code: course.code ?? '',
      description: course.description ?? '',
      courseType: course.courseType,
      video:
        course.courseType === 'YOUTUBE'
          ? (course.youtubeVideoId ?? '')
          : course.courseType === 'PLAYLIST'
            ? (course.playlistId ?? '')
            : '',
      categoryId: course.category?.id ?? '',
      isMandatory: course.isMandatory,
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
      materialUrl: course.materialUrl ?? '',
      durationHours: course.durationHours ?? null,
      budget: course.budget ?? null,
      audiences: course.audiences.map((audience) => ({
        scope: audience.scope,
        targetId: audience.departmentId ?? audience.teamId ?? audience.userId ?? '',
      })),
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
