import { DatePipe } from '@angular/common';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable, forkJoin } from 'rxjs';
import { apiErrorMessage } from '../../../core/http-error';
import { buildAudienceTree, employeesUnder } from '../../leaves/calendar/audience-tree';
import { AudienceTreeComponent } from '../../leaves/calendar/audience-tree.component';
import { EventAudiences } from '../../../core/leaves/leave-planning-api.service';
import {
  ConfigurationApiService,
  DayOverride,
  SchedulePeople,
  Session,
  WEEK_DAYS,
  WORK_REGIMES,
  WeekDay,
  WorkRegime,
  WorkSchedule,
  WorkSchedulePayload,
  formatWeeklyHours,
  weeklyMinutes,
} from '../../../core/configuration/configuration-api.service';

interface ScheduleForm {
  name: string;
  /** '' = horaire général (toutes les entreprises). */
  companyId: string;
  isStandard: boolean;
  /** Horaire spécifique : permanent, pour les employés choisis. */
  isSpecific: boolean;
  /** Éléments cochés dans l'arbre (entreprise, branche, département, équipe, employé). */
  targetIds: string[];
  /** '' = régime non précisé. */
  regime: WorkRegime | '';
  startDate: string;
  endDate: string;
  workingDays: WeekDay[];
  startTime: string;
  endTime: string;
  hasDoubleSession: boolean;
  afternoonStartTime: string;
  afternoonEndTime: string;
  dayOverrides: {
    day: WeekDay;
    startTime: string;
    endTime: string;
    hasDoubleSession: boolean;
    afternoonStartTime: string;
    afternoonEndTime: string;
  }[];
  priority: number;
  isActive: boolean;
}

/** standard : toute l'année ; special : daté (été, Ramadan) ; specific : pour des employés choisis. */
export type ScheduleKind = 'standard' | 'special' | 'specific';

function emptyForm(kind: ScheduleKind, companyId = ''): ScheduleForm {
  const isStandard = kind === 'standard';
  return {
    name: isStandard ? 'Horaire standard' : '',
    companyId,
    isStandard,
    isSpecific: kind === 'specific',
    targetIds: [],
    regime: isStandard ? 'REGIME_40H' : '',
    startDate: '',
    endDate: '',
    workingDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
    startTime: '08:00',
    endTime: isStandard ? '12:00' : '14:00',
    hasDoubleSession: isStandard,
    afternoonStartTime: '13:00',
    afternoonEndTime: '17:00',
    dayOverrides: [],
    priority: 1,
    isActive: true,
  };
}

/**
 * Tri de l'organisation pour l'arbre des employés d'un horaire spécifique : l'entreprise choisie
 * seulement (toutes pour un horaire général) ; l'horaire spécifique actuel d'un employé est
 * indiqué à côté de son matricule.
 */
export function scheduleTreeLists(
  people: SchedulePeople,
  companyId: string,
  scheduleNames: ReadonlyMap<string, string>,
  editingId: string | null,
): EventAudiences {
  const current = (id?: string | null) => (id && id !== editingId ? scheduleNames.get(id) : undefined);
  const employees = people.employees.map((employee) => {
    const name = current(employee.workScheduleId);
    return name ? { ...employee, employeeNumber: `${employee.employeeNumber} · ${name}` } : employee;
  });
  if (!companyId) return { ...people, employees };
  const departments = people.departments.filter((item) => item.companyId === companyId);
  const departmentIds = new Set(departments.map((item) => item.id));
  return {
    companies: (people.companies ?? []).filter((item) => item.id === companyId),
    branches: people.branches.filter((item) => item.companyId === companyId),
    departments,
    teams: people.teams.filter((item) => departmentIds.has(item.departmentId)),
    employees: employees.filter((item) => item.companyId === companyId),
  };
}

