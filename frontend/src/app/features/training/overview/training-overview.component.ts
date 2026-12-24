import { Component, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  COURSE_TYPE_LABELS,
  ManagerOverview,
  personName,
  TrainingApiService,
} from '../../../core/training/training-api.service';
import { AuthService } from '../../../core/auth/auth.service';

/** « Vue d'ensemble » (RH / admin) : chiffres clés, demandes, alertes et sessions à venir. */
@Component({
  selector: 'app-training-overview',
  imports: [DatePipe, RouterLink],
  templateUrl: './training-overview.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss'],
})
export class TrainingOverviewComponent implements OnInit {
  private readonly api = inject(TrainingApiService);
  private readonly auth = inject(AuthService);
  readonly canManage = () => this.auth.hasPermission('training.manage');

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly personName = personName;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly manager = signal<ManagerOverview | null>(null);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.overview().subscribe({
      next: (overview) => {
        this.manager.set(overview.mode === 'manage' ? overview : null);
        this.loading.set(false);
      },
      error: () => {
        this.error.set("Impossible de charger la vue d'ensemble. Réessayez.");
        this.loading.set(false);
      },
    });
  }
}
