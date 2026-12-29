import { DatePipe } from '@angular/common';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  PROJECT_ROLE_LABELS,
  ProjectRole,
  ProjectsApiService,
  ProjectTask,
  ProjectTaskBoard,
  ProjectTaskPriority,
  ProjectTaskStatus,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
} from '../../../core/projects/projects-api.service';

interface TaskForm {
  title: string;
  description: string;
  priority: ProjectTaskPriority;
  dueDate: string;
  assigneeEmployeeId: string;
}

function emptyTaskForm(): TaskForm {
  return { title: '', description: '', priority: 'MEDIUM', dueDate: '', assigneeEmployeeId: '' };
}

/**
 * Tâches d'un projet : le Scrum Master, le Product Owner ou un gestionnaire les crée et
 * les assigne ; chaque membre voit l'avancement et change le statut de ses propres tâches.
 */
@Component({
  selector: 'app-project-tasks-dialog',
  imports: [DatePipe, FormsModule],
  styleUrls: ['../../../shared/page.scss', './project-tasks-dialog.component.scss'],
  template: `
    <dialog #dialog class="tasks-dialog" aria-labelledby="tasks-dialog-title" (close)="onClosed()">
      <div class="tasks-card">
        <header class="tasks-heading">
          <div>
            <p class="section-kicker">Tâches du projet</p>
            <h2 id="tasks-dialog-title">{{ board()?.project?.name ?? 'Chargement…' }}</h2>
            @if (board(); as data) {
              <p class="tasks-progress-text">{{ doneCount() }} / {{ data.tasks.length }} tâches terminées</p>
            }
          </div>
          <button class="icon-button" type="button" (click)="close()" aria-label="Fermer la fenêtre" title="Fermer">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </header>

        @if (board(); as data) {
          <div class="tasks-progress" aria-hidden="true"><span [style.width.%]="progress()"></span></div>
        }

        @if (error()) {
          <div class="notice notice-error" role="alert">{{ error() }}</div>
        }

        @if (loading()) {
          <p class="tasks-empty">Chargement des tâches…</p>
        } @else if (board(); as data) {
          @if (data.canEdit) {
            <form class="task-form" (ngSubmit)="save()">
              <div class="task-form-title">
                <strong>{{ editingId() ? 'Modifier la tâche' : 'Nouvelle tâche' }}</strong>
                @if (editingId()) {
                  <button class="link-button" type="button" (click)="resetForm()">Annuler la modification</button>
                }
              </div>
              <div class="task-form-grid">
                <label class="field field-wide">
                  <span>Titre *</span>
                  <input name="title" [(ngModel)]="form.title" maxlength="160" required placeholder="Ex. : Préparer la maquette de l’écran congés" />
                </label>
                <label class="field">
                  <span>Assigné à</span>
                  <select name="assignee" [(ngModel)]="form.assigneeEmployeeId">
                    <option value="">— Non assignée —</option>
                    @for (member of data.members; track member.employeeId) {
                      <option [value]="member.employeeId">{{ member.name }} · {{ rolesOf(member) }}</option>
                    }
                  </select>
                </label>
                <label class="field">
                  <span>Priorité</span>
                  <select name="priority" [(ngModel)]="form.priority">
                    @for (priority of priorities; track priority) {
                      <option [value]="priority">{{ priorityLabels[priority] }}</option>
                    }
                  </select>
                </label>
                <label class="field">
                  <span>Échéance</span>
                  <input name="dueDate" type="date" [(ngModel)]="form.dueDate" />
                </label>
                <label class="field field-wide">
                  <span>Description</span>
                  <textarea name="description" rows="2" [(ngModel)]="form.description" maxlength="2000" placeholder="Détails, critères de fin…"></textarea>
                </label>
              </div>
              <div class="task-form-actions">
                <button class="button button-primary" type="submit" [disabled]="saving() || form.title.trim().length < 2">
                  {{ editingId() ? 'Enregistrer' : 'Ajouter la tâche' }}
                </button>
              </div>
            </form>
          }

          <div class="task-columns">
            @for (status of statuses; track status) {
              <section class="task-column" [attr.aria-label]="statusLabels[status]">
                <h3><span class="dot" [class]="'dot dot-' + status"></span>{{ statusLabels[status] }} <small>{{ tasksBy(status).length }}</small></h3>
                @for (task of tasksBy(status); track task.id) {
                  <article class="task-item" [class.is-overdue]="isOverdue(task)">
                    <div class="task-top">
                      <strong>{{ task.title }}</strong>
                      <span class="priority" [class]="'priority priority-' + task.priority">{{ priorityLabels[task.priority] }}</span>
                    </div>
                    @if (task.description) {
                      <p class="task-description">{{ task.description }}</p>
                    }
                    <div class="task-meta">
                      <span>👤 {{ task.assignee ? task.assignee.firstName + ' ' + task.assignee.lastName : 'Non assignée' }}</span>
                      @if (task.dueDate) {
                        <span [class.overdue]="isOverdue(task)">📅 {{ task.dueDate | date: 'dd MMM yyyy' }}</span>
                      }
                    </div>
                    <div class="task-actions">
                      @if (task.canChangeStatus) {
                        <select [ngModel]="task.status" (ngModelChange)="changeStatus(task, $event)" [attr.aria-label]="'Statut de ' + task.title">
                          @for (option of statuses; track option) {
                            <option [value]="option">{{ statusLabels[option] }}</option>
                          }
                        </select>
                      }
                      @if (data.canEdit) {
                        <button class="action-icon" type="button" (click)="edit(task)" [attr.aria-label]="'Modifier ' + task.title" title="Modifier"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg></button>
                        <button class="action-icon is-danger" type="button" (click)="remove(task)" [attr.aria-label]="'Supprimer ' + task.title" title="Supprimer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg></button>
                      }
                    </div>
                  </article>
                } @empty {
                  <p class="tasks-empty">Aucune tâche.</p>
                }
              </section>
            }
          </div>
        }
      </div>
    </dialog>
  `,
})
export class ProjectTasksDialogComponent {
  private readonly api = inject(ProjectsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  /** Émis à la fermeture si des tâches ont changé (pour rafraîchir la page). */
  readonly changed = output<void>();

  readonly statuses: ProjectTaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE'];
  readonly priorities: ProjectTaskPriority[] = ['HIGH', 'MEDIUM', 'LOW'];
  readonly statusLabels = TASK_STATUS_LABELS;
  readonly priorityLabels = TASK_PRIORITY_LABELS;
  readonly roleLabels = PROJECT_ROLE_LABELS;

  readonly board = signal<ProjectTaskBoard | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly editingId = signal<string | null>(null);
  form: TaskForm = emptyTaskForm();
  private dirty = false;

  open(projectId: string): void {
    this.board.set(null);
    this.error.set('');
    this.resetForm();
    this.dirty = false;
    this.loading.set(true);
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
    this.api.tasks(projectId).subscribe({
      next: (board) => {
        this.board.set(board);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger les tâches.'));
      },
    });
  }

  close(): void {
    this.dialog().nativeElement.close();
  }

  onClosed(): void {
    if (this.dirty) this.changed.emit();
    this.dirty = false;
  }

  rolesOf(member: ProjectTaskBoard['members'][number]): string {
    return (member.roleLabels ?? (member.roles ?? [member.role]).map((role) => this.roleLabels[role as ProjectRole] ?? role)).join(' + ');
  }

  tasksBy(status: ProjectTaskStatus): ProjectTask[] {
    return this.board()?.tasks.filter((task) => task.status === status) ?? [];
  }

  doneCount(): number {
    return this.tasksBy('DONE').length;
  }

  progress(): number {
    const total = this.board()?.tasks.length ?? 0;
    return total ? Math.round((this.doneCount() / total) * 100) : 0;
  }

  isOverdue(task: ProjectTask): boolean {
    return !!task.dueDate && task.status !== 'DONE' && task.dueDate.slice(0, 10) < new Date().toISOString().slice(0, 10);
  }

  resetForm(): void {
    this.form = emptyTaskForm();
    this.editingId.set(null);
  }

  edit(task: ProjectTask): void {
    this.editingId.set(task.id);
    this.form = {
      title: task.title,
      description: task.description ?? '',
      priority: task.priority,
      dueDate: task.dueDate?.slice(0, 10) ?? '',
      assigneeEmployeeId: task.assigneeEmployeeId ?? '',
    };
  }

  save(): void {
    const board = this.board();
    if (!board) return;
    const payload = {
      title: this.form.title.trim(),
      description: this.form.description.trim() || null,
      priority: this.form.priority,
      dueDate: this.form.dueDate || null,
      assigneeEmployeeId: this.form.assigneeEmployeeId || null,
    };
    const editingId = this.editingId();
    const request = editingId
      ? this.api.updateTask(editingId, payload)
      : this.api.createTask(board.project.id, {
          ...payload,
          description: payload.description ?? undefined,
          dueDate: payload.dueDate ?? undefined,
          assigneeEmployeeId: payload.assigneeEmployeeId ?? undefined,
        });
    this.saving.set(true);
    this.error.set('');
    request.subscribe({
      next: (task) => {
        this.saving.set(false);
        this.replace(task, !editingId);
        this.resetForm();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible d’enregistrer la tâche.'));
      },
    });
  }

  changeStatus(task: ProjectTask, status: ProjectTaskStatus): void {
    this.error.set('');
    this.api.updateTaskStatus(task.id, status).subscribe({
      next: (updated) => this.replace(updated, false),
      error: (error: unknown) => this.error.set(apiErrorMessage(error, 'Impossible de changer le statut.')),
    });
  }

  async remove(task: ProjectTask): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer cette tâche ?',
      details: [{ label: 'Tâche', value: task.title }],
    });
    if (!confirmed) return;
    this.api.deleteTask(task.id).subscribe({
      next: () => {
        this.dirty = true;
        this.board.update((board) => board && { ...board, tasks: board.tasks.filter((item) => item.id !== task.id) });
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error, 'Impossible de supprimer la tâche.')),
    });
  }

  private replace(task: ProjectTask, added: boolean): void {
    this.dirty = true;
    this.board.update((board) => {
      if (!board) return board;
      const tasks = added
        ? [task, ...board.tasks]
        : board.tasks.map((item) => (item.id === task.id ? { ...item, ...task } : item));
      return { ...board, tasks };
    });
  }
}
