import { Component, effect, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import { LeaveRequest, LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { formatDays } from '../leave-type-settings/leave-accrual-format';

/**
 * Confirmation d'annulation d'un congé par l'employé : rappel de la demande, motif facultatif ;
 * ses responsables (valideurs du circuit) sont prévenus par une notification.
 */
@Component({
  selector: 'app-leave-cancel-dialog',
  imports: [FormsModule],
  templateUrl: './leave-cancel-dialog.component.html',
  styleUrls: ['../../../shared/page.scss', './leave-cancel-dialog.component.scss'],
})
export class LeaveCancelDialogComponent {
  private readonly api = inject(LeavesApiService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  readonly request = input<LeaveRequest | null>(null);
  readonly cancelled = output<void>();
  readonly closed = output<void>();

  readonly saving = signal(false);
  readonly error = signal('');
  readonly formatDays = formatDays;
  reason = '';

  constructor() {
    effect(() => {
      const element = this.dialog()?.nativeElement;
      if (this.request() && element && !element.open) {
        this.reason = '';
        this.error.set('');
        element.showModal();
      }
    });
  }

  period(request: LeaveRequest): string {
    const format = (value: string) =>
      new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
        new Date(value),
      );
    return request.startDate.slice(0, 10) === request.endDate.slice(0, 10)
      ? `le ${format(request.startDate)}`
      : `du ${format(request.startDate)} au ${format(request.endDate)}`;
  }

  confirm(): void {
    const request = this.request();
    if (!request || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.cancelRequest(request.id, this.reason.trim() || undefined).subscribe({
      next: () => {
        this.saving.set(false);
        this.cancelled.emit();
        this.close();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La demande ne peut pas être annulée. Actualisez la page et réessayez.'));
      },
    });
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }
}
