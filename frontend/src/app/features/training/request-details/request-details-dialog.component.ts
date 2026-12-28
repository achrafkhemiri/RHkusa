import { Component, effect, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  APPROVAL_ROLE_LABELS,
  APPROVAL_STEP_LABELS,
  COURSE_TYPE_LABELS,
  CourseRequest,
  FOLLOW_UP_LABELS,
  followUpOf,
  personName,
  REQUEST_STATUS_LABELS,
  requestCost,
  slotText,
  tndLabel,
} from '../../../core/training/training-api.service';

/**
 * Détail d'une demande de formation, en fenêtre : la formation, la demande, le circuit de
 * validation, la décision et — pour un hors catalogue approuvé — les informations d'accès.
 * `audience` : « employee » (ses propres demandes) ou « manager » (RH, admin, encadrant).
 */
@Component({
  selector: 'app-request-details-dialog',
  imports: [DatePipe],
  templateUrl: './request-details-dialog.component.html',
  styleUrls: [
    '../../../shared/page.scss',
    '../training.scss',
    '../requests/training-requests.component.scss',
    './request-details-dialog.component.scss',
  ],
})
export class RequestDetailsDialogComponent {
  readonly request = input<CourseRequest | null>(null);
  readonly audience = input<'employee' | 'manager'>('employee');
  /** Affiche Approuver / Refuser quand l'utilisateur peut décider. */
  readonly decidable = input(false);
  readonly closed = output<void>();
  readonly decide = output<'APPROVE' | 'REJECT'>();

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  readonly statusLabels = REQUEST_STATUS_LABELS;
  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly roleLabels = APPROVAL_ROLE_LABELS;
  readonly stepLabels = APPROVAL_STEP_LABELS;
  readonly personName = personName;
  readonly money = tndLabel;
  readonly slotText = slotText;
  readonly cost = requestCost;
  readonly followUpOf = followUpOf;
  readonly followUpLabels = FOLLOW_UP_LABELS;
  readonly copied = signal(false);

  constructor() {
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (!element) {
        return;
      }
      if (this.request() && !element.open) {
        this.copied.set(false);
        element.showModal();
      } else if (!this.request() && element.open) {
        element.close();
      }
    });
  }

  title(request: CourseRequest): string {
    return request.course?.title ?? request.customCourseTitle ?? '—';
  }

  /** Hors catalogue approuvé avec un motif : ce sont les informations d'accès. */
  hasAccess(request: CourseRequest): boolean {
    return request.isCustomRequest && request.status === 'APPROVED' && !!request.reviewComment;
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }

  /** Fermeture (bouton, Échap ou fond) : le parent remet sa sélection à null. */
  onClosed(): void {
    this.closed.emit();
  }

  choose(action: 'APPROVE' | 'REJECT'): void {
    this.close();
    this.decide.emit(action);
  }

  copy(text: string): void {
    void navigator.clipboard?.writeText(text).then(
      () => {
        this.copied.set(true);
        setTimeout(() => this.copied.set(false), 2000);
      },
      () => this.copied.set(false),
    );
  }
}
