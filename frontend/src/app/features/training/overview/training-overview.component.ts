import { Component, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  COURSE_TYPE_LABELS,
  ManagerOverview,
  PersonalOverview,
  personName,
  TrainingApiService,
} from '../../../core/training/training-api.service';

/** « Vue d'ensemble »: HR figures and to-dos, or the employee's own progress. */
@Component({
  selector: 'app-training-overview',
  imports: [DatePipe, RouterLink],
  templateUrl: './training-overview.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss'],
})
export class TrainingOverviewComponent implements OnInit {
  private readonly api = inject(TrainingApiService);

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly personName = personName;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly manager = signal<ManagerOverview | null>(null);
  readonly personal = signal<PersonalOverview | null>(null);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.overview().subscribe({
      next: (overview) => {
        this.manager.set(overview.mode === 'manage' ? overview : null);
        this.personal.set(overview.mode === 'personal' ? overview : null);
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Impossible de charger la vue d'ensemble. Réessayez.");
        this.loading.set(false);
      },
    });
  }
}
