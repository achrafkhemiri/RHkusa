import { DatePipe } from '@angular/common';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { apiErrorMessage } from '../../../core/http-error';
import {
  ConfigurationApiService,
  HolidayPayload,
  PublicHoliday,
} from '../../../core/configuration/configuration-api.service';
import { LeaveType, LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { LeaveTypeSettingsComponent } from '../../leaves/leave-type-settings/leave-type-settings.component';

interface HolidayForm {
  name: string;
  date: string;
  isRecurring: boolean;
}

const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

/** « Congés » : types de congés (calcul des soldes) et jours fériés. */
import { PaginatorComponent, pager } from '../../../shared/pagination';

@Component({
  selector: 'app-leave-config',
  imports: [PaginatorComponent, DatePipe, FormsModule, LeaveTypeSettingsComponent],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss'],
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Congés</h1>
        <p>Les types de congés et le calcul de leur solde, et les jours fériés retirés du décompte des congés.</p>
      </div>
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }
    @if (success()) {
      <div class="notice notice-success" role="status">{{ success() }}</div>
    }

    <section class="content-card">
      <div class="scope-bar" role="tablist" aria-label="Entreprise">
        <button type="button" role="tab" [class.is-active]="scope() === ''" [attr.aria-selected]="scope() === ''" (click)="scope.set('')">Général (toutes les entreprises)</button>
        @for (company of companies(); track company.id) {
          <button type="button" role="tab" [class.is-active]="scope() === company.id" [attr.aria-selected]="scope() === company.id" (click)="scope.set(company.id)">{{ company.name }}</button>
        }
      </div>
      <p class="scope-hint">
        @if (scope() === '') {
          Types de congés et jours fériés communs : ils s’appliquent à toutes les entreprises.
        } @else {
          Configuration propre à {{ companyName(scope()) }} : ses types et jours fériés s’ajoutent aux éléments communs, qui restent visibles ici.
        }
      </p>
    </section>

    <section class="content-card">
      <app-leave-type-settings [types]="types()" [companyId]="scope()" [companyName]="companyName(scope())" (changed)="loadTypes()" />
    </section>

    <section class="content-card">
      <header class="panel-heading">
        <div>
          <h2>Jours fériés{{ scope() ? ' — ' + companyName(scope()) : '' }}</h2>
          <p>Un jour férié actif n’est pas compté dans une demande de congé. Les fêtes religieuses changent chaque année : ajoutez-les à leur date.</p>
        </div>
        <button class="button button-primary" type="button" (click)="openCreate()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          Ajouter un jour férié
        </button>
      </header>

      @if (loadingHolidays()) {
        <div class="loading-card"><span class="loading-dot"></span>Chargement…</div>
      } @else {
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Jour férié</th>
                <th scope="col">Portée</th>
                <th scope="col">Date</th>
                <th scope="col">Répétition</th>
                <th scope="col">Statut</th>
                <th scope="col" class="actions-col">Actions</th>
              </tr>
            </thead>
            <tbody>
              @for (holiday of holidaysPager.items(); track holiday.id) {
                <tr [class.is-inactive]="!holiday.isActive">
                  <td><strong>{{ holiday.name }}</strong></td>
                  <td>
                    @if (holiday.companyId) { <span class="chip chip-blue">{{ companyName(holiday.companyId) }}</span> }
                    @else { <span class="chip chip-grey">Commun</span> }
                  </td>
                  <td>{{ holiday.isRecurring ? dayMonth(holiday.date) : (holiday.date | date: 'd MMMM yyyy' : 'UTC') }}</td>
                  <td><span class="chip" [class.chip-blue]="holiday.isRecurring" [class.chip-amber]="!holiday.isRecurring">{{ holiday.isRecurring ? 'Chaque année' : 'Cette date uniquement' }}</span></td>
                  <td><span class="chip" [class.chip-green]="holiday.isActive" [class.chip-grey]="!holiday.isActive">{{ holiday.isActive ? 'Actif' : 'Désactivé' }}</span></td>
                  <td class="actions-col">
                    @if (isInherited(holiday)) {
                      <span class="muted" title="Jour férié commun : modifiable dans « Général »">Hérité</span>
                    } @else {
                    <div class="row-actions">
                      <button class="action-icon" type="button" (click)="openEdit(holiday)" [attr.aria-label]="'Modifier ' + holiday.name" title="Modifier">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                      </button>
                      <button class="action-icon" [class.is-success]="!holiday.isActive" type="button" (click)="toggleHoliday(holiday)" [disabled]="saving()" [attr.aria-label]="(holiday.isActive ? 'Désactiver ' : 'Activer ') + holiday.name" [title]="holiday.isActive ? 'Désactiver' : 'Activer'">
                            @if (holiday.isActive) { <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></svg> } @else { <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg> }
                          </button>
                      <button class="action-icon is-danger" type="button" (click)="deleteHoliday(holiday)" [disabled]="saving()" [attr.aria-label]="'Supprimer ' + holiday.name" title="Supprimer">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                      </button>
                    </div>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td class="muted" colspan="6">Aucun jour férié configuré.</td></tr>
              }
            </tbody>
          </table>
        </div>
        <app-paginator [pager]="holidaysPager" label="jours fériés" />
      }
    </section>

    <dialog #holidayDialog class="app-dialog archive-dialog" aria-labelledby="holiday-dialog-title" (close)="dialogError.set('')">
      <form class="dialog-card" (ngSubmit)="saveHoliday(holidayDialog)">
        <header class="dialog-heading">
          <div>
            <p class="section-kicker">Jours fériés</p>
            <h2 id="holiday-dialog-title">{{ editingId() ? 'Modifier le jour férié' : 'Nouveau jour férié' }}{{ scope() ? ' — ' + companyName(scope()) : ' commun' }}</h2>
          </div>
          <button class="icon-button" type="button" (click)="holidayDialog.close()" aria-label="Fermer la fenêtre" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>
        @if (dialogError()) {
          <div class="notice notice-error" role="alert">{{ dialogError() }}</div>
        }
        <div class="form-grid">
          <label class="field span-2">
            <span>Nom *</span>
            <input name="name" [(ngModel)]="form.name" maxlength="120" placeholder="Ex. Aïd el-Fitr" />
          </label>
          <label class="field span-2">
            <span>Date *</span>
            <input type="date" name="date" [(ngModel)]="form.date" [class.is-invalid]="holidayConflict()" [attr.aria-invalid]="holidayConflict() ? true : null" />
            @if (holidayConflict(); as message) { <small class="field-error" role="alert">{{ message }}</small> }
          </label>
          <label class="checkbox span-2">
            <input type="checkbox" name="isRecurring" [(ngModel)]="form.isRecurring" />
            Revient chaque année à la même date (sinon : cette date uniquement)
          </label>
        </div>
        <footer class="dialog-footer">
          <button class="button button-secondary" type="button" (click)="holidayDialog.close()">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="saving() || !!holidayConflict()">{{ saving() ? 'Enregistrement…' : 'Enregistrer' }}</button>
        </footer>
      </form>
    </dialog>
  `,
})
export class LeaveConfigComponent implements OnInit {
  /** Pagination du tableau (jours fériés). */
  readonly holidaysPager = pager(() => this.visibleHolidays());
  private readonly api = inject(ConfigurationApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly leavesApi = inject(LeavesApiService);
  private readonly holidayDialog = viewChild<ElementRef<HTMLDialogElement>>('holidayDialog');

  readonly types = signal<LeaveType[]>([]);
  readonly holidays = signal<PublicHoliday[]>([]);
  readonly companies = signal<{ id: string; name: string }[]>([]);
  /** Entreprise affichée ('' = configuration commune). */
  readonly scope = signal('');
  /** Vue générale : jours communs ; vue entreprise : les siens, puis les communs. */
  readonly visibleHolidays = computed(() => {
    const scope = this.scope();
    const all = this.holidays();
    if (!scope) return all.filter((holiday) => !holiday.companyId);
    return [
      ...all.filter((holiday) => holiday.companyId === scope),
      ...all.filter((holiday) => !holiday.companyId),
    ];
  });
  readonly loadingHolidays = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly editingId = signal<string | null>(null);

  form: HolidayForm = { name: '', date: '', isRecurring: true };

  ngOnInit(): void {
    this.loadTypes();
    this.loadHolidays();
    this.api.listCompanies().subscribe({
      next: (companies) => this.companies.set(companies),
      error: () => this.companies.set([]),
    });
  }

  companyName(id: string | null | undefined): string {
    return this.companies().find((company) => company.id === id)?.name ?? 'l’entreprise';
  }

  /** Jour férié commun affiché dans une vue entreprise : lecture seule. */
  isInherited(holiday: PublicHoliday): boolean {
    return !!this.scope() && !holiday.companyId;
  }

  loadTypes(): void {
    this.leavesApi.listTypes().subscribe({
      next: (types) => this.types.set(types),
      error: (error: unknown) =>
        this.error.set(apiErrorMessage(error, 'Impossible de charger les types de congés.')),
    });
  }

  loadHolidays(): void {
    this.loadingHolidays.set(true);
    this.api.listHolidays().subscribe({
      next: (holidays) => {
        this.holidays.set(holidays);
        this.loadingHolidays.set(false);
      },
      error: (error: unknown) => {
        this.loadingHolidays.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les jours fériés.'));
      },
    });
  }

  /** « 17 décembre » pour un jour férié annuel. */
  dayMonth(value: string): string {
    const date = new Date(value);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  }

  openCreate(): void {
    this.editingId.set(null);
    this.form = { name: '', date: '', isRecurring: true };
    this.showDialog();
  }

  openEdit(holiday: PublicHoliday): void {
    this.editingId.set(holiday.id);
    this.form = {
      name: holiday.name,
      date: holiday.date.slice(0, 10),
      isRecurring: holiday.isRecurring,
    };
    this.showDialog();
  }

  /**
   * Jour déjà férié (même règle que le serveur) : un jour annuel se compare aux autres jours
   * annuels ; une date ponctuelle, à toutes les dates et aux jours annuels du même jour.
   */
  holidayConflict(): string {
    const date = this.form.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
    const dayMonth = date.slice(5, 10);
    const clash = this.visibleHolidays().find((other) => {
      if (other.id === this.editingId()) return false;
      const otherDate = other.date.slice(0, 10);
      if (this.form.isRecurring) return other.isRecurring && otherDate.slice(5, 10) === dayMonth;
      return other.isRecurring ? otherDate.slice(5, 10) === dayMonth : otherDate === date;
    });
    return clash ? `Ce jour est déjà férié : « ${clash.name} ».` : '';
  }

  saveHoliday(dialog: HTMLDialogElement): void {
    const payload: HolidayPayload = {
      name: this.form.name.trim(),
      date: this.form.date,
      isRecurring: this.form.isRecurring,
    };
    if (!this.editingId()) payload.companyId = this.scope() || null;
    if (payload.name.length < 2 || !payload.date) {
      this.dialogError.set('Saisissez le nom et la date du jour férié.');
      return;
    }
    const conflict = this.holidayConflict();
    if (conflict) {
      this.dialogError.set(conflict);
      return;
    }
    const id = this.editingId();
    this.run(
      id ? this.api.updateHoliday(id, payload) : this.api.createHoliday(payload),
      id ? 'Le jour férié a été modifié.' : `« ${payload.name} » a été ajouté.`,
      () => dialog.close(),
      (message) => this.dialogError.set(message),
    );
  }

  toggleHoliday(holiday: PublicHoliday): void {
    this.run(
      this.api.updateHoliday(holiday.id, { isActive: !holiday.isActive }),
      holiday.isActive
        ? `« ${holiday.name} » ne sera plus retiré des congés.`
        : `« ${holiday.name} » est de nouveau férié.`,
    );
  }

  async deleteHoliday(holiday: PublicHoliday): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce jour férié ?',
      details: [{ label: 'Jour férié', value: holiday.name }],
    });
    if (!confirmed) return;
    this.run(this.api.deleteHoliday(holiday.id), `« ${holiday.name} » a été supprimé.`);
  }

  private showDialog(): void {
    this.dialogError.set('');
    const dialog = this.holidayDialog()?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  private run(
    request: Observable<unknown>,
    message: string,
    after?: () => void,
    onError: (message: string) => void = (text) => this.error.set(text),
  ): void {
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.success.set(message);
        after?.();
        this.loadHolidays();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        onError(apiErrorMessage(error, 'L’opération a échoué.'));
      },
    });
  }
}
