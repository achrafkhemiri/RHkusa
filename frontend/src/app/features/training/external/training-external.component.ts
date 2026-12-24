import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  CourseRequest,
  ExternalTrainings,
  FOLLOW_UP_LABELS,
  followUpOf,
  FollowUpStatus,
  personName,
  REQUEST_STATUS_LABELS,
  requestCost,
  tndLabel,
  TrainingApiService,
  trainingError,
} from '../../../core/training/training-api.service';
import { PaginatorComponent, pager } from '../../../shared/pagination';
import { RequestDetailsDialogComponent } from '../request-details/request-details-dialog.component';
import { AuthService } from '../../../core/auth/auth.service';

/** Filtre de l'onglet : statut de la demande, ou suivi d'une formation approuvée. */
type ExternalFilter = '' | 'PENDING' | FollowUpStatus | 'REJECTED';

/**
 * « Hors catalogue » (RH) : les formations demandées hors catalogue, de la demande au suivi
 * (en cours, terminée, abandonnée), avec le budget dépensé.
 */
@Component({
  selector: 'app-training-external',
  imports: [DatePipe, RouterLink, PaginatorComponent, RequestDetailsDialogComponent],
  templateUrl: './training-external.component.html',
  styleUrls: [
    '../../../shared/page.scss',
    '../training.scss',
    '../requests/training-requests.component.scss',
    './training-external.component.scss',
  ],
})
export class TrainingExternalComponent implements OnInit {
  private readonly api = inject(TrainingApiService);
  private readonly auth = inject(AuthService);
  /** Mettre à jour le suivi (training.manage) ; en lecture seule, il se consulte. */
  readonly canManage = () => this.auth.hasPermission('training.manage');

  readonly statusLabels = REQUEST_STATUS_LABELS;
  readonly followUpLabels = FOLLOW_UP_LABELS;
  readonly followUpStatuses: FollowUpStatus[] = ['IN_PROGRESS', 'COMPLETED', 'ABANDONED'];
  readonly personName = personName;
  readonly money = tndLabel;
  readonly cost = requestCost;
  readonly followUpOf = followUpOf;

  readonly loading = signal(true);
  readonly error = signal('');
  readonly success = signal('');
  readonly data = signal<ExternalTrainings | null>(null);
  readonly search = signal('');
  readonly filter = signal<ExternalFilter>('');
  readonly costFilter = signal<'' | 'paid' | 'free'>('');
  readonly details = signal<CourseRequest | null>(null);
  readonly savingId = signal<string | null>(null);

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const filter = this.filter();
    const cost = this.costFilter();
    return (this.data()?.requests ?? []).filter((request) => {
      const state = followUpOf(request) ?? request.status;
      if (filter && state !== filter) {
        return false;
      }
      if (cost === 'paid' && request.isPaid !== true) {
        return false;
      }
      if (cost === 'free' && request.isPaid !== false) {
        return false;
      }
      return (
        !term ||
        `${personName(request.requester)} ${request.requester.email} ${request.customCourseTitle ?? ''} ${request.provider ?? ''}`
          .toLowerCase()
          .includes(term)
      );
    });
  });

  readonly rejectedCount = computed(
    () => this.data()?.requests.filter((request) => request.status === 'REJECTED').length ?? 0,
  );

  readonly externalPager = pager(() => this.filtered());

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.external().subscribe({
      next: (data) => {
        this.data.set(data);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger les formations hors catalogue.'));
        this.loading.set(false);
      },
    });
  }

  setFollowUp(request: CourseRequest, status: FollowUpStatus): void {
    if (status === followUpOf(request)) {
      return;
    }
    this.savingId.set(request.id);
    this.success.set('');
    this.error.set('');
    this.api.updateFollowUp(request.id, status).subscribe({
      next: () => {
        this.savingId.set(null);
        this.success.set(
          `« ${request.customCourseTitle} » de ${personName(request.requester)} : ${FOLLOW_UP_LABELS[status].toLowerCase()}. L’employé est prévenu.`,
        );
        this.load();
      },
      error: (error: unknown) => {
        this.savingId.set(null);
        this.error.set(trainingError(error, 'Le suivi n’a pas pu être enregistré.'));
        this.load();
      },
    });
  }
}
