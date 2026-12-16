import { Component, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../../core/auth/auth.service';
import {
  Course,
  CourseRequest,
  personName,
  REQUEST_STATUS_LABELS,
  TrainingApiService,
  trainingError,
} from '../../../core/training/training-api.service';

/** « Demandes »: HR approve or refuse pending requests; everyone files and follows their own. */
@Component({
  selector: 'app-training-requests',
  imports: [DatePipe, FormsModule],
  templateUrl: './training-requests.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './training-requests.component.scss'],
})
export class TrainingRequestsComponent implements OnInit {
  private readonly api = inject(TrainingApiService);
  private readonly auth = inject(AuthService);
  private readonly newDialog = viewChild<ElementRef<HTMLDialogElement>>('newDialog');
  private readonly decisionDialog = viewChild<ElementRef<HTMLDialogElement>>('decisionDialog');

  readonly statusLabels = REQUEST_STATUS_LABELS;
  readonly personName = personName;
  readonly canManage = () => this.auth.hasPermission('training.manage');

  readonly scope = signal<'pending' | 'mine'>(this.auth.hasPermission('training.manage') ? 'pending' : 'mine');
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly dialogError = signal('');
  readonly success = signal('');
  readonly requests = signal<CourseRequest[]>([]);
  readonly catalog = signal<Course[]>([]);

  readonly deciding = signal<{ request: CourseRequest; action: 'APPROVE' | 'REJECT' } | null>(null);
  decisionComment = '';
  draft = { kind: 'catalog' as 'catalog' | 'custom', courseId: '', title: '', description: '', justification: '' };

  ngOnInit(): void {
    this.load();
  }

  setScope(scope: 'pending' | 'mine'): void {
    this.scope.set(scope);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.requests(this.scope()).subscribe({
      next: (requests) => {
        this.requests.set(requests);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger les demandes.'));
        this.loading.set(false);
      },
    });
  }

  title(request: CourseRequest): string {
    return request.course?.title ?? request.customCourseTitle ?? '—';
  }

  // ── New request ──

  /** Catalog courses the user can still ask for. */
  requestable(): Course[] {
    return this.catalog().filter(
      (course) =>
        course.isPublished &&
        !course.isArchived &&
        !course.hasPendingRequest &&
        (!course.myEnrollment || course.myEnrollment.status === 'CANCELLED'),
    );
  }

  openNew(): void {
    this.draft = { kind: 'catalog', courseId: '', title: '', description: '', justification: '' };
    this.dialogError.set('');
    this.success.set('');
    this.api.courses().subscribe({
      next: (courses) => {
        this.catalog.set(courses);
        if (this.requestable().length === 0) {
          this.draft.kind = 'custom';
        }
        this.newDialog()?.nativeElement.showModal();
      },
      error: (error: unknown) => this.error.set(trainingError(error, 'Impossible de charger le catalogue.')),
    });
  }

  closeNew(): void {
    this.newDialog()?.nativeElement.close();
  }

  submitNew(): void {
    const draft = this.draft;
    if (draft.kind === 'catalog' && !draft.courseId) {
      this.dialogError.set('Choisissez une formation du catalogue.');
      return;
    }
    if (draft.kind === 'custom' && draft.title.trim().length < 3) {
      this.dialogError.set('Donnez un titre à la formation souhaitée (3 caractères minimum).');
      return;
    }
    const justification = draft.justification.trim() || undefined;
    const payload =
      draft.kind === 'catalog'
        ? { courseId: draft.courseId, justification }
        : {
            customCourseTitle: draft.title.trim(),
            customCourseDescription: draft.description.trim() || undefined,
            justification,
          };
    this.saving.set(true);
    this.dialogError.set('');
    this.api.createRequest(payload).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeNew();
        this.success.set('Votre demande a été envoyée aux RH.');
        if (this.scope() === 'mine') {
          this.load();
        }
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "La demande n'a pas pu être envoyée."));
      },
    });
  }

  cancel(request: CourseRequest): void {
    this.api.cancelRequest(request.id).subscribe({
      next: () => {
        this.success.set(`Demande « ${this.title(request)} » annulée.`);
        this.load();
      },
      error: (error: unknown) => this.error.set(trainingError(error, "La demande n'a pas pu être annulée.")),
    });
  }

  // ── Decision ──

  openDecision(request: CourseRequest, action: 'APPROVE' | 'REJECT'): void {
    this.deciding.set({ request, action });
    this.decisionComment = '';
    this.dialogError.set('');
    this.success.set('');
    this.decisionDialog()?.nativeElement.showModal();
  }

  closeDecision(): void {
    this.decisionDialog()?.nativeElement.close();
  }

  confirmDecision(): void {
    const current = this.deciding();
    if (!current) {
      return;
    }
    if (current.action === 'REJECT' && this.decisionComment.trim().length < 3) {
      this.dialogError.set('Expliquez le refus en quelques mots (3 caractères minimum).');
      return;
    }
    this.saving.set(true);
    this.api
      .decideRequest(current.request.id, current.action, this.decisionComment.trim() || undefined)
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeDecision();
          const who = personName(current.request.requester);
          this.success.set(
            current.action === 'APPROVE'
              ? `Demande de ${who} approuvée${current.request.course ? ' : inscription créée' : ''}.`
              : `Demande de ${who} refusée.`,
          );
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(trainingError(error, "La décision n'a pas pu être enregistrée."));
        },
      });
  }
}
