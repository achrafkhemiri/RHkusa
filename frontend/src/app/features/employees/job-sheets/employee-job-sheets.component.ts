import { DatePipe } from '@angular/common';
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { apiErrorMessage } from '../../../core/http-error';
import {
  JobSheet,
  JobSheetAssignment,
  JobSheetsApiService,
  SheetTarget,
} from '../../../core/job-sheets/job-sheets-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { printSheet } from '../../../shared/rich-text/rich-text';
import { RichTextViewComponent } from '../../../shared/rich-text/rich-text-view.component';
import { JobSheetPickerComponent } from './job-sheet-picker.component';

interface HistoryEvent {
  key: string;
  kind: 'assigned' | 'removed';
  date: string;
  by: string | null;
  title: string;
  code: string;
}

/** Historique : chaque attribution et chaque retrait, du plus récent au plus ancien. */
export function jobSheetHistory(assignments: readonly JobSheetAssignment[]): HistoryEvent[] {
  return assignments
    .flatMap((assignment): HistoryEvent[] => [
      {
        key: `${assignment.id}-a`,
        kind: 'assigned',
        date: assignment.assignedAt,
        by: assignment.assignedBy,
        title: assignment.sheet.title,
        code: assignment.sheet.code,
      },
      ...(assignment.removedAt
        ? [
            {
              key: `${assignment.id}-r`,
              kind: 'removed' as const,
              date: assignment.removedAt,
              by: assignment.removedBy,
              title: assignment.sheet.title,
              code: assignment.sheet.code,
            },
          ]
        : []),
    ])
    .sort((a, b) => b.date.localeCompare(a.date));
}

