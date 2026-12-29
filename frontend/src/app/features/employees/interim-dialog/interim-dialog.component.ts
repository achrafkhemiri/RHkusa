import {
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import {
  EmployeeInterim,
  EmployeeRecord,
  EmployeesApiService,
} from '../../../core/employees/employees-api.service';
import { apiErrorMessage } from '../../../core/http-error';

/**
 * Binômes d'intérim d'un employé : un ou plusieurs collègues actifs de la même entreprise.
 * Chaque binôme est réciproque (ils se remplacent l'un l'autre) et apparaît dans les deux
 * profils ; à chaque congé approuvé, les binômes reçoivent la période et les jours à couvrir.
 */
@Component({
  selector: 'app-interim-dialog',
  templateUrl: './interim-dialog.component.html',
  styleUrls: ['../../../shared/page.scss', './interim-dialog.component.scss'],
})
export class InterimDialogComponent {
  private readonly api = inject(EmployeesApiService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** Employé dont on règle les binômes. */
  readonly employee = input.required<EmployeeRecord>();
  /** Employés visibles : les nouveaux binômes sont pris parmi eux. */
  readonly colleagues = input.required<EmployeeRecord[]>();
  /** Binômes enregistrés (liste complète). */
  readonly saved = output<EmployeeInterim[]>();
  readonly closed = output<void>();

  readonly search = signal('');
  /** Choix en cours ; null : ceux enregistrés. */
  private readonly choice = signal<ReadonlySet<string> | null>(null);
  readonly saving = signal(false);
  readonly error = signal('');

  readonly current = computed(() => this.employee().interims ?? []);
  readonly currentIds = computed(() => new Set(this.current().map((item) => item.id)));
  readonly selected = computed(() => this.choice() ?? this.currentIds());
  readonly hasChanges = computed(() => {
    const selected = this.selected();
    const current = this.currentIds();
    return selected.size !== current.size || [...selected].some((id) => !current.has(id));
  });

  /**
   * Collègues proposés : actifs, de la même entreprise (si elle est connue), sans l'employé.
   * Un binôme actuel reste proposé même s'il ne remplit plus ces conditions, pour être retiré.
   */
  readonly candidates = computed(() => {
    const employee = this.employee();
    const current = this.currentIds();
    const visible = this.colleagues().filter(
      (colleague) =>
        colleague.id !== employee.id &&
        (current.has(colleague.id) ||
          (colleague.status === 'ACTIVE' &&
            (!employee.companyId ||
              !colleague.companyId ||
              colleague.companyId === employee.companyId))),
    );
    // Binôme actuel absent de la liste chargée (hors de son périmètre) : il reste affiché.
    const missing = this.current()
      .filter((item) => !visible.some((colleague) => colleague.id === item.id))
      .map((item) => ({ ...item }) as EmployeeRecord);
    return [...visible, ...missing].sort(
      (a, b) =>
        Number(current.has(b.id)) - Number(current.has(a.id)) ||
        this.fullName(a).localeCompare(this.fullName(b), 'fr'),
    );
  });

  /** Recherche par nom, matricule, département ou équipe ; les cochés restent visibles. */
  readonly shownCandidates = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const selected = this.selected();
    if (!query) return this.candidates();
    return this.candidates().filter(
      (colleague) =>
        selected.has(colleague.id) ||
        `${this.fullName(colleague)} ${colleague.employeeNumber} ${colleague.department?.name ?? ''} ${colleague.team?.name ?? ''}`
          .toLocaleLowerCase()
          .includes(query),
    );
  });

  constructor() {
    afterNextRender(() => {
      const element = this.dialog().nativeElement;
      if (!element.open) element.showModal();
    });
  }

  fullName(person: { firstName: string; lastName: string }): string {
    return `${person.firstName} ${person.lastName}`;
  }

  /** « Département › Équipe » du collègue, pour le reconnaître. */
  placement(colleague: EmployeeRecord): string {
    return [colleague.department?.name, colleague.team?.name].filter(Boolean).join(' › ') || '—';
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  toggle(id: string): void {
    if (this.saving()) return;
    this.error.set('');
    const next = new Set(this.selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.choice.set(next);
  }

  clear(): void {
    if (this.saving()) return;
    this.error.set('');
    this.choice.set(new Set());
  }

  save(): void {
    if (this.saving() || !this.hasChanges()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.setInterims(this.employee().id, [...this.selected()]).subscribe({
      next: ({ interims }) => {
        this.saving.set(false);
        this.saved.emit(interims);
        this.close();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(
          apiErrorMessage(error, 'Les binômes d’intérim n’ont pas pu être enregistrés.'),
        );
      },
    });
  }

  close(): void {
    const element = this.dialog().nativeElement;
    if (element.open) element.close();
    else this.closed.emit();
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.close();
  }
}
