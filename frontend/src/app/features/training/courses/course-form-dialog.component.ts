import { Component, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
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

interface CourseForm {
  title: string;
  code: string;
  description: string;
  courseType: CourseType;
  video: string;
  categoryId: string;
  isMandatory: boolean;
  isPublished: boolean;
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

function emptyForm(): CourseForm {
  return {
    title: '',
    code: '',
    description: '',
    courseType: 'INTERNAL',
    video: '',
    categoryId: '',
    isMandatory: false,
    isPublished: true,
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
const localDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const localTime = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;

/** Create or edit a course: general info, video, internal details, audience and sessions. */
@Component({
  selector: 'app-course-form-dialog',
  imports: [FormsModule],
  templateUrl: './course-form-dialog.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './course-form-dialog.component.scss'],
})
export class CourseFormDialogComponent {
  private readonly api = inject(TrainingApiService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** Empty until the parent has loaded them; the dialog opens only once they are there. */
  readonly options = input<TrainingOptions>({ users: [], departments: [], teams: [], categories: [] });
  readonly saved = output<Course>();

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly courseTypes = Object.keys(COURSE_TYPE_LABELS) as CourseType[];
  readonly scopeLabels: Record<CourseAudienceScope, string> = {
    DEPARTMENT: 'Département',
    TEAM: 'Équipe',
    USER: 'Utilisateur',
  };
  readonly scopes = Object.keys(this.scopeLabels) as CourseAudienceScope[];
  readonly personName = personName;

  readonly editingId = signal<string | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');
  form: CourseForm = emptyForm();

  open(course?: Course): void {
    this.error.set('');
    this.editingId.set(course?.id ?? null);
    this.form = course ? this.fromCourse(course) : emptyForm();
    this.dialog().nativeElement.showModal();
  }

  close(): void {
    this.dialog().nativeElement.close();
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

  save(): void {
    const payload = this.payload();
    if (!payload) {
      return;
    }
    const id = this.editingId();
    this.saving.set(true);
    this.error.set('');
    (id ? this.api.updateCourse(id, payload) : this.api.createCourse(payload)).subscribe({
      next: (course) => {
        this.saving.set(false);
        this.close();
        this.saved.emit(course);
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
      return null;
    };
    if (form.title.trim().length < 2) {
      return fail('Le titre doit contenir au moins 2 caractères.');
    }
    const code = form.code.trim().toUpperCase();
    if (code && !/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(code)) {
      return fail('Le code ne peut contenir que des lettres, chiffres, points, tirets et soulignés.');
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
        return fail('Ajoutez au moins un public pour une formation ciblée.');
      }
      if (form.audiences.some((audience) => !audience.targetId)) {
        return fail('Choisissez la cible de chaque public, ou retirez la ligne vide.');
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
      code: code || null,
      description: text(form.description),
      courseType: form.courseType,
      youtubeVideoId: videoId,
      playlistId,
      categoryId: form.categoryId || null,
      isMandatory: form.isMandatory,
      isPublished: form.isPublished,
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
      budget: form.budget ?? null,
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