/** Dossier de l'employé › Fiches : fiches attribuées, attribution, retrait et historique. */
@Component({
  selector: 'app-employee-job-sheets',
  imports: [DatePipe, JobSheetPickerComponent, RichTextViewComponent],
  styleUrls: ['../../../shared/page.scss', './employee-job-sheets.component.scss'],
  template: `
    <section class="sheets-panel">
      <header class="panel-heading">
        <div>
          <h3>Fiches fonctionnelles</h3>
          <p>Fiches que l’employé consulte dans son espace « Fiches fonctionnelles ».</p>
        </div>
        @if (canManage()) {
          <button type="button" class="button button-primary" (click)="openPicker()">
            Attribuer des fiches
          </button>
        }
      </header>

      @if (error()) {
        <div class="notice notice-error" role="alert">{{ error() }}</div>
      }

      @if (loading()) {
        <div class="loading-card" role="status"><span class="loading-dot"></span> Chargement…</div>
      } @else {
        <ul class="assigned-list">
          @for (assignment of active(); track assignment.id) {
            <li class="assigned-card">
              <div class="assigned-text">
                <small>{{ assignment.sheet.category.name }} · {{ assignment.sheet.code }}</small>
                <strong>{{ assignment.sheet.title }}</strong>
                <span>
                  Attribuée le {{ assignment.assignedAt | date: 'dd/MM/yyyy' }}
                  @if (assignment.assignedBy) {
                    par {{ assignment.assignedBy }}
                  }
                  @if (assignment.sheet.status !== 'ACTIVE') {
                    ·
                    <em>{{
                      assignment.sheet.status === 'ARCHIVED'
                        ? 'archivée : l’employé ne la voit plus'
                        : 'en brouillon : l’employé ne la voit pas'
                    }}</em>
                  }
                </span>
              </div>
              <div class="row-actions">
                <button type="button" class="button button-secondary" (click)="view(assignment)">
                  Consulter
                </button>
                @if (canManage()) {
                  <button
                    type="button"
                    class="action-icon action-danger"
                    title="Retirer la fiche"
                    [attr.aria-label]="'Retirer la fiche ' + assignment.sheet.title"
                    (click)="removeSheet(assignment)"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 6 12 12M18 6 6 18" />
                    </svg>
                  </button>
                }
              </div>
            </li>
          } @empty {
            <li class="empty-state">Aucune fiche attribuée.</li>
          }
        </ul>

        @if (history().length) {
          <h4 class="history-title">Historique des attributions</h4>
          <ol class="sheet-history">
            @for (event of history(); track event.key) {
              <li [class]="'is-' + event.kind">
                <span class="history-dot" aria-hidden="true"></span>
                <div>
                  <strong
                    >{{ event.kind === 'assigned' ? 'Attribuée' : 'Retirée' }} :
                    {{ event.title }}</strong
                  >
                  <small
                    >{{ event.date | date: 'dd/MM/yyyy HH:mm' }}
                    @if (event.by) {
                      · {{ event.by }}
                    }
                    · {{ event.code }}</small
                  >
                </div>
              </li>
            }
          </ol>
        }
      }
    </section>

    <dialog #pickerDialog class="app-dialog" aria-labelledby="picker-title">
      <div class="dialog-card">
        <header class="dialog-heading">
          <div>
            <h2 id="picker-title">Attribuer des fiches</h2>
            <p>
              Les fiches suggérées correspondent au poste, au département ou à la fonction de
              l’employé.
            </p>
          </div>
          <button
            type="button"
            class="icon-button"
            aria-label="Fermer"
            (click)="pickerDialog.close()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <div class="picker-scroll">
          <app-job-sheet-picker
            [sheets]="catalog()"
            [target]="target()"
            [exclude]="activeIds()"
            [(selected)]="picked"
          />
        </div>
        @if (error()) {
          <p class="notice notice-error" role="alert">{{ error() }}</p>
        }
        <footer class="dialog-footer">
          <button type="button" class="button button-secondary" (click)="pickerDialog.close()">
            Annuler
          </button>
          <button
            type="button"
            class="button button-primary"
            [disabled]="!picked().length || saving()"
            (click)="assignPicked()"
          >
            {{ saving() ? 'Attribution…' : 'Attribuer (' + picked().length + ')' }}
          </button>
        </footer>
      </div>
    </dialog>

    <dialog #viewDialog class="app-dialog view-dialog" aria-labelledby="view-title">
      <div class="dialog-card">
        @if (viewed(); as sheet) {
          <header class="dialog-heading">
            <div>
              <h2 id="view-title">{{ sheet.title }}</h2>
              <p>{{ sheet.category.name }} · {{ sheet.code }} · version {{ sheet.version }}</p>
            </div>
            <button
              type="button"
              class="icon-button"
              aria-label="Fermer"
              (click)="viewDialog.close()"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </header>
          <div class="view-scroll">
            <app-rich-text-view [html]="sheet.contentHtml ?? ''" />
          </div>
          <footer class="dialog-footer">
            <button type="button" class="button button-secondary" (click)="print(sheet)">
              Imprimer / PDF
            </button>
            <button type="button" class="button button-primary" (click)="viewDialog.close()">
              Fermer
            </button>
          </footer>
        }
      </div>
    </dialog>
  `,
})
export class EmployeeJobSheetsComponent {
  private readonly api = inject(JobSheetsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly pickerDialog = viewChild.required<ElementRef<HTMLDialogElement>>('pickerDialog');
  private readonly viewDialog = viewChild.required<ElementRef<HTMLDialogElement>>('viewDialog');

  readonly employeeId = input.required<string>();
  readonly employeeName = input('');
  readonly canManage = input(false);
  readonly target = input<SheetTarget>({});

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly assignments = signal<JobSheetAssignment[]>([]);
  readonly catalog = signal<JobSheet[]>([]);
  readonly picked = signal<string[]>([]);
  readonly viewed = signal<JobSheet | null>(null);

  readonly active = computed(() =>
    this.assignments().filter((assignment) => !assignment.removedAt),
  );
  readonly activeIds = computed(() => this.active().map((assignment) => assignment.sheet.id));
  readonly history = computed(() => jobSheetHistory(this.assignments()));

  constructor() {
    effect(() => {
      const id = this.employeeId();
      untracked(() => this.load(id));
    });
  }

  private load(employeeId: string): void {
    this.loading.set(true);
    this.api.employeeSheets(employeeId).subscribe({
      next: (assignments) => {
        this.assignments.set(assignments);
        this.loading.set(false);
        this.error.set('');
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(
          apiErrorMessage(error, 'Les fiches de l’employé n’ont pas pu être chargées.'),
        );
      },
    });
  }

  openPicker(): void {
    this.picked.set([]);
    this.pickerDialog().nativeElement.showModal();
    this.api.list().subscribe({
      next: (sheets) => this.catalog.set(sheets),
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'Les fiches n’ont pas pu être chargées.')),
    });
  }

  assignPicked(): void {
    this.save([...this.activeIds(), ...this.picked()], () =>
      this.pickerDialog().nativeElement.close(),
    );
  }

  async removeSheet(assignment: JobSheetAssignment): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Retirer la fiche ?',
      message: `« ${assignment.sheet.title} » ne sera plus visible par ${this.employeeName() || 'l’employé'}. Le retrait reste dans l’historique.`,
      confirmLabel: 'Retirer',
      tone: 'danger',
    });
    if (!confirmed) return;
    this.save(this.activeIds().filter((id) => id !== assignment.sheet.id));
  }

  private save(sheetIds: string[], done?: () => void): void {
    this.saving.set(true);
    this.api.setEmployeeSheets(this.employeeId(), sheetIds).subscribe({
      next: (assignments) => {
        this.saving.set(false);
        this.assignments.set(assignments);
        this.error.set('');
        done?.();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'Les fiches n’ont pas pu être enregistrées.'));
      },
    });
  }

  view(assignment: JobSheetAssignment): void {
    this.api.get(assignment.sheet.id).subscribe({
      next: (sheet) => {
        this.viewed.set(sheet);
        this.viewDialog().nativeElement.showModal();
      },
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'La fiche n’a pas pu être ouverte.')),
    });
  }

  print(sheet: JobSheet): void {
    printSheet({ ...sheet, contentHtml: sheet.contentHtml ?? '' });
  }
}
