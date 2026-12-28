import { Component, computed, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import { ExpiryOverview, ExpiryType, LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { formatDays } from '../leave-type-settings/leave-accrual-format';
import { FocusTargetDirective, revealFocus } from '../../../shared/focus-target';

/**
 * Soldes à échéance (RH) : pour chaque type de congé avec une date limite, les employés qui
 * ont encore des jours à prendre ; rappel par notification à tous ou à une sélection.
 */
@Component({
  selector: 'app-leave-expiry-dialog',
  imports: [FormsModule, FocusTargetDirective],
  templateUrl: './leave-expiry-dialog.component.html',
  styleUrls: ['../../../shared/page.scss', './leave-expiry-dialog.component.scss'],
})
export class LeaveExpiryDialogComponent {
  private readonly api = inject(LeavesApiService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    // Alerte « Soldes à échéance » : sélectionne le type de congé concerné.
    revealFocus((id) => {
      const type = (this.overview()?.types ?? []).find((item) => item.id === id);
      if (type && !this.isActive(type)) untracked(() => this.choose(type));
    });
  }

  readonly overview = signal<ExpiryOverview | null>(null);
  readonly loading = signal(false);
  readonly sending = signal(false);
  /** Envoyer les rappels (leave.manage) ; en lecture seule, la fenêtre se consulte seulement. */
  readonly canSend = input(true);
  readonly error = signal('');
  readonly success = signal('');
  readonly activeId = signal<string | null>(null);
  /** Employés cochés ; vide = tous les concernés. */
  readonly selected = signal<Set<string>>(new Set());
  readonly formatDays = formatDays;
  message = '';

  readonly active = computed<ExpiryType | null>(() => {
    const types = this.overview()?.types ?? [];
    return types.find((type) => this.keyOf(type) === this.activeId()) ?? types[0] ?? null;
  });

  readonly allSelected = computed(() => {
    const type = this.active();
    return !!type?.employees.length && type.employees.every((row) => this.selected().has(row.employeeId));
  });

  /** Nombre d'employés que le bouton va prévenir. */
  readonly recipients = computed(() => {
    const type = this.active();
    if (!type) return 0;
    return this.selected().size ? this.selected().size : type.employees.length;
  });

  open(): void {
    const element = this.dialog()?.nativeElement;
    if (!element) return;
    this.success.set('');
    this.error.set('');
    if (!element.open) element.showModal();
    this.load();
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }

  /** Un type peut apparaître deux fois : règle commune et échéance propre à une entreprise. */
  keyOf(type: ExpiryType): string {
    return `${type.id}|${type.companyId ?? ''}`;
  }

  isActive(type: ExpiryType): boolean {
    const active = this.active();
    return !!active && this.keyOf(active) === this.keyOf(type);
  }

  choose(type: ExpiryType): void {
    this.activeId.set(this.keyOf(type));
    this.selected.set(new Set());
    this.success.set('');
  }

  toggle(employeeId: string): void {
    const next = new Set(this.selected());
    if (next.has(employeeId)) next.delete(employeeId);
    else next.add(employeeId);
    this.selected.set(next);
  }

  toggleAll(): void {
    const type = this.active();
    this.selected.set(this.allSelected() || !type ? new Set() : new Set(type.employees.map((row) => row.employeeId)));
  }

  statusLabel(type: ExpiryType): string {
    switch (type.status) {
      case 'PASSED':
        return 'Échéance passée';
      case 'REMINDER':
        return 'Période de rappel';
      default:
        return 'À venir';
    }
  }

  countdown(type: ExpiryType): string {
    if (type.daysLeft < 0) return `il y a ${-type.daysLeft} j`;
    if (type.daysLeft === 0) return 'aujourd’hui';
    return `dans ${type.daysLeft} j`;
  }

  date(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(value.length === 10 ? `${value}T00:00:00Z` : value),
    );
  }

  send(): void {
    const type = this.active();
    if (!type || !type.employees.length || this.sending()) return;
    const employeeIds = this.selected().size ? [...this.selected()] : undefined;
    this.sending.set(true);
    this.error.set('');
    this.success.set('');
    this.api
      .remindBalances(type.id, {
        employeeIds,
        message: this.message.trim() || undefined,
        ...(type.companyId ? { companyId: type.companyId } : {}),
      }).subscribe({
      next: (result) => {
        this.sending.set(false);
        this.message = '';
        this.selected.set(new Set());
        this.success.set(
          `${result.notified} employé(s) prévenu(s) pour « ${type.name} ».${
            result.withoutAccount.length ? ` Sans compte utilisateur (non prévenus) : ${result.withoutAccount.join(', ')}.` : ''
          }`,
        );
        this.load();
      },
      error: (error: unknown) => {
        this.sending.set(false);
        this.error.set(apiErrorMessage(error, 'Le rappel n’a pas pu être envoyé.'));
      },
    });
  }

  private load(): void {
    this.loading.set(true);
    this.api.expiry(new Date().getFullYear()).subscribe({
      next: (overview) => {
        this.overview.set(overview);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les soldes à échéance.'));
      },
    });
  }
}
