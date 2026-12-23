import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  catalogState,
  Course,
  COURSE_TYPE_LABELS,
  CourseType,
  PersonalOverview,
  TrainingApiService,
  trainingError,
} from '../../../core/training/training-api.service';

/** « Catalogue » (employé) : les cours ouverts à l'utilisateur, avec inscription libre ou sur demande. */
@Component({
  selector: 'app-training-catalog',
  imports: [DatePipe, FormsModule, RouterLink],
  templateUrl: './training-catalog.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './training-catalog.component.scss'],
})
export class TrainingCatalogComponent implements OnInit {
  private readonly api = inject(TrainingApiService);
  private readonly detailDialog = viewChild<ElementRef<HTMLDialogElement>>('detailDialog');
  private readonly requestDialog = viewChild<ElementRef<HTMLDialogElement>>('requestDialog');

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly courseTypes = Object.keys(COURSE_TYPE_LABELS) as CourseType[];
  readonly state = catalogState;

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly dialogError = signal('');
  readonly success = signal('');
  readonly courses = signal<Course[]>([]);
  readonly overview = signal<PersonalOverview | null>(null);
  readonly search = signal('');
  readonly categoryFilter = signal('');
  readonly typeFilter = signal<CourseType | ''>('');
  readonly selected = signal<Course | null>(null);
  requestJustification = '';

  readonly categories = computed(() => {
    const names = new Map<string, string>();
    for (const course of this.courses()) {
      if (course.category) {
        names.set(course.category.id, course.category.name);
      }
    }
    return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const category = this.categoryFilter();
    const type = this.typeFilter();
    return this.courses().filter(
      (course) =>
        (!term ||
          course.title.toLowerCase().includes(term) ||
          (course.description ?? '').toLowerCase().includes(term)) &&
        (!category || course.category?.id === category) &&
        (!type || course.courseType === type),
    );
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.courses().subscribe({
      next: (courses) => {
        this.courses.set(courses);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger le catalogue.'));
        this.loading.set(false);
      },
    });
    this.api.overview().subscribe({
      next: (overview) => this.overview.set(overview.mode === 'personal' ? overview : null),
      error: () => this.overview.set(null),
    });
  }

  titles(items: { title: string }[]): string {
    return items.map((item) => item.title).join(' · ');
  }

  // ── Inscription libre ──

  enroll(course: Course): void {
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.selfEnroll(course.id).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeDetails();
        this.success.set(`Vous êtes inscrit à « ${course.title} ». Retrouvez-le dans « Mes inscriptions ».`);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(trainingError(error, "L'inscription n'a pas pu être enregistrée."));
        this.load();
      },
    });
  }

  // ── Détails ──

  openDetails(course: Course): void {
    this.selected.set(course);
    this.detailDialog()?.nativeElement.showModal();
  }

  closeDetails(): void {
    this.detailDialog()?.nativeElement.close();
  }

  // ── Demande d'inscription ──

  openRequest(course: Course): void {
    this.selected.set(course);
    this.requestJustification = '';
    this.dialogError.set('');
    this.closeDetails();
    this.requestDialog()?.nativeElement.showModal();
  }

  closeRequest(): void {
    this.requestDialog()?.nativeElement.close();
  }

  confirmRequest(): void {
    const course = this.selected();
    if (!course) {
      return;
    }
    this.saving.set(true);
    this.api
      .createRequest({ courseId: course.id, justification: this.requestJustification.trim() || undefined })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeRequest();
          this.success.set(`Votre demande pour « ${course.title} » est envoyée. Suivez-la dans « Mes demandes ».`);
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(trainingError(error, "La demande n'a pas pu être envoyée."));
        },
      });
  }
}
