import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  ARCHIVE_REASONS,
  ArchiveReason,
  Course,
  CourseCategory,
  COURSE_TYPE_LABELS,
  courseTypesOf,
  CourseType,
  personName,
  TrainingApiService,
  trainingError,
  TrainingOptions,
} from '../../../core/training/training-api.service';

/**
 * « Cours » (RH / admin, comme kusa-erp) : tableau des cours avec leurs actions,
 * archives filtrables (motif, commentaire, restauration) et gestion des catégories.
 * La création et la modification se font sur la page /training/course/….
 */
import { findDuplicate } from '../../../shared/duplicates';
import { PaginatorComponent, pager } from '../../../shared/pagination';
import { AuthService } from '../../../core/auth/auth.service';

@Component({
  selector: 'app-training-courses',
  imports: [PaginatorComponent, DatePipe, FormsModule, RouterLink],
  templateUrl: './training-courses.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './training-courses.component.scss'],
})
export class TrainingCoursesComponent implements OnInit {
  /** Pagination du tableau (formations). */
  readonly coursesPager = pager(() => this.filtered());
  private readonly api = inject(TrainingApiService);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  /** Gérer les cours (créer, inscrire, archiver, supprimer) ; sinon consultation seule. */
  readonly canManage = () => this.auth.hasPermission('training.manage');
  private readonly enrollDialog = viewChild<ElementRef<HTMLDialogElement>>('enrollDialog');
  private readonly archiveDialog = viewChild<ElementRef<HTMLDialogElement>>('archiveDialog');
  private readonly restoreDialog = viewChild<ElementRef<HTMLDialogElement>>('restoreDialog');
  private readonly deleteDialog = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly categoriesDialog = viewChild<ElementRef<HTMLDialogElement>>('categoriesDialog');

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly courseTypes = computed(() => courseTypesOf(this.courses()));
  readonly archiveReasons = ARCHIVE_REASONS;
  readonly personName = personName;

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
  readonly typeFilter = signal<CourseType | ''>('');
  readonly reasonFilter = signal('');

  readonly selected = signal<Course | null>(null);
  enrollUserIds: string[] = [];
  enrollSearch = '';
  archiveReason: ArchiveReason | '' = '';
  archiveComment = '';
  restoreComment = '';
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
    const type = this.typeFilter();
    const reason = this.reasonFilter();
    return this.courses().filter(
      (course) =>
        (!term || course.title.toLowerCase().includes(term) || (course.code ?? '').toLowerCase().includes(term)) &&
        (!category || course.category?.id === category) &&
        (!type || course.courseType === type) &&
        (!reason || course.archivedReason === reason),
    );
  });

  ngOnInit(): void {
    // Message laissé par la page formulaire après un enregistrement.
    const flash = typeof history !== 'undefined' ? (history.state as { flash?: unknown } | null)?.flash : null;
    if (typeof flash === 'string') {
      this.success.set(flash);
    }
    this.load();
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
        this.error.set(trainingError(error, 'Impossible de charger les cours.'));
        this.loading.set(false);
      },
    });
  }

  setArchived(archived: boolean): void {
    if (this.showArchived() === archived) {
      return;
    }
    this.showArchived.set(archived);
    this.reasonFilter.set('');
    this.success.set('');
    this.load();
  }

  create(): void {
    void this.router.navigate(['/training/course/new']);
  }

  // ── Display helpers ──

  audienceLabel(course: Course): string {
    if (course.visibility === 'PUBLIC') {
      return 'Tous les employés';
    }
    return course.audiences
      .map(
        (audience) =>
          audience.company?.name ??
          audience.branch?.name ??
          audience.department?.name ??
          audience.team?.name ??
          personName(audience.user),
      )
      .join(', ');
  }

  seatsLabel(course: Course): string {
    return course.seats ? `${course.enrolledCount} / ${course.seats}` : String(course.enrolledCount);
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
    this.enrollUserIds = checked ? [...this.enrollUserIds, id] : this.enrollUserIds.filter((item) => item !== id);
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
      error: (error: unknown) => this.error.set(trainingError(error, "Le public n'a pas pu être inscrit.")),
    });
  }

  // ── Archive / restore / delete ──

  openArchive(course: Course): void {
    this.selected.set(course);
    this.archiveReason = '';
    this.archiveComment = '';
    this.dialogError.set('');
    this.archiveDialog()?.nativeElement.showModal();
  }

  closeArchive(): void {
    this.archiveDialog()?.nativeElement.close();
  }

  confirmArchive(): void {
    const course = this.selected();
    const reason = this.archiveReason;
    if (!course || !reason) {
      this.dialogError.set('Choisissez un motif d’archivage.');
      return;
    }
    const comment = this.archiveComment.trim();
    if (reason === 'Autre' && !comment) {
      this.dialogError.set('Précisez le motif « Autre » dans le commentaire.');
      return;
    }
    this.saving.set(true);
    this.api.archiveCourse(course.id, reason, comment || undefined).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeArchive();
        this.success.set(`« ${course.title} » a été archivé. Il n’apparaît plus dans les catalogues.`);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "Le cours n'a pas pu être archivé."));
      },
    });
  }

  openRestore(course: Course): void {
    this.selected.set(course);
    this.restoreComment = '';
    this.dialogError.set('');
    this.restoreDialog()?.nativeElement.showModal();
  }

  closeRestore(): void {
    this.restoreDialog()?.nativeElement.close();
  }

  confirmRestore(): void {
    const course = this.selected();
    if (!course) {
      return;
    }
    this.saving.set(true);
    this.api.restoreCourse(course.id, this.restoreComment.trim() || undefined).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeRestore();
        this.success.set(`« ${course.title} » a été restauré.`);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "Le cours n'a pas pu être restauré."));
      },
    });
  }

  openDelete(course: Course): void {
    this.selected.set(course);
    this.dialogError.set('');
    this.deleteDialog()?.nativeElement.showModal();
  }

  closeDelete(): void {
    this.deleteDialog()?.nativeElement.close();
  }

  confirmDelete(): void {
    const course = this.selected();
    if (!course) {
      return;
    }
    this.saving.set(true);
    this.api.deleteCourse(course.id).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeDelete();
        this.success.set(`« ${course.title} » a été supprimé.`);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "Le cours n'a pas pu être supprimé."));
      },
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

  /** Nom déjà porté par une autre catégorie (même règle que le serveur : nom exact). */
  categoryConflict(): string {
    const clash = findDuplicate(
      this.options()?.categories ?? [],
      this.categoryDraft.name,
      (item) => item.name,
      this.editingCategory?.id,
      (a, b) => a.trim() === b.trim(),
    );
    return clash ? 'Une catégorie porte déjà ce nom.' : '';
  }

  saveCategory(): void {
    const name = this.categoryDraft.name.trim();
    if (name.length < 2) {
      this.dialogError.set('Le nom de la catégorie doit contenir au moins 2 caractères.');
      return;
    }
    const conflict = this.categoryConflict();
    if (conflict) {
      this.dialogError.set(conflict);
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
    this.dialogError.set('');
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

  deleteCategory(category: CourseCategory): void {
    this.dialogError.set('');
    this.api.deleteCategory(category.id).subscribe({
      next: () => {
        if (this.editingCategory?.id === category.id) {
          this.resetCategoryDraft();
        }
        this.refreshCategories();
      },
      error: (error: unknown) =>
        this.dialogError.set(trainingError(error, "La catégorie n'a pas pu être supprimée.")),
    });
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
    this.api.options().subscribe({
      next: (options) => {
        this.options.set(options);
        then();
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