/** « Plan d'horaire » : horaire standard, horaires spéciaux datés (été, Ramadan…) et horaires spécifiques d'employés. */
@Component({
  selector: 'app-work-schedules',
  imports: [AudienceTreeComponent, DatePipe, FormsModule],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss'],
  styles: `
    .regime-hint { color: var(--text-3); font-size: 0.78rem; line-height: 1.4; }
    .weekly-total {
      align-items: center;
      background: var(--surface-2, #f6f7fb);
      border: 1px solid var(--border, #e5e7ef);
      border-radius: 0.6rem;
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin: 0;
      padding: 0.55rem 0.75rem;
    }
    .weekly-total.is-over { border-color: var(--warning-text, #b45309); }
    .chip-violet { background: color-mix(in srgb, #8b5cf6 14%, transparent); color: #7c3aed; }
    .members { display: flex; flex-wrap: wrap; gap: 0.3rem; }
    .member { background: var(--surface-2, #f6f7fb); border: 1px solid var(--border, #e5e7ef); border-radius: 999px; font-size: 0.78rem; padding: 0.1rem 0.55rem; }
    .assign-summary { align-items: center; display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 0; }
    .kind-hint { color: var(--text-3); font-size: 0.82rem; line-height: 1.45; margin: 0; }
  `,
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Plan d’horaire</h1>
        <p>L’horaire standard s’applique toute l’année ; un horaire spécial actif le remplace sur sa période. Un horaire spécifique s’applique toute l’année aux employés qui y sont affectés, à la place de celui de leur entreprise. Les jours travaillés servent au décompte des congés : les jours de repos ne sont pas comptés.</p>
      </div>
      <div class="heading-actions">
        <button class="button button-secondary" type="button" (click)="openCreate('standard')">Nouvel horaire standard</button>
        <button class="button button-secondary" type="button" (click)="openCreate('special')">Horaire spécial</button>
        <button class="button button-primary" type="button" (click)="openCreate('specific')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          Horaire spécifique
        </button>
      </div>
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }
    @if (success()) {
      <div class="notice notice-success" role="status">{{ success() }}</div>
    }
    @if (companies().length > 0) {
      <div class="scope-bar" role="tablist" aria-label="Entreprise">
        <button type="button" role="tab" [class.is-active]="scope() === ''" [attr.aria-selected]="scope() === ''" (click)="scope.set('')">Général (toutes les entreprises)</button>
        @for (company of companies(); track company.id) {
          <button type="button" role="tab" [class.is-active]="scope() === company.id" [attr.aria-selected]="scope() === company.id" (click)="scope.set(company.id)">
            {{ company.name }}
            @if (hasOwnSchedule(company.id)) { <span class="dot" title="Horaire propre"></span> }
          </button>
        }
      </div>
      <p class="scope-hint">
        @if (scope() === '') {
          Horaire appliqué aux entreprises qui n’ont pas leur propre horaire.
        } @else if (hasOwnStandard(scope())) {
          {{ companyName(scope()) }} a son propre horaire : ses jours de repos remplacent ceux de l’horaire général.
        } @else {
          {{ companyName(scope()) }} suit l’horaire général. Créez un horaire standard pour définir ses propres jours de repos (ex. repos le dimanche, ou le mardi).
        }
      </p>
    }

    @if (!loading() && scope() === '' && !hasActiveStandard()) {
      <div class="notice notice-error" role="status">Aucun horaire standard général actif : les congés sont comptés du lundi au vendredi.</div>
    }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement…</div>
    } @else {
      <div class="schedule-grid">
        @for (schedule of visibleSchedules(); track schedule.id) {
          <article class="schedule-card" [class.is-inactive]="!schedule.isActive">
            <div class="card-top">
              <div>
                <h3>{{ schedule.name }}</h3>
                @if (schedule.isStandard) {
                  <span class="chip chip-blue">Standard — toute l’année</span>
                } @else if (schedule.isSpecific) {
                  <span class="chip chip-violet">Spécifique — {{ schedule.employees?.length ?? 0 }} employé(s)</span>
                } @else {
                  <span class="chip chip-amber">Du {{ schedule.startDate | date: 'd MMM yyyy' : 'UTC' }} au {{ schedule.endDate | date: 'd MMM yyyy' : 'UTC' }}</span>
                }
              </div>
              <span class="chip" [class.chip-green]="schedule.isActive" [class.chip-grey]="!schedule.isActive">{{ schedule.isActive ? 'Actif' : 'Inactif' }}</span>
            </div>
            <dl>
              <div><dt>Régime horaire</dt><dd>{{ regimeLabel(schedule.regime) }}</dd></div>
              <div><dt>Durée hebdomadaire</dt><dd>{{ weeklyLabel(schedule) }}</dd></div>
              <div><dt>Jours travaillés</dt><dd>{{ daysLabel(schedule.workingDays) }}</dd></div>
              <div><dt>Jours de repos</dt><dd>{{ restDaysLabel(schedule.workingDays) }}</dd></div>
              <div><dt>Horaires</dt><dd>{{ sessionLabel(schedule) }}</dd></div>
              @for (override of schedule.dayOverrides; track override.day) {
                <div><dt>{{ dayName(override.day) }}</dt><dd>{{ sessionLabel(override) }}</dd></div>
              }
              @if (schedule.isSpecific) {
                <div>
                  <dt>Employés</dt>
                  <dd>
                    @if (schedule.employees?.length) {
                      <span class="members">
                        @for (employee of schedule.employees!.slice(0, 6); track employee.id) {
                          <span class="member" [title]="employee.employeeNumber">{{ employee.name }}</span>
                        }
                        @if (schedule.employees!.length > 6) {
                          <span class="member">+{{ schedule.employees!.length - 6 }}</span>
                        }
                      </span>
                    } @else {
                      Aucun — modifiez l’horaire pour affecter des employés.
                    }
                  </dd>
                </div>
              } @else if (!schedule.isStandard) {
                <div><dt>Priorité</dt><dd>{{ schedule.priority }}</dd></div>
              }
            </dl>
            <footer class="card-actions">
              <button class="button button-secondary" type="button" (click)="toggleActive(schedule)" [disabled]="saving()">{{ schedule.isActive ? 'Désactiver' : 'Activer' }}</button>
              <button class="icon-button" type="button" (click)="openEdit(schedule)" [attr.aria-label]="'Modifier ' + schedule.name" title="Modifier">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
              </button>
              <button class="icon-button danger" type="button" (click)="remove(schedule)" [disabled]="saving()" [attr.aria-label]="'Supprimer ' + schedule.name" title="Supprimer">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
              </button>
            </footer>
          </article>
        } @empty {
          <div class="content-card empty-state">
            @if (scope() === '') { Aucun horaire général. Créez l’horaire standard. }
            @else { Aucun horaire propre à {{ companyName(scope()) }} : l’horaire général s’applique. }
          </div>
        }
      </div>
    }

    <dialog #scheduleDialog class="app-dialog" aria-labelledby="schedule-dialog-title" (close)="dialogError.set('')">
      <form class="dialog-card" (ngSubmit)="save()">
        <header class="dialog-heading">
          <div>
            <p class="section-kicker">{{ form.isStandard ? 'Horaire standard' : form.isSpecific ? 'Horaire spécifique' : 'Horaire spécial' }}</p>
            <h2 id="schedule-dialog-title">{{ editingId() ? 'Modifier l’horaire' : 'Nouvel horaire' }}</h2>
          </div>
          <button class="icon-button" type="button" (click)="closeDialog()" aria-label="Fermer la fenêtre" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        @if (dialogError()) {
          <div class="notice notice-error" role="alert">{{ dialogError() }}</div>
        }

        <div class="form-grid">
          <label class="field span-2">
            <span>Nom *</span>
            <input name="name" [(ngModel)]="form.name" maxlength="120" [placeholder]="form.isSpecific ? 'Ex. Équipe de week-end, repos le jeudi' : 'Ex. Horaire d’été, Ramadan'" />
          </label>
          @if (form.isSpecific) {
            <p class="kind-hint span-2">Les employés affectés suivent cet horaire toute l’année (jours travaillés, jours de repos et heures), à la place de l’horaire de leur entreprise, horaires spéciaux compris. Un employé n’a qu’un horaire spécifique.</p>
          }
          @if (companies().length > 0) {
            <label class="field span-2">
              <span>Entreprise</span>
              <select name="companyId" [ngModel]="form.companyId" (ngModelChange)="setCompany($event)">
                <option value="">{{ form.isSpecific ? 'Toutes les entreprises' : 'Général — toutes les entreprises sans horaire propre' }}</option>
                @for (company of companies(); track company.id) {
                  <option [value]="company.id">{{ company.name }}</option>
                }
              </select>
            </label>
          }
          <label class="field span-2">
            <span>Régime horaire</span>
            <select name="regime" [ngModel]="form.regime" (ngModelChange)="applyRegime($event)">
              <option value="">Non précisé</option>
              @for (regime of regimes; track regime.value) {
                <option [value]="regime.value">{{ regime.label }}</option>
              }
            </select>
            <small class="regime-hint">
              @if (selectedRegime(); as regime) {
                {{ regime.hint }}@if (regime.preset) { Choisir ce régime préremplit les jours et les heures, que vous pouvez ajuster. }
              } @else {
                Le régime sert de repère : la durée hebdomadaire est contrôlée par rapport à son plafond.
              }
            </small>
          </label>
          @if (!form.isStandard && !form.isSpecific) {
            <label class="field">
              <span>Du *</span>
              <input type="date" name="startDate" [(ngModel)]="form.startDate" />
            </label>
            <label class="field">
              <span>Au *</span>
              <input type="date" name="endDate" [(ngModel)]="form.endDate" [min]="form.startDate" />
            </label>
            <label class="field">
              <span>Priorité (si deux horaires spéciaux se chevauchent)</span>
              <input type="number" name="priority" [(ngModel)]="form.priority" min="0" max="100" />
            </label>
          }

          <p class="form-section span-2">Jours travaillés</p>
          <div class="day-picker span-2" role="group" aria-label="Jours travaillés">
            @for (day of weekDays; track day.value) {
              <label [class.is-on]="form.workingDays.includes(day.value)">
                <input type="checkbox" [checked]="form.workingDays.includes(day.value)" (change)="toggleDay(day.value)" />
                {{ day.label }}
              </label>
            }
          </div>

          <p class="form-section span-2">Horaires</p>
          <label class="checkbox span-2">
            <input type="checkbox" name="hasDoubleSession" [(ngModel)]="form.hasDoubleSession" />
            Double séance (pause à midi)
          </label>
          <label class="field">
            <span>{{ form.hasDoubleSession ? 'Matin : début' : 'Début' }}</span>
            <input type="time" name="startTime" [(ngModel)]="form.startTime" />
          </label>
          <label class="field">
            <span>{{ form.hasDoubleSession ? 'Matin : fin' : 'Fin' }}</span>
            <input type="time" name="endTime" [(ngModel)]="form.endTime" />
          </label>
          @if (form.hasDoubleSession) {
            <label class="field">
              <span>Après-midi : début</span>
              <input type="time" name="afternoonStartTime" [(ngModel)]="form.afternoonStartTime" />
            </label>
            <label class="field">
              <span>Après-midi : fin</span>
              <input type="time" name="afternoonEndTime" [(ngModel)]="form.afternoonEndTime" />
            </label>
          }

          <p class="weekly-total span-2" [class.is-over]="!!regimeProblem()" role="status">
            Durée hebdomadaire : <strong>{{ formWeeklyLabel() }}</strong>
            @if (regimeProblem(); as problem) {
              <span class="chip chip-amber">{{ problem }}</span>
            } @else if (selectedRegime()?.maxHours) {
              <span class="chip chip-green">Conforme au régime</span>
            }
          </p>

          <p class="form-section span-2">Horaires particuliers par jour</p>
          <div class="span-2 team-list">
            @for (override of form.dayOverrides; track $index; let index = $index) {
              <div class="override-row">
                <label class="field">
                  <span>Jour</span>
                  <select [name]="'override-day-' + index" [(ngModel)]="override.day">
                    @for (day of overrideDays(); track day.value) {
                      <option [value]="day.value">{{ day.label }}</option>
                    }
                  </select>
                </label>
                <label class="field">
                  <span>Début</span>
                  <input type="time" [name]="'override-start-' + index" [(ngModel)]="override.startTime" />
                </label>
                <label class="field">
                  <span>Fin</span>
                  <input type="time" [name]="'override-end-' + index" [(ngModel)]="override.endTime" />
                </label>
                <button class="icon-button danger" type="button" (click)="removeOverride(index)" [attr.aria-label]="'Retirer l’horaire particulier ' + (index + 1)" title="Retirer">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
              </div>
            }
            <button class="button button-secondary add-member" type="button" (click)="addOverride()" [disabled]="overrideDays().length === 0">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              Ajouter un jour à horaire particulier (ex. samedi matin)
            </button>
          </div>

          @if (form.isSpecific) {
            <p class="form-section span-2">Employés concernés</p>
            <p class="kind-hint span-2">Choisissez des personnes une par une, ou cochez une équipe, un département, une branche ou l’entreprise pour affecter tous leurs employés actuels.</p>
            <div class="span-2">
              @if (people()) {
                <app-audience-tree [lists]="treeLists()" [selected]="form.targetIds" (selectedChange)="form.targetIds = $event" />
              } @else if (peopleError()) {
                <div class="notice notice-error" role="alert">{{ peopleError() }}</div>
              } @else {
                <div class="loading-card"><span class="loading-dot"></span>Chargement des employés…</div>
              }
            </div>
            <p class="assign-summary span-2" role="status">
              <strong>{{ assignedCount() }}</strong> employé(s) affecté(s)
              @if (movingLabel(); as moving) {
                <span class="chip chip-amber">Changent d’horaire spécifique : {{ moving }}</span>
              }
            </p>
          }

          <label class="checkbox span-2">
            <input type="checkbox" name="isActive" [(ngModel)]="form.isActive" />
            Actif{{ form.isStandard ? ' (désactive l’autre horaire standard)' : '' }}
          </label>
        </div>

        <footer class="dialog-footer">
          <button class="button button-secondary" type="button" (click)="closeDialog()">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="saving()">{{ saving() ? 'Enregistrement…' : 'Enregistrer' }}</button>
        </footer>
      </form>
    </dialog>
  `,
})
export class WorkSchedulesComponent implements OnInit {
  private readonly api = inject(ConfigurationApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('scheduleDialog');

  readonly weekDays = WEEK_DAYS;
  readonly regimes = WORK_REGIMES;
  readonly schedules = signal<WorkSchedule[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly editingId = signal<string | null>(null);
  readonly companies = signal<{ id: string; name: string }[]>([]);
  /** Entreprise affichée ('' = horaires généraux). */
  readonly scope = signal('');
  readonly visibleSchedules = computed(() =>
    this.schedules().filter((schedule) => (schedule.companyId ?? '') === this.scope()),
  );
  readonly hasActiveStandard = computed(() =>
    this.schedules().some((schedule) => !schedule.companyId && schedule.isStandard && schedule.isActive),
  );

  form: ScheduleForm = emptyForm('standard');

  /** Organisation pour affecter un horaire spécifique (chargée à la première ouverture). */
  readonly people = signal<SchedulePeople | null>(null);
  readonly peopleError = signal('');
  /** Entreprise choisie dans la fenêtre (l'arbre n'en montre que les employés). */
  readonly formCompany = signal('');
  private readonly scheduleNames = computed(
    () => new Map(this.schedules().map((schedule) => [schedule.id, schedule.name])),
  );
  readonly treeLists = computed(() => {
    const people = this.people();
    return people ? scheduleTreeLists(people, this.formCompany(), this.scheduleNames(), this.editingId()) : null;
  });
  private readonly treeRoots = computed(() => {
    const lists = this.treeLists();
    return lists ? buildAudienceTree(lists) : [];
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({ schedules: this.api.listSchedules(), companies: this.api.listCompanies() }).subscribe({
      next: ({ schedules, companies }) => {
        this.schedules.set(schedules);
        this.companies.set(companies);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger le plan d’horaire.'));
      },
    });
  }

  // ── Affichage ──

  dayName(day: string): string {
    return this.weekDays.find((item) => item.value === day)?.label ?? day;
  }

  companyName(id: string): string {
    return this.companies().find((company) => company.id === id)?.name ?? '';
  }

  hasOwnSchedule(companyId: string): boolean {
    return this.schedules().some((schedule) => schedule.companyId === companyId && schedule.isActive);
  }

  hasOwnStandard(companyId: string): boolean {
    return this.schedules().some(
      (schedule) => schedule.companyId === companyId && schedule.isStandard && schedule.isActive,
    );
  }

  restDaysLabel(days: string[]): string {
    const rest = this.weekDays.filter((day) => !days.includes(day.value)).map((day) => day.label);
    return rest.length ? rest.join(', ') : 'Aucun';
  }

  daysLabel(days: string[]): string {
    return days.map((day) => this.weekDays.find((item) => item.value === day)?.short ?? day).join(', ');
  }

  sessionLabel(session: Session): string {
    const morning = `${session.startTime} – ${session.endTime}`;
    return session.hasDoubleSession
      ? `${morning} et ${session.afternoonStartTime} – ${session.afternoonEndTime}`
      : morning;
  }

  regimeLabel(regime?: WorkRegime | null): string {
    return this.regimes.find((item) => item.value === regime)?.label ?? 'Non précisé';
  }

  weeklyLabel(schedule: WorkSchedule): string {
    return formatWeeklyHours(weeklyMinutes(schedule));
  }

  // ── Fenêtre ──

  selectedRegime() {
    return this.regimes.find((item) => item.value === this.form.regime) ?? null;
  }

  formWeeklyLabel(): string {
    return formatWeeklyHours(weeklyMinutes(this.form));
  }

  /** Dépassement du plafond du régime choisi (même règle que le serveur), sinon ''. */
  regimeProblem(): string {
    const regime = this.selectedRegime();
    if (!regime?.maxHours) return '';
    const total = weeklyMinutes(this.form);
    const max = regime.maxHours * 60;
    if (regime.value === 'PART_TIME') return total >= max ? `Doit rester sous ${regime.maxHours} h` : '';
    return total > max ? `Dépasse ${regime.maxHours} h` : '';
  }

  setCompany(companyId: string): void {
    this.form.companyId = companyId;
    this.formCompany.set(companyId);
  }

  /** Employés de l'horaire spécifique : ceux cochés, ou sous un niveau coché. */
  assignedEmployees(): string[] {
    return employeesUnder(this.treeRoots(), this.form.targetIds);
  }

  assignedCount(): number {
    return this.assignedEmployees().length;
  }

  /** Employés qui quittent un autre horaire spécifique (« Ali Demo (Repos le jeudi) »), sinon ''. */
  movingLabel(): string {
    const people = this.people();
    if (!people) return '';
    const chosen = new Set(this.assignedEmployees());
    const names = this.scheduleNames();
    const moving = people.employees.filter(
      (employee) =>
        chosen.has(employee.id) && !!employee.workScheduleId && employee.workScheduleId !== this.editingId(),
    );
    const shown = moving
      .slice(0, 3)
      .map((employee) => `${employee.name} (${names.get(employee.workScheduleId!) ?? 'autre horaire'})`);
    return moving.length > 3 ? `${shown.join(', ')} et ${moving.length - 3} autre(s)` : shown.join(', ');
  }

  private loadPeople(): void {
    if (this.people()) return;
    this.peopleError.set('');
    this.api.listSchedulePeople().subscribe({
      next: (people) => this.people.set(people),
      error: (error: unknown) =>
        this.peopleError.set(apiErrorMessage(error, 'Impossible de charger les employés.')),
    });
  }

  /** Choix du régime : préremplit jours et heures (les horaires particuliers sont retirés). */
  applyRegime(value: WorkRegime | ''): void {
    this.form.regime = value;
    const preset = this.regimes.find((item) => item.value === value)?.preset;
    if (!preset) return;
    this.form.workingDays = [...preset.workingDays];
    this.form.startTime = preset.startTime;
    this.form.endTime = preset.endTime;
    this.form.hasDoubleSession = preset.hasDoubleSession;
    this.form.afternoonStartTime = preset.afternoonStartTime ?? '13:00';
    this.form.afternoonEndTime = preset.afternoonEndTime ?? '17:00';
    this.form.dayOverrides = [];
  }

  /** Jours travaillés encore libres pour un horaire particulier. */
  overrideDays() {
    return this.weekDays.filter((day) => this.form.workingDays.includes(day.value));
  }

  toggleDay(day: WeekDay): void {
    const days = this.form.workingDays;
    this.form.workingDays = days.includes(day) ? days.filter((item) => item !== day) : [...days, day];
    this.form.dayOverrides = this.form.dayOverrides.filter((item) => this.form.workingDays.includes(item.day));
  }

  addOverride(): void {
    const used = new Set(this.form.dayOverrides.map((item) => item.day));
    const day = this.overrideDays().find((item) => !used.has(item.value))?.value ?? this.overrideDays()[0].value;
    this.form.dayOverrides = [
      ...this.form.dayOverrides,
      { day, startTime: '08:00', endTime: '12:00', hasDoubleSession: false, afternoonStartTime: '', afternoonEndTime: '' },
    ];
  }

  removeOverride(index: number): void {
    this.form.dayOverrides = this.form.dayOverrides.filter((_, position) => position !== index);
  }

  openCreate(kind: ScheduleKind): void {
    this.editingId.set(null);
    this.form = emptyForm(kind, this.scope());
    this.formCompany.set(this.form.companyId);
    if (kind === 'specific') this.loadPeople();
    this.showDialog();
  }

  openEdit(schedule: WorkSchedule): void {
    this.editingId.set(schedule.id);
    this.form = {
      name: schedule.name,
      companyId: schedule.companyId ?? '',
      isStandard: schedule.isStandard,
      isSpecific: !!schedule.isSpecific,
      targetIds: [...(schedule.employeeIds ?? schedule.employees?.map((item) => item.id) ?? [])],
      regime: schedule.regime ?? '',
      startDate: schedule.startDate?.slice(0, 10) ?? '',
      endDate: schedule.endDate?.slice(0, 10) ?? '',
      workingDays: [...schedule.workingDays],
      startTime: schedule.startTime,
      endTime: schedule.endTime,
      hasDoubleSession: schedule.hasDoubleSession,
      afternoonStartTime: schedule.afternoonStartTime ?? '13:00',
      afternoonEndTime: schedule.afternoonEndTime ?? '17:00',
      dayOverrides: schedule.dayOverrides.map((item) => ({
        ...item,
        afternoonStartTime: item.afternoonStartTime ?? '',
        afternoonEndTime: item.afternoonEndTime ?? '',
      })),
      priority: schedule.priority,
      isActive: schedule.isActive,
    };
    this.formCompany.set(this.form.companyId);
    if (this.form.isSpecific) this.loadPeople();
    this.showDialog();
  }

  closeDialog(): void {
    this.dialog()?.nativeElement.close();
  }

  save(): void {
    const payload = this.payload();
    if (!payload) return;
    const id = this.editingId();
    this.run(
      id ? this.api.updateSchedule(id, payload) : this.api.createSchedule(payload),
      id ? 'L’horaire a été modifié.' : `« ${payload.name} » a été créé.`,
      () => {
        this.closeDialog();
        // Horaire spécifique actuel de chaque employé : à recharger à la prochaine ouverture.
        if (payload.isSpecific) this.people.set(null);
      },
      (message) => this.dialogError.set(message),
    );
  }

  toggleActive(schedule: WorkSchedule): void {
    this.run(
      this.api.setScheduleActive(schedule.id, !schedule.isActive),
      schedule.isActive ? `« ${schedule.name} » est désactivé.` : `« ${schedule.name} » est activé.`,
    );
  }

  async remove(schedule: WorkSchedule): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer cet horaire ?',
      details: [{ label: 'Horaire', value: schedule.name }],
    });
    if (!confirmed) return;
    this.run(this.api.deleteSchedule(schedule.id), `« ${schedule.name} » a été supprimé.`, () => {
      if (schedule.isSpecific) this.people.set(null);
    });
  }

  /** Vérifications simples avant l'envoi ; le serveur contrôle aussi tout. */
  private payload(): WorkSchedulePayload | null {
    const form = this.form;
    const fail = (message: string) => {
      this.dialogError.set(message);
      return null;
    };
    if (form.name.trim().length < 2) return fail('Saisissez le nom de l’horaire.');
    if (form.isSpecific && !this.people()) return fail('Patientez pendant le chargement des employés.');
    if (!form.isStandard && !form.isSpecific && (!form.startDate || !form.endDate || form.endDate < form.startDate)) {
      return fail('Choisissez une période valide pour cet horaire spécial.');
    }
    if (form.workingDays.length === 0) return fail('Choisissez au moins un jour travaillé.');
    if (!form.startTime || !form.endTime || form.startTime >= form.endTime) {
      return fail('L’heure de début doit précéder l’heure de fin.');
    }
    if (
      form.hasDoubleSession &&
      (!form.afternoonStartTime ||
        !form.afternoonEndTime ||
        form.endTime > form.afternoonStartTime ||
        form.afternoonStartTime >= form.afternoonEndTime)
    ) {
      return fail('La séance du matin doit finir avant celle de l’après-midi, qui doit commencer avant de finir.');
    }
    const problem = this.regimeProblem();
    if (problem) {
      return fail(`${this.selectedRegime()?.label} : la durée hebdomadaire (${this.formWeeklyLabel()}) ${problem.toLowerCase()}. Ajustez les jours ou les heures, ou choisissez un autre régime.`);
    }
    const days = form.dayOverrides.map((item) => item.day);
    if (new Set(days).size !== days.length) return fail('Un jour a deux horaires particuliers.');
    if (form.dayOverrides.some((item) => !item.startTime || !item.endTime || item.startTime >= item.endTime)) {
      return fail('Chaque horaire particulier doit commencer avant de finir.');
    }
    const session = (value: Session): Session => ({
      startTime: value.startTime,
      endTime: value.endTime,
      hasDoubleSession: value.hasDoubleSession,
      afternoonStartTime: value.hasDoubleSession ? value.afternoonStartTime : null,
      afternoonEndTime: value.hasDoubleSession ? value.afternoonEndTime : null,
    });
    return {
      name: form.name.trim(),
      companyId: form.companyId || null,
      isStandard: form.isStandard,
      isSpecific: form.isSpecific,
      ...(form.isSpecific ? { employeeIds: this.assignedEmployees() } : {}),
      regime: form.regime || null,
      startDate: form.isStandard || form.isSpecific ? null : form.startDate,
      endDate: form.isStandard || form.isSpecific ? null : form.endDate,
      workingDays: form.workingDays,
      ...session(form),
      dayOverrides: form.dayOverrides.map((item): DayOverride => ({ day: item.day, ...session(item) })),
      priority: Number(form.priority) || 0,
      isActive: form.isActive,
    };
  }

  private showDialog(): void {
    this.dialogError.set('');
    this.success.set('');
    const dialog = this.dialog()?.nativeElement;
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
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        onError(apiErrorMessage(error, 'L’opération a échoué.'));
      },
    });
  }
}
