import { Component, OnInit, inject, signal } from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { forkJoin, Observable, of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import {
  LeaveBalance,
  LeaveEmployee,
  LeavesApiService,
  LeaveRequest,
  LeaveType,
} from '../../core/leaves/leaves-api.service';

interface CalendarCell {
  day: number | null;
  date: string | null;
}

@Component({
  selector: 'app-leaves',
  imports: [ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">GESTION DES ABSENCES</p>
        <h1>Congés</h1>
        <p>Demandes, soldes disponibles, historique et calendrier.</p>
      </div>
      <button class="secondary" type="button" (click)="load()">Actualiser</button>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }

    @if (loading()) {
      <p class="empty-state">Chargement des congés...</p>
    } @else {
      <section class="panel">
        <h2>Soldes disponibles — {{ selectedYear() }}</h2>
        @if (balances().length === 0) {
          <p class="empty-state">
            Aucun solde configuré pour cette année. Contactez le responsable RH.
          </p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  @if (isManager()) { <th>Employé</th> }
                  <th>Type</th>
                  <th>Droit annuel</th>
                  <th>Utilisé</th>
                  <th>Disponible</th>
                </tr>
              </thead>
              <tbody>
                @for (balance of balances(); track balance.id) {
                  <tr>
                    @if (isManager()) {
                      <td>{{ employeeName(balance.employee) }}</td>
                    }
                    <td>{{ balance.leaveType.name }}</td>
                    <td>{{ balance.entitledDays }} j</td>
                    <td>{{ balance.usedDays }} j</td>
                    <td><strong>{{ balance.entitledDays - balance.usedDays }} j</strong></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>

      <section class="panel">
        <h2>Nouvelle demande</h2>
        <p class="helper-text">
          Les jours sont comptés du lundi au vendredi, sans jours fériés.
        </p>
        <form class="request-form" [formGroup]="requestForm" (ngSubmit)="submitRequest()">
          <label for="request-type">Type de congé</label>
          <select id="request-type" formControlName="leaveTypeId">
            <option value="">Choisir un type</option>
            @for (type of activeTypes(); track type.id) {
              <option [value]="type.id">{{ type.name }}</option>
            }
          </select>

          <label for="request-start">Date de début</label>
          <input id="request-start" type="date" formControlName="startDate" />

          <label for="request-end">Date de fin</label>
          <input id="request-end" type="date" formControlName="endDate" />

          <label for="request-reason">Motif</label>
          <textarea id="request-reason" formControlName="reason" rows="3"></textarea>

          <p class="day-preview">
            Durée estimée : <strong>{{ previewDays() }} jour(s) ouvré(s)</strong>
          </p>
          <button type="submit" [disabled]="requestForm.invalid || saving()">
            {{ saving() ? 'Envoi...' : 'Envoyer la demande' }}
          </button>
        </form>
      </section>

      @if (isManager()) {
        <section class="panel">
          <h2>Configurer un solde</h2>
          <p class="helper-text">
            Saisissez le droit annuel initial ou corrigez le solde d’un employé.
          </p>
          <form class="admin-form" [formGroup]="balanceForm" (ngSubmit)="saveBalance()">
            <label for="balance-employee">Employé</label>
            <select id="balance-employee" formControlName="employeeId">
              <option value="">Choisir un employé</option>
              @for (employee of employees(); track employee.id) {
                <option [value]="employee.id">
                  {{ employee.employeeNumber }} — {{ employee.firstName }} {{ employee.lastName }}
                </option>
              }
            </select>
            <label for="balance-type">Type de congé</label>
            <select id="balance-type" formControlName="leaveTypeId">
              <option value="">Choisir un type avec solde</option>
              @for (type of balanceTypes(); track type.id) {
                <option [value]="type.id">{{ type.name }}</option>
              }
            </select>
            <label for="balance-year">Année</label>
            <input id="balance-year" type="number" formControlName="year" min="2000" max="2100" />
            <label for="balance-entitlement">Jours accordés</label>
            <input
              id="balance-entitlement"
              type="number"
              formControlName="entitledDays"
              min="0"
              max="366"
            />
            <button type="submit" [disabled]="balanceForm.invalid || saving()">
              Enregistrer le solde
            </button>
          </form>
        </section>

        <section class="panel">
          <h2>{{ editingType() ? 'Modifier le type' : 'Types de congés' }}</h2>
          <form class="admin-form" [formGroup]="typeForm" (ngSubmit)="saveType()">
            <label for="type-code">Code</label>
            <input id="type-code" formControlName="code" [readonly]="editingType() !== null" />
            <label for="type-name">Nom</label>
            <input id="type-name" formControlName="name" />
            <label for="type-description">Description (facultative)</label>
            <input id="type-description" formControlName="description" />
            <label class="checkbox-label">
              <input type="checkbox" formControlName="isPaid" />
              Rémunéré
            </label>
            <label class="checkbox-label">
              <input
                type="checkbox"
                formControlName="tracksBalance"
                [disabled]="editingType() !== null"
              />
              Déduit d’un solde
            </label>
            <button type="submit" [disabled]="typeForm.invalid || saving()">
              {{ editingType() ? 'Enregistrer' : 'Créer le type' }}
            </button>
            @if (editingType()) {
              <button class="secondary" type="button" (click)="cancelTypeEdit()">Annuler</button>
            }
          </form>
          <div class="type-list">
            @for (type of types(); track type.id) {
              <div class="managed-row">
                <span>
                  {{ type.name }} ({{ type.code }}) —
                  {{ type.isActive ? 'Actif' : 'Inactif' }},
                  {{ type.tracksBalance ? 'avec solde' : 'sans solde' }}
                </span>
                <button class="secondary" type="button" (click)="editType(type)">Modifier</button>
                <button
                  class="secondary"
                  type="button"
                  (click)="setTypeActive(type, !type.isActive)"
                  [disabled]="saving()"
                >
                  {{ type.isActive ? 'Désactiver' : 'Réactiver' }}
                </button>
                <button class="danger" type="button" (click)="deleteType(type)">Supprimer</button>
              </div>
            }
          </div>
        </section>
      }

      <section class="panel">
        <div class="section-heading">
          <div>
            <h2>{{ isManager() ? 'Demandes à traiter et historique' : 'Mes demandes' }}</h2>
            <p class="helper-text">Les demandes approuvées sont déduites du solde disponible.</p>
          </div>
        </div>
        @if (requests().length === 0) {
          <p class="empty-state">Aucune demande de congé.</p>
        } @else {
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  @if (isManager()) { <th>Employé</th> }
                  <th>Type</th>
                  <th>Période</th>
                  <th>Durée</th>
                  <th>Motif</th>
                  <th>Statut</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                @for (request of requests(); track request.id) {
                  <tr>
                    @if (isManager()) {
                      <td>{{ employeeName(request.employee) }}</td>
                    }
                    <td>{{ request.leaveType.name }}</td>
                    <td>{{ formatDate(request.startDate) }} — {{ formatDate(request.endDate) }}</td>
                    <td>{{ request.requestedDays }} j</td>
                    <td>{{ request.reason }}</td>
                    <td>
                      <span [class]="statusClass(request.status)">
                        {{ statusLabel(request.status) }}
                      </span>
                      @if (request.reviewerNote) {
                        <small class="review-note">{{ request.reviewerNote }}</small>
                      }
                    </td>
                    <td class="actions">
                      @if (isManager() && request.status === 'PENDING' && request.employee.userId !== auth.user()?.id) {
                        <button class="approve" type="button" (click)="decide(request, 'APPROVE')" [disabled]="saving()">
                          Approuver
                        </button>
                        <button class="danger" type="button" (click)="decide(request, 'REJECT')" [disabled]="saving()">
                          Refuser
                        </button>
                      } @else if (
                        request.employee.userId === auth.user()?.id &&
                        (request.status === 'PENDING' || request.status === 'APPROVED')
                      ) {
                        <button class="danger" type="button" (click)="cancelRequest(request)" [disabled]="saving()">
                          Annuler
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>

      <section class="panel">
        <div class="section-heading">
          <div>
            <h2>Calendrier des congés</h2>
            <p class="helper-text">{{ calendarLabel() }}</p>
          </div>
          <div class="calendar-controls">
            <button class="secondary" type="button" (click)="changeMonth(-1)" aria-label="Mois précédent">
              ‹
            </button>
            <button class="secondary" type="button" (click)="changeMonth(1)" aria-label="Mois suivant">
              ›
            </button>
          </div>
        </div>
        <div class="calendar-grid">
          @for (weekday of weekdays; track weekday) {
            <strong class="weekday">{{ weekday }}</strong>
          }
          @for (cell of calendarCells(); track $index) {
            <div class="calendar-cell" [class.outside]="cell.day === null">
              @if (cell.day !== null) {
                <strong>{{ cell.day }}</strong>
                @for (request of requestsForDate(cell.date!); track request.id) {
                  <span class="calendar-event" [title]="request.reason">
                    {{ isManager() ? request.employee.firstName : request.leaveType.name }}
                    @if (isManager()) { {{ request.employee.lastName }} }
                    · {{ request.leaveType.name }}
                  </span>
                }
              }
            </div>
          }
        </div>
      </section>
    }
  `,
  styles: `
    .page-heading,
    .section-heading {
      align-items: center;
      display: flex;
      gap: 1rem;
      justify-content: space-between;
    }
    .page-heading {
      margin-bottom: 1.5rem;
    }
    .page-heading h1 {
      color: #17213a;
      font-size: 2rem;
      margin: 0.35rem 0;
    }
    .page-heading p:last-child,
    .helper-text,
    .empty-state {
      color: #6b7488;
    }
    .eyebrow {
      color: #64708a;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
    .panel {
      background: #fff;
      border: 1px solid #e8ebf2;
      border-radius: 0.9rem;
      margin-bottom: 1.25rem;
      padding: 1.25rem;
    }
    .panel h2 {
      margin-top: 0;
    }
    .secondary,
    .danger,
    .approve,
    .request-form button,
    .admin-form button {
      border-radius: 0.45rem;
      cursor: pointer;
      font: inherit;
      padding: 0.55rem 0.75rem;
    }
    .secondary {
      background: #fff;
      border: 1px solid #dce1eb;
      color: #34405a;
    }
    .danger {
      background: #fff;
      border: 1px solid #efc7c4;
      color: #b42318;
    }
    .approve,
    .request-form button,
    .admin-form button {
      background: #3658d4;
      border: 1px solid #3658d4;
      color: #fff;
    }
    button:disabled {
      cursor: not-allowed;
      opacity: 0.55;
    }
    .request-form,
    .admin-form {
      align-items: center;
      display: grid;
      gap: 0.65rem 0.8rem;
      grid-template-columns: minmax(120px, 180px) minmax(180px, 1fr);
      max-width: 760px;
    }
    label {
      color: #56617a;
      font-size: 0.85rem;
    }
    input,
    select,
    textarea {
      background: #fff;
      border: 1px solid #dce1eb;
      border-radius: 0.45rem;
      color: #17213a;
      font: inherit;
      min-height: 2.4rem;
      padding: 0.5rem 0.65rem;
      width: 100%;
    }
    textarea {
      resize: vertical;
    }
    .request-form button,
    .admin-form button,
    .day-preview {
      grid-column: 2;
    }
    .day-preview {
      color: #56617a;
      margin: 0.2rem 0;
    }
    .checkbox-label {
      align-items: center;
      display: flex;
      gap: 0.55rem;
    }
    .checkbox-label input {
      min-height: 0;
      width: auto;
    }
    .table-wrap {
      overflow-x: auto;
    }
    table {
      border-collapse: collapse;
      min-width: 650px;
      width: 100%;
    }
    th,
    td {
      border-bottom: 1px solid #edf0f5;
      padding: 0.75rem 0.6rem;
      text-align: left;
      vertical-align: top;
    }
    th {
      color: #56617a;
      font-size: 0.8rem;
    }
    td {
      color: #26324b;
      font-size: 0.86rem;
    }
    .status {
      border-radius: 999px;
      display: inline-block;
      font-size: 0.75rem;
      padding: 0.25rem 0.55rem;
      white-space: nowrap;
    }
    .pending {
      background: #fff4d8;
      color: #875d00;
    }
    .approved {
      background: #e5f7ed;
      color: #167347;
    }
    .rejected,
    .cancelled {
      background: #f2f3f6;
      color: #697386;
    }
    .review-note {
      display: block;
      margin-top: 0.35rem;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
    }
    .managed-row {
      align-items: center;
      border-top: 1px solid #edf0f5;
      display: flex;
      flex-wrap: wrap;
      gap: 0.55rem;
      justify-content: space-between;
      padding: 0.7rem 0;
    }
    .managed-row > span {
      flex: 1 1 260px;
    }
    .type-list {
      margin-top: 1rem;
    }
    .calendar-controls {
      display: flex;
      gap: 0.4rem;
    }
    .calendar-controls button {
      font-size: 1.15rem;
      min-width: 2.5rem;
    }
    .calendar-grid {
      display: grid;
      gap: 1px;
      grid-template-columns: repeat(7, minmax(90px, 1fr));
      overflow-x: auto;
    }
    .weekday {
      color: #56617a;
      font-size: 0.78rem;
      padding: 0.5rem;
      text-align: center;
    }
    .calendar-cell {
      background: #fbfcfe;
      border: 1px solid #edf0f5;
      min-height: 100px;
      padding: 0.4rem;
    }
    .calendar-cell.outside {
      background: #f5f7fb;
    }
    .calendar-cell > strong {
      color: #34405a;
      display: block;
      font-size: 0.8rem;
      margin-bottom: 0.3rem;
    }
    .calendar-event {
      background: #e9efff;
      border-radius: 0.25rem;
      color: #263b78;
      display: block;
      font-size: 0.68rem;
      margin-top: 0.25rem;
      overflow: hidden;
      padding: 0.2rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .empty-state {
      padding: 0.75rem 0;
    }
    @media (max-width: 650px) {
      .request-form,
      .admin-form {
        grid-template-columns: 1fr;
      }
      .request-form button,
      .admin-form button,
      .day-preview {
        grid-column: 1;
      }
      .panel {
        padding: 0.9rem;
      }
    }
  `,
})
export class LeavesComponent implements OnInit {
  private readonly api = inject(LeavesApiService);
  readonly auth = inject(AuthService);
  readonly isManager = () => this.auth.hasPermission('leave.manage');
  readonly weekdays = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

  readonly types = signal<LeaveType[]>([]);
  readonly balances = signal<LeaveBalance[]>([]);
  readonly employees = signal<LeaveEmployee[]>([]);
  readonly requests = signal<LeaveRequest[]>([]);
  readonly calendarRequests = signal<LeaveRequest[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly editingType = signal<LeaveType | null>(null);
  readonly calendarYear = signal(new Date().getFullYear());
  readonly calendarMonth = signal(new Date().getMonth() + 1);
  readonly selectedYear = signal(new Date().getFullYear());

  readonly requestForm = new FormGroup({
    leaveTypeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    startDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    endDate: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    reason: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(3), Validators.maxLength(1000)],
    }),
  });
  readonly balanceForm = new FormGroup({
    employeeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    leaveTypeId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    year: new FormControl(new Date().getFullYear(), {
      nonNullable: true,
      validators: [Validators.required, Validators.min(2000), Validators.max(2100)],
    }),
    entitledDays: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0), Validators.max(366)],
    }),
  });
  readonly typeForm = new FormGroup({
    code: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(2)] }),
    description: new FormControl('', { nonNullable: true }),
    isPaid: new FormControl(true, { nonNullable: true }),
    tracksBalance: new FormControl(true, { nonNullable: true }),
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    const manager = this.isManager();
    forkJoin({
      types: this.api.listTypes(),
      balances: manager
        ? this.api.listBalances(this.selectedYear())
        : this.api.myBalances(this.selectedYear()),
      requests: manager ? this.api.listRequests() : this.api.myRequests(),
      employees: manager ? this.api.listEmployees() : of([] as LeaveEmployee[]),
      calendar: this.api.calendar(this.calendarYear(), this.calendarMonth()),
    }).subscribe({
      next: (result) => {
        this.types.set(result.types);
        this.balances.set(result.balances);
        this.requests.set(result.requests);
        this.employees.set(result.employees);
        this.calendarRequests.set(result.calendar);
      },
      error: () => {
        this.error.set(
          'Impossible de charger les congés. Vérifiez votre profil employé et vos permissions.',
        );
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }

  activeTypes(): LeaveType[] {
    return this.types().filter((type) => type.isActive);
  }

  balanceTypes(): LeaveType[] {
    return this.types().filter((type) => type.isActive && type.tracksBalance);
  }

  previewDays(): number {
    const { startDate, endDate } = this.requestForm.getRawValue();
    if (!startDate || !endDate || endDate < startDate) return 0;
    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    let days = 0;
    for (let date = start; date <= end; date = new Date(date.getTime() + 86400000)) {
      const weekday = date.getUTCDay();
      if (weekday !== 0 && weekday !== 6) days += 1;
    }
    return days;
  }

  submitRequest(): void {
    if (this.requestForm.invalid || this.saving()) {
      this.requestForm.markAllAsTouched();
      return;
    }
    this.run(
      this.api.createRequest(this.requestForm.getRawValue()),
      'La demande n’a pas pu être envoyée. Vérifiez les dates, le solde et le profil employé.',
      () => this.requestForm.reset(),
    );
  }

  saveBalance(): void {
    if (this.balanceForm.invalid || this.saving()) {
      this.balanceForm.markAllAsTouched();
      return;
    }
    const values = this.balanceForm.getRawValue();
    this.selectedYear.set(values.year);
    this.run(
      this.api.setBalance(values),
      'Le solde n’a pas pu être enregistré. Il ne peut pas être inférieur aux jours déjà utilisés.',
      () => this.balanceForm.reset({
        employeeId: '',
        leaveTypeId: '',
        year: this.selectedYear(),
        entitledDays: 0,
      }),
    );
  }

  saveType(): void {
    if (this.typeForm.invalid || this.saving()) {
      this.typeForm.markAllAsTouched();
      return;
    }
    const editing = this.editingType();
    const { code, ...values } = this.typeForm.getRawValue();
    const request = editing
      ? this.api.updateType(editing.id, {
          name: values.name,
          description: values.description,
          isPaid: values.isPaid,
        })
      : this.api.createType({ code, ...values });
    this.run(request, 'Le type de congé n’a pas pu être enregistré.', () => {
      this.cancelTypeEdit();
    });
  }

  editType(type: LeaveType): void {
    this.editingType.set(type);
    this.typeForm.reset({
      code: type.code,
      name: type.name,
      description: type.description ?? '',
      isPaid: type.isPaid,
      tracksBalance: type.tracksBalance,
    });
  }

  cancelTypeEdit(): void {
    this.editingType.set(null);
    this.typeForm.reset({
      code: '',
      name: '',
      description: '',
      isPaid: true,
      tracksBalance: true,
    });
  }

  setTypeActive(type: LeaveType, isActive: boolean): void {
    this.run(
      this.api.updateType(type.id, {
        name: type.name,
        description: type.description ?? '',
        isPaid: type.isPaid,
        isActive,
      }),
      'Impossible de modifier l’état du type de congé.',
    );
  }

  deleteType(type: LeaveType): void {
    if (!window.confirm(`Supprimer le type de congé « ${type.name} » ?`)) return;
    this.run(
      this.api.deleteType(type.id),
      'Ce type ne peut pas être supprimé car il est déjà utilisé. Désactivez-le plutôt.',
    );
  }

  decide(request: LeaveRequest, decision: 'APPROVE' | 'REJECT'): void {
    const action = decision === 'APPROVE' ? 'approuver' : 'refuser';
    if (!window.confirm(`Confirmer : ${action} cette demande de congé ?`)) return;
    this.run(
      this.api.decideRequest(request.id, decision),
      'La décision a échoué. Vérifiez le solde et assurez-vous que la demande est encore en attente.',
    );
  }

  cancelRequest(request: LeaveRequest): void {
    if (!window.confirm('Annuler cette demande de congé ?')) return;
    this.run(
      this.api.cancelRequest(request.id),
      'La demande ne peut pas être annulée.',
    );
  }

  changeMonth(offset: number): void {
    const date = new Date(
      Date.UTC(this.calendarYear(), this.calendarMonth() - 1 + offset, 1),
    );
    this.calendarYear.set(date.getUTCFullYear());
    this.calendarMonth.set(date.getUTCMonth() + 1);
    this.loadCalendar();
  }

  calendarLabel(): string {
    return new Intl.DateTimeFormat('fr-FR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(this.calendarYear(), this.calendarMonth() - 1, 1)));
  }

  calendarCells(): CalendarCell[] {
    const year = this.calendarYear();
    const month = this.calendarMonth();
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
    const cells: CalendarCell[] = Array.from({ length: firstWeekday }, () => ({
      day: null,
      date: null,
    }));
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({
        day,
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      });
    }
    while (cells.length % 7 !== 0) cells.push({ day: null, date: null });
    return cells;
  }

  requestsForDate(date: string | null): LeaveRequest[] {
    if (!date) return [];
    return this.calendarRequests().filter(
      (request) => request.startDate.slice(0, 10) <= date && request.endDate.slice(0, 10) >= date,
    );
  }

  employeeName(employee?: LeaveEmployee): string {
    return employee
      ? `${employee.firstName} ${employee.lastName} (${employee.employeeNumber})`
      : 'Mon compte';
  }

  formatDate(date: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(date));
  }

  statusLabel(status: LeaveRequest['status']): string {
    return {
      PENDING: 'En attente',
      APPROVED: 'Approuvée',
      REJECTED: 'Refusée',
      CANCELLED: 'Annulée',
    }[status];
  }

  statusClass(status: LeaveRequest['status']): string {
    return `status ${status.toLowerCase()}`;
  }

  private loadCalendar(): void {
    this.api.calendar(this.calendarYear(), this.calendarMonth()).subscribe({
      next: (requests) => this.calendarRequests.set(requests),
      error: () => this.error.set('Impossible de charger le calendrier des congés.'),
    });
  }

  private run(
    request: Observable<unknown>,
    errorMessage: string,
    onSuccess?: () => void,
  ): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    request.subscribe({
      next: () => {
        onSuccess?.();
        this.load();
      },
      error: () => {
        this.error.set(errorMessage);
        this.saving.set(false);
      },
      complete: () => this.saving.set(false),
    });
  }
}
