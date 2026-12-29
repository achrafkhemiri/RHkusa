import { DatePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  MyProjectWork,
  PROJECT_ROLE_LABELS,
  ProjectRole,
  PROJECT_STATUS_LABELS,
  ProjectsApiService,
  ProjectTask,
  ProjectTaskStatus,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from '../../../core/projects/projects-api.service';
import { ProjectTasksDialogComponent } from '../tasks/project-tasks-dialog.component';

type TaskFilter = 'OPEN' | ProjectTaskStatus | 'ALL';

/** Compte employé : les projets dont il est membre et les tâches qui lui sont assignées. */
import { PaginatorComponent, pager } from '../../../shared/pagination';
import { FocusTargetDirective, revealFocus } from '../../../shared/focus-target';

@Component({
  selector: 'app-my-project-work',
  imports: [PaginatorComponent, FocusTargetDirective, DatePipe, FormsModule, ProjectTasksDialogComponent],
  styleUrls: ['../../../shared/page.scss', './my-project-work.component.scss'],
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Mon espace</p>
        <h1>Mes projets et tâches</h1>
        <p>Les projets auxquels vous participez et les tâches qui vous sont assignées.</p>
      </div>
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement…</div>
    } @else if (work(); as data) {
      @if (!data.hasEmployee) {
        <div class="notice">Ce compte n’est pas lié à une fiche employé : aucun projet ni tâche à afficher.</div>
      } @else {
        <ul class="work-kpis" aria-label="Résumé">
          <li><strong>{{ data.projects.length }}</strong><span>Projets</span></li>
          <li><strong>{{ countBy('TODO') }}</strong><span>À faire</span></li>
          <li><strong>{{ countBy('IN_PROGRESS') }}</strong><span>En cours</span></li>
          <li class="kpi-alert"><strong>{{ overdueCount() }}</strong><span>En retard</span></li>
          <li class="kpi-done"><strong>{{ countBy('DONE') }}</strong><span>Terminées</span></li>
        </ul>

        <section class="content-card">
          <header class="block-heading">
            <h2>Mes tâches</h2>
            <div class="filter-chips" role="group" aria-label="Filtrer les tâches">
              @for (option of filters; track option.value) {
                <button type="button" [class.active]="filter() === option.value" (click)="filter.set(option.value)">{{ option.label }}</button>
              }
            </div>
          </header>
          @if (filteredTasks().length) {
            <div class="table-scroll">
              <table class="work-table">
                <thead>
                  <tr>
                    <th scope="col">Tâche</th>
                    <th scope="col">Projet</th>
                    <th scope="col">Priorité</th>
                    <th scope="col">Échéance</th>
                    <th scope="col">Statut</th>
                  </tr>
                </thead>
                <tbody>
                  @for (task of tasksPager.items(); track task.id) {
                    <tr [class.is-overdue]="isOverdue(task)" [appFocusTarget]="task.id">
                      <td>
                        <strong>{{ task.title }}</strong>
                        @if (task.description) { <small>{{ task.description }}</small> }
                      </td>
                      <td>{{ task.project.name }}@if (task.project.company) { <small>{{ task.project.company.name }}</small> }</td>
                      <td><span class="priority" [class]="'priority priority-' + task.priority">{{ priorityLabels[task.priority] }}</span></td>
                      <td [class.overdue]="isOverdue(task)">{{ task.dueDate ? (task.dueDate | date: 'dd MMM yyyy') : '—' }}</td>
                      <td>
                        <select class="status-select" [class]="'status-select status-' + task.status" [ngModel]="task.status" (ngModelChange)="changeStatus(task, $event)" [attr.aria-label]="'Statut de ' + task.title">
                          @for (status of statuses; track status) {
                            <option [value]="status">{{ statusLabels[status] }}</option>
                          }
                        </select>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <app-paginator [pager]="tasksPager" label="tâches" />
          } @else {
            <p class="empty-state">Aucune tâche dans cette vue.</p>
          }
        </section>

        <section class="content-card">
          <header class="block-heading"><h2>Mes projets</h2></header>
          <div class="project-grid">
            @for (project of data.projects; track project.id) {
              <article class="project-card" [appFocusTarget]="project.id">
                <div class="project-top">
                  <div>
                    <h3>{{ project.name }}</h3>
                    <p>{{ project.company?.name || 'Sans entreprise' }} · {{ rolesOf(project) }}</p>
                  </div>
                  <span class="status-pill" [class]="'status-pill status-' + project.status">{{ projectStatusLabels[project.status] }}</span>
                </div>
                <p class="project-dates">{{ project.startDate | date: 'dd MMM yyyy' }} → {{ project.endDate | date: 'dd MMM yyyy' }}</p>
                <div class="project-progress" aria-hidden="true"><span [style.width.%]="project.taskCount ? (project.doneCount / project.taskCount) * 100 : 0"></span></div>
                <p class="project-counts">{{ project.doneCount }} / {{ project.taskCount }} tâches terminées · {{ project.myOpenTasks }} à traiter pour moi</p>
                <button class="button button-secondary button-small" type="button" (click)="tasksDialog().open(project.id)">
                  {{ project.canEditTasks ? 'Gérer les tâches' : 'Voir les tâches' }}
                </button>
              </article>
            } @empty {
              <p class="empty-state">Vous n’êtes membre d’aucun projet actif.</p>
            }
          </div>
        </section>
      }
    }

    <app-project-tasks-dialog (changed)="load()" />
  `,
})
export class MyProjectWorkComponent implements OnInit {
  /** Pagination du tableau (tâches). */
  readonly tasksPager = pager(() => this.filteredTasks());
  private readonly api = inject(ProjectsApiService);
  readonly tasksDialog = viewChild.required(ProjectTasksDialogComponent);

  readonly statuses: ProjectTaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE'];
  readonly statusLabels = TASK_STATUS_LABELS;
  readonly priorityLabels = TASK_PRIORITY_LABELS;
  readonly roleLabels = PROJECT_ROLE_LABELS;
  readonly projectStatusLabels = PROJECT_STATUS_LABELS;
  readonly filters: { value: TaskFilter; label: string }[] = [
    { value: 'OPEN', label: 'À traiter' },
    { value: 'TODO', label: 'À faire' },
    { value: 'IN_PROGRESS', label: 'En cours' },
    { value: 'DONE', label: 'Terminées' },
    { value: 'ALL', label: 'Toutes' },
  ];

  readonly work = signal<MyProjectWork | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly filter = signal<TaskFilter>('OPEN');

  readonly filteredTasks = computed(() => {
    const tasks = this.work()?.tasks ?? [];
    const filter = this.filter();
    if (filter === 'ALL') return tasks;
    if (filter === 'OPEN') return tasks.filter((task) => task.status !== 'DONE');
    return tasks.filter((task) => task.status === filter);
  });

  readonly overdueCount = computed(() => (this.work()?.tasks ?? []).filter((task) => this.isOverdue(task)).length);

  constructor() {
    // Clic sur une notification : la tâche assignée (filtre « Toutes » si besoin, bonne page),
    // ou la carte du projet pour un ajout à un projet.
    revealFocus((id) => {
      const isTask = (task: ProjectTask) => task.id === id;
      if (!(this.work()?.tasks ?? []).some(isTask)) return;
      if (!this.filteredTasks().some(isTask)) untracked(() => this.filter.set('ALL'));
      this.tasksPager.reveal(isTask);
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.myWork().subscribe({
      next: (work) => {
        this.work.set(work);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger vos projets.'));
      },
    });
  }

  rolesOf(project: MyProjectWork['projects'][number]): string {
    return (project.roleLabels ?? (project.roles ?? [project.role]).map((role) => this.roleLabels[role as ProjectRole] ?? role)).join(' + ');
  }

  countBy(status: ProjectTaskStatus): number {
    return (this.work()?.tasks ?? []).filter((task) => task.status === status).length;
  }

  isOverdue(task: ProjectTask): boolean {
    return !!task.dueDate && task.status !== 'DONE' && task.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
  }

  changeStatus(task: ProjectTask, status: ProjectTaskStatus): void {
    this.error.set('');
    this.api.updateTaskStatus(task.id, status).subscribe({
      next: () => this.load(),
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'Impossible de changer le statut.'));
        this.load();
      },
    });
  }
}
