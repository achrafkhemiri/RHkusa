import { DatePipe } from '@angular/common';
import { Component, computed, ElementRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import {
  DepartmentOption,
  EmployeesApiService,
  QualificationValue,
  RoleOption,
} from '../../../core/employees/employees-api.service';
import { apiErrorMessage } from '../../../core/http-error';
import {
  JOB_SHEET_STATUS_LABELS,
  JobSheet,
  JobSheetAssignee,
  JobSheetCategory,
  JobSheetPayload,
  JobSheetsApiService,
  JobSheetStatus,
} from '../../../core/job-sheets/job-sheets-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { RichTextEditorComponent } from '../../../shared/rich-text/rich-text-editor.component';
import { RichTextViewComponent } from '../../../shared/rich-text/rich-text-view.component';
import {
  foldText,
  hasRichContent,
  printSheet,
  sanitizeRichText,
} from '../../../shared/rich-text/rich-text';

type StatusFilter = 'ALL' | JobSheetStatus;

interface SheetDraft {
  id: string | null;
  code: string;
  title: string;
  summary: string;
  categoryId: string;
  contentHtml: string;
  status: JobSheetStatus;
  allowDownload: boolean;
  roleIds: string[];
  departmentIds: string[];
  qualificationIds: string[];
}

const EMPTY_DRAFT: SheetDraft = {
  id: null,
  code: '',
  title: '',
  summary: '',
  categoryId: '',
  contentHtml: '',
  status: 'ACTIVE',
  allowDownload: true,
  roleIds: [],
  departmentIds: [],
  qualificationIds: [],
};

/** Liste de ciblage (postes, départements, spécialités) du formulaire. */
type TargetKey = 'roleIds' | 'departmentIds' | 'qualificationIds';

/**
 * Configuration › Fiches fonctionnelles : catégories, fiches (contenu riche), statut
 * (brouillon, active, archivée), duplication, impression, et qui a chaque fiche.
 */
@Component({
  selector: 'app-job-sheets-config',
  imports: [DatePipe, FormsModule, RichTextEditorComponent, RichTextViewComponent],
  styleUrls: [
    '../../../shared/page.scss',
    '../configuration.scss',
    './job-sheets-config.component.scss',
  ],
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Fiches fonctionnelles</h1>
        <p>
          Fiches de poste, missions, règles professionnelles, procédures… Rédigez-les ici, puis
          attribuez-les aux employés depuis leur dossier ou dès leur création.
        </p>
      </div>
      @if (canManage()) {
        <div class="heading-actions">
          <button class="button button-secondary" type="button" (click)="openCategories()">
            Catégories
          </button>
          <button
            class="button button-primary"
            type="button"
            (click)="newSheet()"
            [disabled]="!categories().length"
          >
            Nouvelle fiche
          </button>
        </div>
      }
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }

    <section class="kpi-grid sheet-kpis">
      @for (kpi of kpis(); track kpi.label) {
        <button
          type="button"
          class="kpi sheet-kpi"
          [class]="kpi.tone"
          [class.is-selected]="status() === kpi.filter"
          (click)="status.set(kpi.filter)"
        >
          <span class="kpi-icon" aria-hidden="true">{{ kpi.icon }}</span>
          <span class="kpi-text"
            ><strong>{{ kpi.value }}</strong
            ><small>{{ kpi.label }}</small></span
          >
        </button>
      }
    </section>

    <section class="content-card sheet-filters">
      <label class="field sheet-search">
        <span>Rechercher</span>
        <input
          type="search"
          placeholder="Titre, code, résumé…"
          [ngModel]="query()"
          (ngModelChange)="query.set($event)"
        />
      </label>
      <label class="field">
        <span>Catégorie</span>
        <select [ngModel]="categoryFilter()" (ngModelChange)="categoryFilter.set($event)">
          <option value="">Toutes les catégories</option>
          @for (category of categories(); track category.id) {
            <option [value]="category.id">{{ category.name }}</option>
          }
        </select>
      </label>
    </section>

    @if (loading()) {
      <div class="loading-card" role="status">
        <span class="loading-dot"></span> Chargement des fiches…
      </div>
    } @else {
      <section class="sheet-groups">
        @for (group of groups(); track group.category.id) {
          <article class="content-card sheet-group">
            <header class="sheet-group-heading">
              <h2>{{ group.category.name }}</h2>
              <span class="sheet-count">{{ group.sheets.length }}</span>
            </header>
            <ul class="sheet-list">
              @for (sheet of group.sheets; track sheet.id) {
                <li class="sheet-row" [class.is-archived]="sheet.status === 'ARCHIVED'">
                  <button type="button" class="sheet-main" (click)="openSheet(sheet)">
                    <span class="sheet-code">{{ sheet.code }}</span>
                    <strong>{{ sheet.title }}</strong>
                    @if (sheet.summary) {
                      <small>{{ sheet.summary }}</small>
                    }
                  </button>
                  <div class="sheet-meta">
                    <span class="status-pill sheet-status-{{ sheet.status }}">{{
                      statusLabels[sheet.status]
                    }}</span>
                    <button
                      type="button"
                      class="sheet-assigned"
                      (click)="openAssignees(sheet)"
                      [attr.aria-label]="'Employés ayant la fiche ' + sheet.title"
                    >
                      {{ sheet.assignedCount ?? 0 }} employé{{
                        (sheet.assignedCount ?? 0) > 1 ? 's' : ''
                      }}
                    </button>
                    <small class="sheet-updated"
                      >v{{ sheet.version }} · {{ sheet.updatedAt | date: 'dd/MM/yyyy' }}</small
                    >
                  </div>
                  <div class="row-actions">
                    <button
                      type="button"
                      class="action-icon"
                      title="Imprimer ou enregistrer en PDF"
                      aria-label="Imprimer ou enregistrer en PDF"
                      (click)="print(sheet)"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"
                        />
                        <path d="M7 14h10v7H7z" />
                      </svg>
                    </button>
                    @if (canManage()) {
                      <button
                        type="button"
                        class="action-icon"
                        title="Dupliquer"
                        aria-label="Dupliquer"
                        (click)="duplicate(sheet)"
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <rect x="9" y="9" width="12" height="12" rx="2" />
                          <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
                        </svg>
                      </button>
                      @if (sheet.status === 'ARCHIVED') {
                        <button
                          type="button"
                          class="action-icon"
                          title="Restaurer"
                          aria-label="Restaurer"
                          (click)="setStatus(sheet, 'ACTIVE')"
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                            <path d="M3 3v5h5" />
                          </svg>
                        </button>
                      } @else {
                        <button
                          type="button"
                          class="action-icon"
                          title="Archiver"
                          aria-label="Archiver"
                          (click)="setStatus(sheet, 'ARCHIVED')"
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <rect x="3" y="4" width="18" height="4" rx="1" />
                            <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
                          </svg>
                        </button>
                      }
                      <button
                        type="button"
                        class="action-icon action-danger"
                        title="Supprimer"
                        aria-label="Supprimer"
                        (click)="remove(sheet)"
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                        </svg>
                      </button>
                    }
                  </div>
                </li>
              }
            </ul>
          </article>
        } @empty {
          <div class="content-card empty-state">
            @if (sheets().length) {
              Aucune fiche ne correspond à ces filtres.
            } @else if (canManage()) {
              Aucune fiche pour l’instant. Créez la première avec « Nouvelle fiche ».
            } @else {
              Aucune fiche fonctionnelle pour l’instant.
            }
          </div>
        }
      </section>
    }

    <!-- Fiche : modification (gestion) ou lecture -->
    <dialog
      #sheetDialog
      class="app-dialog sheet-dialog"
      aria-labelledby="sheet-dialog-title"
      (close)="onSheetDialogClosed()"
      (cancel)="$event.preventDefault(); closeSheet()"
    >
      @let current = draft();
      <div class="dialog-card sheet-dialog-card">
        <header class="dialog-heading">
          <div>
            <h2 id="sheet-dialog-title">
              @if (!canManage()) {
                {{ current.title }}
              } @else if (current.id) {
                Modifier la fiche
              } @else {
                Nouvelle fiche
              }
            </h2>
            <p>{{ current.code || 'Le code est attribué à l’enregistrement.' }}</p>
          </div>
          <div class="sheet-dialog-tools">
            @if (canManage()) {
              <div class="segmented" role="tablist" aria-label="Affichage">
                <button
                  type="button"
                  role="tab"
                  [class.is-active]="!preview()"
                  [attr.aria-selected]="!preview()"
                  (click)="preview.set(false)"
                >
                  Modifier
                </button>
                <button
                  type="button"
                  role="tab"
                  [class.is-active]="preview()"
                  [attr.aria-selected]="preview()"
                  (click)="preview.set(true)"
                >
                  Aperçu
                </button>
              </div>
            }
            <button type="button" class="icon-button" aria-label="Fermer" (click)="closeSheet()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </div>
        </header>

        @if (canManage() && !preview()) {
          <div class="sheet-form">
            <div class="sheet-fields">
              <label class="field sheet-title-field">
                <span>Titre <span class="required">*</span></span>
                <input
                  [ngModel]="current.title"
                  (ngModelChange)="patch({ title: $event })"
                  maxlength="160"
                  placeholder="Ex : Fiche de poste — Comptable"
                />
              </label>
              <label class="field">
                <span>Catégorie <span class="required">*</span></span>
                <select
                  [ngModel]="current.categoryId"
                  (ngModelChange)="patch({ categoryId: $event })"
                >
                  @for (category of categories(); track category.id) {
                    <option [value]="category.id">{{ category.name }}</option>
                  }
                </select>
              </label>
              <label class="field">
                <span>Statut</span>
                <select [ngModel]="current.status" (ngModelChange)="patch({ status: $event })">
                  <option value="DRAFT">Brouillon (non attribuable)</option>
                  <option value="ACTIVE">Active</option>
                  <option value="ARCHIVED">Archivée</option>
                </select>
              </label>
              <label class="field sheet-summary-field">
                <span>Résumé</span>
                <input
                  [ngModel]="current.summary"
                  (ngModelChange)="patch({ summary: $event })"
                  maxlength="500"
                  placeholder="Une phrase pour présenter la fiche (facultatif)"
                />
              </label>
            </div>

            <app-rich-text-editor
              label="Contenu de la fiche"
              minHeight="22rem"
              maxHeight="55vh"
              [value]="current.contentHtml"
              (valueChange)="patch({ contentHtml: $event })"
            />

            <details class="sheet-options">
              <summary>Diffusion et suggestions</summary>
              <label class="check-row">
                <input
                  type="checkbox"
                  [ngModel]="current.allowDownload"
                  (ngModelChange)="patch({ allowDownload: $event })"
                />
                <span>Les employés peuvent l’imprimer ou l’enregistrer en PDF</span>
              </label>
              <p class="field-hint">
                À la création d’un employé, la fiche est suggérée quand son poste, son département
                ou sa fonction correspond.
              </p>
              <div class="target-grid">
                @for (target of targets(); track target.key) {
                  <fieldset class="target-list">
                    <legend>{{ target.label }}</legend>
                    @for (option of target.options; track option.id) {
                      <label class="check-row">
                        <input
                          type="checkbox"
                          [checked]="current[target.key].includes(option.id)"
                          (change)="toggleTarget(target.key, option.id)"
                        />
                        <span>{{ option.label }}</span>
                      </label>
                    } @empty {
                      <small class="field-hint">Aucune valeur.</small>
                    }
                  </fieldset>
                }
              </div>
            </details>
          </div>
        } @else {
          <div class="sheet-reading">
            @if (current.summary) {
              <p class="sheet-lead">{{ current.summary }}</p>
            }
            <app-rich-text-view [html]="current.contentHtml" />
          </div>
        }

        @if (formError()) {
          <p class="notice notice-error" role="alert">{{ formError() }}</p>
        }

        <footer class="dialog-footer">
          <button
            type="button"
            class="button button-secondary"
            (click)="printDraft()"
            [disabled]="!hasContent()"
          >
            Imprimer / PDF
          </button>
          <span class="footer-spacer"></span>
          <button type="button" class="button button-secondary" (click)="closeSheet()">
            {{ canManage() ? 'Annuler' : 'Fermer' }}
          </button>
          @if (canManage()) {
            <button
              type="button"
              class="button button-primary"
              (click)="save()"
              [disabled]="saving()"
            >
              {{ saving() ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          }
        </footer>
      </div>
    </dialog>

    <!-- Catégories -->
    <dialog
      #categoryDialog
      class="app-dialog category-dialog"
      aria-labelledby="category-dialog-title"
    >
      <div class="dialog-card">
        <header class="dialog-heading">
          <div>
            <h2 id="category-dialog-title">Catégories de fiches</h2>
            <p>Créez vos propres types de fiches ; l’ordre est celui de l’affichage.</p>
          </div>
          <button
            type="button"
            class="icon-button"
            aria-label="Fermer"
            (click)="categoryDialog.close()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>
        <ul class="category-list">
          @for (category of categories(); track category.id; let first = $first; let last = $last) {
            <li class="category-row">
              <input
                class="category-name"
                [value]="category.name"
                maxlength="80"
                [attr.aria-label]="'Nom de la catégorie ' + category.name"
                (change)="renameCategory(category, $any($event.target))"
              />
              <small
                >{{ category.sheetCount ?? 0 }} fiche{{
                  (category.sheetCount ?? 0) > 1 ? 's' : ''
                }}</small
              >
              <div class="row-actions">
                <button
                  type="button"
                  class="action-icon"
                  title="Monter"
                  aria-label="Monter"
                  [disabled]="first"
                  (click)="moveCategory(category, -1)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
                </button>
                <button
                  type="button"
                  class="action-icon"
                  title="Descendre"
                  aria-label="Descendre"
                  [disabled]="last"
                  (click)="moveCategory(category, 1)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                </button>
                <button
                  type="button"
                  class="action-icon action-danger"
                  title="Supprimer"
                  aria-label="Supprimer"
                  [disabled]="(category.sheetCount ?? 0) > 0"
                  (click)="deleteCategory(category)"
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                  </svg>
                </button>
              </div>
            </li>
          }
        </ul>
        <form class="category-add" (ngSubmit)="addCategory()">
          <input
            name="newCategory"
            [ngModel]="newCategory()"
            (ngModelChange)="newCategory.set($event)"
            maxlength="80"
            placeholder="Nouvelle catégorie (ex : Sécurité au travail)"
            aria-label="Nouvelle catégorie"
          />
          <button
            class="button button-primary"
            type="submit"
            [disabled]="newCategory().trim().length < 2"
          >
            Ajouter
          </button>
        </form>
        @if (categoryError()) {
          <p class="notice notice-error" role="alert">{{ categoryError() }}</p>
        }
      </div>
    </dialog>

    <!-- Employés ayant la fiche -->
    <dialog
      #assigneeDialog
      class="app-dialog archive-dialog"
      aria-labelledby="assignee-dialog-title"
    >
      <div class="dialog-card">
        <header class="dialog-heading">
          <div>
            <h2 id="assignee-dialog-title">{{ assigneeSheet()?.title }}</h2>
            <p>
              Employés à qui la fiche est attribuée. Attribuez ou retirez-la depuis le dossier de
              l’employé.
            </p>
          </div>
          <button
            type="button"
            class="icon-button"
            aria-label="Fermer"
            (click)="assigneeDialog.close()"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
          </button>
        </header>
        @if (assignees(); as list) {
          <ul class="assignee-list">
            @for (item of list; track item.id) {
              <li>
                <strong>{{ item.employee.firstName }} {{ item.employee.lastName }}</strong>
                <small
                  >{{ item.employee.employeeNumber }} · depuis le
                  {{ item.assignedAt | date: 'dd/MM/yyyy' }}</small
                >
              </li>
            } @empty {
              <li class="empty-state">Personne n’a encore cette fiche.</li>
            }
          </ul>
        } @else {
          <div class="loading-card" role="status">
            <span class="loading-dot"></span> Chargement…
          </div>
        }
      </div>
    </dialog>
  `,
})
export class JobSheetsConfigComponent implements OnInit {
  private readonly api = inject(JobSheetsApiService);
  private readonly employeesApi = inject(EmployeesApiService);
  private readonly auth = inject(AuthService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  private readonly sheetDialog = viewChild.required<ElementRef<HTMLDialogElement>>('sheetDialog');
  private readonly categoryDialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('categoryDialog');
  private readonly assigneeDialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('assigneeDialog');

  readonly statusLabels = JOB_SHEET_STATUS_LABELS;
  readonly canManage = computed(() =>
    Boolean(this.auth.user()?.permissions.includes('jobsheet.manage')),
  );

  readonly loading = signal(true);
  readonly error = signal('');
  readonly sheets = signal<JobSheet[]>([]);
  readonly categories = signal<JobSheetCategory[]>([]);
  readonly roles = signal<RoleOption[]>([]);
  readonly departments = signal<DepartmentOption[]>([]);
  readonly qualifications = signal<QualificationValue[]>([]);

  readonly query = signal('');
  readonly categoryFilter = signal('');
  readonly status = signal<StatusFilter>('ALL');

  readonly draft = signal<SheetDraft>(EMPTY_DRAFT);
  /** Contenu chargé à l'ouverture : sert à savoir si des modifications seraient perdues. */
  private openedSnapshot = '';
  readonly preview = signal(false);
  readonly saving = signal(false);
  readonly formError = signal('');

  readonly newCategory = signal('');
  readonly categoryError = signal('');

  readonly assigneeSheet = signal<JobSheet | null>(null);
  readonly assignees = signal<JobSheetAssignee[] | null>(null);

  readonly kpis = computed(() => {
    const sheets = this.sheets();
    const count = (status: JobSheetStatus) =>
      sheets.filter((sheet) => sheet.status === status).length;
    return [
      {
        label: 'Fiches',
        value: sheets.length,
        icon: '▤',
        tone: 'kpi-blue',
        filter: 'ALL' as StatusFilter,
      },
      {
        label: 'Actives',
        value: count('ACTIVE'),
        icon: '✓',
        tone: 'kpi-green',
        filter: 'ACTIVE' as StatusFilter,
      },
      {
        label: 'Brouillons',
        value: count('DRAFT'),
        icon: '✎',
        tone: 'kpi-violet',
        filter: 'DRAFT' as StatusFilter,
      },
      {
        label: 'Archivées',
        value: count('ARCHIVED'),
        icon: '▣',
        tone: 'kpi-grey',
        filter: 'ARCHIVED' as StatusFilter,
      },
    ];
  });

  readonly filtered = computed(() => {
    const needle = foldText(this.query().trim());
    const category = this.categoryFilter();
    const status = this.status();
    return this.sheets().filter(
      (sheet) =>
        (status === 'ALL' || sheet.status === status) &&
        (!category || sheet.category.id === category) &&
        (!needle ||
          foldText(`${sheet.code} ${sheet.title} ${sheet.summary ?? ''}`).includes(needle)),
    );
  });

  /** Fiches regroupées par catégorie, dans l'ordre des catégories. */
  readonly groups = computed(() => {
    const sheets = this.filtered();
    return this.categories()
      .map((category) => ({
        category,
        sheets: sheets
          .filter((sheet) => sheet.category.id === category.id)
          .sort((a, b) => a.title.localeCompare(b.title, 'fr')),
      }))
      .filter((group) => group.sheets.length);
  });

  readonly targets = computed(() => [
    {
      key: 'roleIds' as TargetKey,
      label: 'Postes',
      options: this.roles().map((role) => ({ id: role.id, label: role.name })),
    },
    {
      key: 'departmentIds' as TargetKey,
      label: 'Départements',
      options: this.departments().map((department) => ({
        id: department.id,
        label: department.name,
      })),
    },
    {
      key: 'qualificationIds' as TargetKey,
      label: 'Fonctions (spécialités)',
      options: this.qualifications().map((qualification) => ({
        id: qualification.id,
        label: qualification.label,
      })),
    },
  ]);

  readonly hasContent = computed(() => hasRichContent(this.draft().contentHtml));

  ngOnInit(): void {
    this.load();
    if (this.canManage()) {
      // Listes de ciblage : facultatives (sans droit de lecture des employés, pas de suggestions).
      this.employeesApi
        .referenceData()
        .pipe(catchError(() => of(null)))
        .subscribe((data) => {
          if (!data) return;
          this.roles.set(data.roles);
          this.departments.set(data.departments);
          this.qualifications.set(data.qualifications);
        });
    }
  }

  load(): void {
    this.loading.set(true);
    forkJoin({ sheets: this.api.list(), categories: this.api.categories() }).subscribe({
      next: ({ sheets, categories }) => {
        this.sheets.set(sheets);
        this.categories.set(categories);
        this.loading.set(false);
        this.error.set('');
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(
          apiErrorMessage(error, 'Les fiches fonctionnelles n’ont pas pu être chargées.'),
        );
      },
    });
  }

  private reloadCategories(): void {
    this.api.categories().subscribe((categories) => this.categories.set(categories));
  }

  // ── Fiche ──

  newSheet(): void {
    this.openDraft({
      ...EMPTY_DRAFT,
      categoryId: this.categoryFilter() || (this.categories()[0]?.id ?? ''),
    });
  }

  openSheet(sheet: JobSheet): void {
    this.api.get(sheet.id).subscribe({
      next: (full) =>
        this.openDraft({
          id: full.id,
          code: full.code,
          title: full.title,
          summary: full.summary ?? '',
          categoryId: full.categoryId,
          contentHtml: full.contentHtml ?? '',
          status: full.status,
          allowDownload: full.allowDownload,
          roleIds: full.roleIds,
          departmentIds: full.departmentIds,
          qualificationIds: full.qualificationIds,
        }),
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'La fiche n’a pas pu être ouverte.')),
    });
  }

  private openDraft(draft: SheetDraft): void {
    this.draft.set(draft);
    this.openedSnapshot = JSON.stringify(draft);
    this.preview.set(false);
    this.formError.set('');
    const dialog = this.sheetDialog().nativeElement;
    if (!dialog.open) dialog.showModal();
  }

  patch(changes: Partial<SheetDraft>): void {
    this.draft.update((draft) => ({ ...draft, ...changes }));
  }

  toggleTarget(key: TargetKey, id: string): void {
    this.draft.update((draft) => ({
      ...draft,
      [key]: draft[key].includes(id)
        ? draft[key].filter((value) => value !== id)
        : [...draft[key], id],
    }));
  }

  async closeSheet(): Promise<void> {
    const dialog = this.sheetDialog().nativeElement;
    const changed = this.canManage() && JSON.stringify(this.draft()) !== this.openedSnapshot;
    if (
      changed &&
      !(await this.confirmDialog.confirm({
        title: 'Abandonner les modifications ?',
        message: 'Les modifications de cette fiche ne sont pas enregistrées.',
        confirmLabel: 'Abandonner',
        tone: 'danger',
      }))
    ) {
      return;
    }
    dialog.close();
  }

  onSheetDialogClosed(): void {
    this.preview.set(false);
  }

  save(): void {
    const draft = this.draft();
    const contentHtml = sanitizeRichText(draft.contentHtml);
    if (draft.title.trim().length < 2)
      return this.formError.set('Donnez un titre à la fiche (2 caractères au moins).');
    if (!draft.categoryId) return this.formError.set('Choisissez une catégorie.');
    if (!hasRichContent(contentHtml)) return this.formError.set('Rédigez le contenu de la fiche.');
    const payload: JobSheetPayload = {
      title: draft.title.trim(),
      summary: draft.summary.trim() || null,
      categoryId: draft.categoryId,
      contentHtml,
      status: draft.status,
      allowDownload: draft.allowDownload,
      roleIds: draft.roleIds,
      departmentIds: draft.departmentIds,
      qualificationIds: draft.qualificationIds,
    };
    this.saving.set(true);
    this.formError.set('');
    const request = draft.id ? this.api.update(draft.id, payload) : this.api.create(payload);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.openedSnapshot = JSON.stringify(this.draft());
        this.sheetDialog().nativeElement.close();
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.formError.set(apiErrorMessage(error, 'La fiche n’a pas pu être enregistrée.'));
      },
    });
  }

  print(sheet: JobSheet): void {
    this.api.get(sheet.id).subscribe({
      next: (full) => printSheet({ ...full, contentHtml: full.contentHtml ?? '' }),
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'La fiche n’a pas pu être imprimée.')),
    });
  }

  printDraft(): void {
    const draft = this.draft();
    const category = this.categories().find((item) => item.id === draft.categoryId);
    const existing = this.sheets().find((sheet) => sheet.id === draft.id);
    printSheet({
      code: draft.code || 'Nouvelle fiche',
      title: draft.title || 'Sans titre',
      summary: draft.summary,
      category: { name: category?.name ?? '' },
      version: existing?.version ?? 1,
      updatedAt: existing?.updatedAt ?? new Date().toISOString(),
      contentHtml: draft.contentHtml,
    });
  }

  duplicate(sheet: JobSheet): void {
    this.api.duplicate(sheet.id).subscribe({
      next: (copy) => {
        this.load();
        this.openSheet(copy);
      },
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'La fiche n’a pas pu être dupliquée.')),
    });
  }

  async setStatus(sheet: JobSheet, status: JobSheetStatus): Promise<void> {
    if (
      status === 'ARCHIVED' &&
      !(await this.confirmDialog.confirm({
        title: 'Archiver la fiche ?',
        message: `« ${sheet.title} » ne pourra plus être attribuée et disparaîtra de l’espace des employés. Vous pourrez la restaurer.`,
        confirmLabel: 'Archiver',
      }))
    ) {
      return;
    }
    this.api.update(sheet.id, { status }).subscribe({
      next: () => this.load(),
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'Le statut n’a pas pu être modifié.')),
    });
  }

  async remove(sheet: JobSheet): Promise<void> {
    if (
      !(await this.confirmDialog.confirm({
        title: 'Supprimer la fiche ?',
        message: `« ${sheet.title} » et son historique d’attribution seront supprimés définitivement.`,
        details:
          (sheet.assignedCount ?? 0) > 0
            ? [
                {
                  label: 'Attribuée à',
                  value: `${sheet.assignedCount} employé(s) : retirez-la d’abord, ou archivez-la`,
                },
              ]
            : undefined,
        confirmLabel: 'Supprimer',
        tone: 'danger',
      }))
    ) {
      return;
    }
    this.api.delete(sheet.id).subscribe({
      next: () => this.load(),
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'La fiche n’a pas pu être supprimée.')),
    });
  }

  openAssignees(sheet: JobSheet): void {
    this.assigneeSheet.set(sheet);
    this.assignees.set(null);
    this.assigneeDialog().nativeElement.showModal();
    this.api.assignees(sheet.id).subscribe({
      next: (list) => this.assignees.set(list),
      error: () => this.assignees.set([]),
    });
  }

  // ── Catégories ──

  openCategories(): void {
    this.categoryError.set('');
    this.newCategory.set('');
    this.categoryDialog().nativeElement.showModal();
  }

  addCategory(): void {
    const name = this.newCategory().trim();
    if (name.length < 2) return;
    this.api.createCategory({ name }).subscribe({
      next: () => {
        this.newCategory.set('');
        this.categoryError.set('');
        this.reloadCategories();
      },
      error: (error: unknown) =>
        this.categoryError.set(apiErrorMessage(error, 'La catégorie n’a pas pu être créée.')),
    });
  }

  renameCategory(category: JobSheetCategory, input: HTMLInputElement): void {
    const name = input.value.trim();
    if (name === category.name) return;
    if (name.length < 2) {
      input.value = category.name;
      return;
    }
    this.api.updateCategory(category.id, { name }).subscribe({
      next: () => {
        this.categoryError.set('');
        this.load();
      },
      error: (error: unknown) => {
        input.value = category.name;
        this.categoryError.set(apiErrorMessage(error, 'La catégorie n’a pas pu être renommée.'));
      },
    });
  }

  /** Échange la position avec la voisine (toutes les positions sont renumérotées). */
  moveCategory(category: JobSheetCategory, offset: -1 | 1): void {
    const list = [...this.categories()];
    const index = list.findIndex((item) => item.id === category.id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= list.length) return;
    [list[index], list[target]] = [list[target], list[index]];
    const changed = list.filter((item, position) => item.position !== position);
    this.categories.set(list.map((item, position) => ({ ...item, position })));
    forkJoin(
      changed.map((item) => this.api.updateCategory(item.id, { position: list.indexOf(item) })),
    ).subscribe({
      next: () => this.reloadCategories(),
      error: (error: unknown) => {
        this.categoryError.set(apiErrorMessage(error, 'L’ordre n’a pas pu être enregistré.'));
        this.reloadCategories();
      },
    });
  }

  async deleteCategory(category: JobSheetCategory): Promise<void> {
    if (
      !(await this.confirmDialog.confirm({
        title: 'Supprimer la catégorie ?',
        message: `« ${category.name} » sera supprimée.`,
        confirmLabel: 'Supprimer',
        tone: 'danger',
      }))
    ) {
      return;
    }
    this.api.deleteCategory(category.id).subscribe({
      next: () => this.reloadCategories(),
      error: (error: unknown) =>
        this.categoryError.set(apiErrorMessage(error, 'La catégorie n’a pas pu être supprimée.')),
    });
  }
}
