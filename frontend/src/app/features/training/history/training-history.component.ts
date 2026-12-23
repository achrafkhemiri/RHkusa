import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  CourseRequest,
  CourseRequestStatus,
  personName,
  REQUEST_STATUS_LABELS,
  requestCost,
  TrainingApiService,
  trainingError,
} from '../../../core/training/training-api.service';

/** « Historique »: every approved or refused training request (HR only). */
@Component({
  selector: 'app-training-history',
  imports: [DatePipe],
  templateUrl: './training-history.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', '../requests/training-requests.component.scss'],
})
export class TrainingHistoryComponent implements OnInit {
  private readonly api = inject(TrainingApiService);

  readonly statusLabels = REQUEST_STATUS_LABELS;
  readonly personName = personName;
  readonly cost = requestCost;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly requests = signal<CourseRequest[]>([]);
  readonly search = signal('');
  readonly statusFilter = signal<CourseRequestStatus | ''>('');

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const status = this.statusFilter();
    return this.requests().filter(
      (request) =>
        (!status || request.status === status) &&
        (!term ||
          `${personName(request.requester)} ${request.requester.email} ${this.title(request)}`
            .toLowerCase()
            .includes(term)),
    );
  });

  readonly approvedCount = computed(() => this.requests().filter((item) => item.status === 'APPROVED').length);
  readonly rejectedCount = computed(() => this.requests().filter((item) => item.status === 'REJECTED').length);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.history().subscribe({
      next: (requests) => {
        this.requests.set(requests);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, "Impossible de charger l'historique."));
        this.loading.set(false);
      },
    });
  }

  title(request: CourseRequest): string {
    return request.course?.title ?? request.customCourseTitle ?? '—';
  }
}
