import { Component, computed, ElementRef, inject, OnInit, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import {
  COURSE_TYPE_LABELS,
  Enrollment,
  ENROLLMENT_SOURCE_LABELS,
  ENROLLMENT_STATUS_LABELS,
  EnrollmentStatus,
  personName,
  TrainingApiService,
  trainingError,
} from '../../../core/training/training-api.service';
import { YoutubePlayerComponent } from '../youtube-player/youtube-player.component';

/** « Inscriptions »: my courses (with the video player), and for HR every enrollment. */
import { PaginatorComponent, pager } from '../../../shared/pagination';
import { FocusTargetDirective, revealFocus } from '../../../shared/focus-target';

@Component({
  selector: 'app-training-enrollments',
  imports: [PaginatorComponent, FocusTargetDirective, DatePipe, RouterLink, YoutubePlayerComponent],
  templateUrl: './training-enrollments.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './training-enrollments.component.scss'],
})
export class TrainingEnrollmentsComponent implements OnInit {
  /** Pagination du tableau (inscriptions). */
  readonly enrollmentsPager = pager(() => this.filtered());
  private readonly api = inject(TrainingApiService);
  private readonly auth = inject(AuthService);
  private readonly playerDialog = viewChild<ElementRef<HTMLDialogElement>>('playerDialog');
  private readonly sessionsDialog = viewChild<ElementRef<HTMLDialogElement>>('sessionsDialog');

  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly statusLabels = ENROLLMENT_STATUS_LABELS;
  readonly sourceLabels = ENROLLMENT_SOURCE_LABELS;
  readonly statuses = Object.keys(ENROLLMENT_STATUS_LABELS) as EnrollmentStatus[];
  readonly personName = personName;
  /** Changer le statut d'une inscription. */
  readonly canManage = () => this.auth.hasPermission('training.manage');
  /** Voir les inscriptions de tous (lecture seule ou gestion). */
  readonly canViewAll = () => this.auth.hasPermission('training.all.read');

  readonly scope = signal<'mine' | 'all'>(this.auth.hasPermission('training.all.read') ? 'all' : 'mine');
  readonly loading = signal(true);
  readonly error = signal('');
  readonly success = signal('');
  readonly enrollments = signal<Enrollment[]>([]);
  readonly search = signal('');
  readonly statusFilter = signal<EnrollmentStatus | ''>('');
  readonly playing = signal<Enrollment | null>(null);
  readonly sessionsOf = signal<Enrollment | null>(null);
  /** Filtre « Mes inscriptions » (comme kusa-erp) : Toutes / En cours / Terminées. */
  readonly progressFilter = signal<'all' | 'active' | 'done'>('all');

  readonly counts = computed(() => {
    const items = this.enrollments().filter((item) => item.status !== 'CANCELLED');
    return {
      all: items.length,
      active: items.filter((item) => item.status === 'ENROLLED').length,
      done: items.filter((item) => item.status === 'COMPLETED').length,
    };
  });

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const mine = this.scope() === 'mine';
    const status = this.statusFilter();
    const progress = this.progressFilter();
    return this.enrollments().filter(
      (item) =>
        (mine
          ? item.status !== 'CANCELLED' &&
            (progress === 'all' ||
              (progress === 'active' && item.status === 'ENROLLED') ||
              (progress === 'done' && item.status === 'COMPLETED'))
          : !status || item.status === status) &&
        (!term ||
          item.course.title.toLowerCase().includes(term) ||
          `${personName(item.user)} ${item.user.email}`.toLowerCase().includes(term)),
    );
  });

  /** Notification déjà cherchée dans « Toutes les inscriptions » (sinon : « Mes inscriptions »). */
  private focusSearchedAll = '';

  constructor() {
    // Clic sur une notification d'inscription (identifiant du cours ou de l'inscription) :
    // filtres retirés si besoin, bonne page du tableau, sinon « Mes inscriptions ».
    revealFocus((id) => {
      if (this.loading()) return;
      const matches = (item: Enrollment) => this.focusIds(item).includes(id);
      if (this.enrollments().some(matches)) {
        if (!this.filtered().some(matches)) {
          untracked(() => {
            this.search.set('');
            this.statusFilter.set('');
            this.progressFilter.set('all');
          });
        }
        this.enrollmentsPager.reveal(matches);
        return;
      }
      if (this.scope() === 'all' && this.focusSearchedAll !== id) {
        this.focusSearchedAll = id;
        untracked(() => this.setScope('mine'));
      }
    });
  }

  /** Identifiants qui désignent cette inscription : elle-même, ou son cours pour mes inscriptions. */
  focusIds(enrollment: Enrollment): string[] {
    const mine = this.scope() === 'mine' || enrollment.user.id === this.auth.user()?.id;
    return mine ? [enrollment.id, enrollment.course.id] : [enrollment.id];
  }

  ngOnInit(): void {
    this.load();
  }

  setScope(scope: 'mine' | 'all'): void {
    this.scope.set(scope);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.enrollments(this.scope()).subscribe({
      next: (enrollments) => {
        this.enrollments.set(enrollments);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger les inscriptions.'));
        this.loading.set(false);
      },
    });
  }

  isVideo(enrollment: Enrollment): boolean {
    return enrollment.course.courseType !== 'INTERNAL';
  }

  nextSession(enrollment: Enrollment) {
    const now = new Date().toISOString();
    return enrollment.course.sessions.find((session) => session.startAt >= now) ?? null;
  }

  setStatus(enrollment: Enrollment, status: EnrollmentStatus): void {
    if (status === enrollment.status) {
      return;
    }
    this.success.set('');
    this.api.updateEnrollmentStatus(enrollment.id, status).subscribe({
      next: () => {
        this.success.set(`Inscription de ${personName(enrollment.user)} : ${this.statusLabels[status]}.`);
        this.load();
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, "Le statut n'a pas pu être modifié."));
        this.load();
      },
    });
  }

  watch(enrollment: Enrollment): void {
    this.playing.set(enrollment);
    this.playerDialog()?.nativeElement.showModal();
  }

  closePlayer(): void {
    this.playerDialog()?.nativeElement.close();
  }

  /** Libellé du bouton de lecture : lancer, continuer ou revoir. */
  playLabel(enrollment: Enrollment): string {
    if (enrollment.status === 'COMPLETED') {
      return 'Revoir';
    }
    return enrollment.watchedPercent > 0 ? 'Continuer la progression' : 'Lancer la lecture';
  }

  openSessions(enrollment: Enrollment): void {
    this.sessionsOf.set(enrollment);
    this.sessionsDialog()?.nativeElement.showModal();
  }

  closeSessions(): void {
    this.sessionsDialog()?.nativeElement.close();
  }

  isPast(session: { endAt: string }): boolean {
    return session.endAt < new Date().toISOString();
  }

  /** Destroys the player (which saves progress) and refreshes the list. */
  onPlayerClosed(): void {
    this.playing.set(null);
    this.load();
  }

  onProgress(enrollment: Enrollment, progress: { watchedPercent: number; completed: boolean }): void {
    this.enrollments.update((items) =>
      items.map((item) =>
        item.id === enrollment.id
          ? {
              ...item,
              watchedPercent: progress.watchedPercent,
              status: progress.completed ? 'COMPLETED' : item.status,
            }
          : item,
      ),
    );
    if (progress.completed) {
      this.success.set(`Bravo ! « ${enrollment.course.title} » est terminée.`);
    }
  }
}
