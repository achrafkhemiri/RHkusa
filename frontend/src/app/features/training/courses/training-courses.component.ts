import {
  Component,
  computed,
  ElementRef,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import {
  Course,
  CourseCategory,
  COURSE_TYPE_LABELS,
  personName,
  TrainingApiService,
  trainingError,
  TrainingOptions,
} from '../../../core/training/training-api.service';
import { CourseFormDialogComponent } from './course-form-dialog.component';

/** « Formations »: HR manage the courses; employees browse their catalog and ask to join. */
@Component({
  selector: 'app-training-courses',
  imports: [DatePipe, FormsModule, CourseFormDialogComponent],
  templateUrl: './training-courses.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './training-courses.component.scss'],
})
export class TrainingCoursesComponent implements OnInit {
  private readonly api = inject(TrainingApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly courseForm = viewChild(CourseFormDialogComponent);
  private readonly enrollDialog = viewChild<ElementRef<HTMLDialogElement>>('enrollDialog');
  private readonly archiveDialog = viewChild<ElementRef<HTMLDialogElement>>('archiveDialog');
  private readonly categoriesDialog = viewChild<ElementRef<HTMLDialogElement>>('categoriesDialog');
  private readonly requestDialog = viewChild<ElementRef<HTMLDialogElement>>('requestDialog');
  private readonly detailDialog = viewChild<ElementRef<HTMLDialogElement>>('detailDialog');

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly personName = personName;
  readonly canManage = () => this.auth.hasPermission('training.manage');
  readonly noOptions: TrainingOptions = { users: [], departments: [], teams: [], categories: [] };

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly dialogError = signal('');
  readonly success = signal('');
  readonly courses = signal<Course[]>([]);
  readonly options = signal<TrainingOptions | null>(null);
  readonly showArchived = signal(false);
  readonly search = signal('');
  readonly categoryFilter = signal('');

  readonly selected = signal<Course | null>(null);
  enrollUserIds: string[] = [];
  enrollSearch = '';
  archiveReason = '';
  requestJustification = '';
  categoryDraft = { name: '', description: '' };
  editingCategory: CourseCategory | null = null;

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
    return this.courses().filter(
      (course) =>
        (!term ||
          course.title.toLowerCase().includes(term) ||
          (course.code ?? '').toLowerCase().includes(term)) &&
        (!category || course.category?.id === category),
    );
  });

  ngOnInit(): void {
    this.load();
    if (this.canManage()) {
      this.loadOptions(() => {
        if (this.route.snapshot.queryParamMap.get('new')) {
          void this.router.navigate([], { queryParams: {}, replaceUrl: true });
          this.openCreate();
        }
      });
    }
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.courses(this.showArchived()).subscribe({
      next: (courses) => {
        this.courses.set(courses);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger les formations.'));
        this.loading.set(false);
      },
    });
  }

  toggleArchived(): void {
    this.showArchived.update((value) => !value);
    this.load();
  }

  // ── Display helpers ──

  audienceLabel(course: Course): string {
    if (course.visibility === 'PUBLIC') {
      return 'Tous les employés';
    }
    return course.audiences
      .map((audience) => audience.department?.name ?? audience.team?.name ?? personName(audience.user))
      .join(', ');
  }

  seatsLabel(course: Course): string {
    return course.seats ? `${course.enrolledCount} / ${course.seats}` : String(course.enrolledCount);
  }

  isOutsideWindow(course: Course): boolean {
    const today = new Date().toISOString().slice(0, 10);
    return (
      (!!course.availableFrom && course.availableFrom.slice(0, 10) > today) ||
      (!!course.availableUntil && course.availableUntil.slice(0, 10) < today)
    );
  }

  // ── Course form ──

  openCreate(): void {
    this.success.set('');
    this.withOptions(() => this.courseForm()?.open());
  }

  openEdit(course: Course): void {
    this.success.set('');
    this.withOptions(() => this.courseForm()?.open(course));
  }

  onSaved(course: Course): void {
    this.success.set(`« ${course.title} » a été enregistrée.`);
    this.load();
  }

  // ── Details (catalog) ──

  openDetails(course: Course): void {
    this.selected.set(course);
    this.detailDialog()?.nativeElement.showModal();
  }

  closeDetails(): void {
    this.detailDialog()?.nativeElement.close();
  }

  // ── Enroll employees ──

  openEnroll(course: Course): void {
    this.withOptions(() => {
      this.selected.set(course);
      this.enrollUserIds = [];
      this.enrollSearch = '';
      this.dialogError.set('');
      this.enrollDialog()?.nativeElement.showModal();
    });
  }

  enrollCandidates() {
    const term = this.enrollSearch.trim().toLowerCase();
    return (this.options()?.users ?? []).filter(
      (user) => !term || `${personName(user)} ${user.email}`.toLowerCase().includes(term),
    );
  }

  toggleEnrollUser(id: string, checked: boolean): void {
    this.enrollUserIds = checked
      ? [...this.enrollUserIds, id]
      : this.enrollUserIds.filter((item) => item !== id);
  }

  closeEnroll(): void {
    this.enrollDialog()?.nativeElement.close();
  }

  confirmEnroll(): void {
    const course = this.selected();
    if (!course || this.enrollUserIds.length === 0) {
      this.dialogError.set('Choisissez au moins un employé.');
      return;
    }
    this.saving.set(true);
    this.api.enrollUsers(course.id, this.enrollUserIds).subscribe({
      next: (result) => {
        this.saving.set(false);
        this.closeEnroll();
        this.success.set(this.enrollMessage(result));
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "L'inscription n'a pas pu être enregistrée."));
      },
    });
  }

  enrollAudience(course: Course): void {
    this.success.set('');
    this.error.set('');
    this.api.enrollAudience(course.id).subscribe({
      next: (result) => {
        this.success.set(this.enrollMessage(result));
        this.load();
      },
      error: (error: unknown) =>
        this.error.set(trainingError(error, "Le public n'a pas pu être inscrit.")),
    });
  }

  // ── Archive / restore ──

  openArchive(course: Course): void {
    this.selected.set(course);
    this.archiveReason = '';
    this.dialogError.set('');
    this.archiveDialog()?.nativeElement.showModal();
  }

  closeArchive(): void {
    this.archiveDialog()?.nativeElement.close();
  }

  confirmArchive(): void {
    const course = this.selected();
    if (!course || this.archiveReason.trim().length < 3) {
      this.dialogError.set('Indiquez un motif (3 caractères minimum).');
      return;
    }
    this.saving.set(true);
    this.api.archiveCourse(course.id, this.archiveReason.trim()).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeArchive();
        this.success.set(`« ${course.title} » a été archivée.`);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "La formation n'a pas pu être archivée."));
      },
    });
  }

  restore(course: Course): void {
    this.api.restoreCourse(course.id).subscribe({
      next: () => {
        this.success.set(`« ${course.title} » a été restaurée.`);
        this.load();
      },
      error: (error: unknown) =>
        this.error.set(trainingError(error, "La formation n'a pas pu être restaurée.")),
    });
  }

  // ── Categories ──

  openCategories(): void {
    this.withOptions(() => {
      this.resetCategoryDraft();
      this.dialogError.set('');
      this.categoriesDialog()?.nativeElement.showModal();
    });
  }

  closeCategories(): void {
    this.categoriesDialog()?.nativeElement.close();
  }

  editCategory(category: CourseCategory): void {
    this.editingCategory = category;
    this.categoryDraft = { name: category.name, description: category.description ?? '' };
  }

  resetCategoryDraft(): void {
    this.editingCategory = null;
    this.categoryDraft = { name: '', description: '' };
  }

  saveCategory(): void {
    const name = this.categoryDraft.name.trim();
    if (name.length < 2) {
      this.dialogError.set('Le nom de la catégorie doit contenir au moins 2 caractères.');
      return;
    }
    const payload = {
      name,
      description: this.categoryDraft.description.trim() || null,
      isActive: this.editingCategory?.isActive ?? true,
    };
    const editing = this.editingCategory;
    this.saving.set(true);
    this.dialogError.set('');
    (editing ? this.api.updateCategory(editing.id, payload) : this.api.createCategory(payload)).subscribe({
      next: () => {
        this.saving.set(false);
        this.resetCategoryDraft();
        this.refreshCategories();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "La catégorie n'a pas pu être enregistrée."));
      },
    });
  }

  toggleCategory(category: CourseCategory): void {
    this.api
      .updateCategory(category.id, {
        name: category.name,
        description: category.description ?? null,
        isActive: !category.isActive,
      })
      .subscribe({
        next: () => this.refreshCategories(),
        error: (error: unknown) =>
          this.dialogError.set(trainingError(error, "La catégorie n'a pas pu être modifiée.")),
      });
  }

  // ── Requests (catalog) ──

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
          this.success.set(`Votre demande pour « ${course.title} » a été envoyée aux RH.`);
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(trainingError(error, "La demande n'a pas pu être envoyée."));
        },
      });
  }

  goToEnrollments(): void {
    void this.router.navigate(['../enrollments'], { relativeTo: this.route });
  }

  private enrollMessage(result: { enrolled: number; alreadyEnrolled: number }): string {
    const already = result.alreadyEnrolled ? `, ${result.alreadyEnrolled} déjà inscrit(s)` : '';
    return `${result.enrolled} employé(s) inscrit(s)${already}.`;
  }

  private withOptions(then: () => void): void {
    if (this.options()) {
      then();
      return;
    }
    this.loadOptions(then);
  }

  private loadOptions(then?: () => void): void {
    this.api.options().subscribe({
      next: (options) => {
        this.options.set(options);
        then?.();
      },
      error: (error: unknown) =>
        this.error.set(trainingError(error, 'Impossible de charger les employés et les catégories.')),
    });
  }

  private refreshCategories(): void {
    this.api.categories().subscribe((categories) =>
      this.options.update((options) => (options ? { ...options, categories } : options)),
    );
  }
}
