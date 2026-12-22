import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import {
  Project,
  memberRoleLabel,
  PROJECT_STATUS_LABELS,
  ProjectStatus,
  ProjectSummary,
  ProjectsApiService,
} from '../../../core/projects/projects-api.service';

/** Card filter: a status, the delayed projects, or everything. */
type CardFilter = ProjectStatus | 'DELAYED' | null;

const PAGE_SIZE = 9;

/** « Dashboard projet »: counts by status, search and one card per project. */
@Component({
  selector: 'app-project-dashboard',
  imports: [DatePipe, RouterLink],
  templateUrl: './project-dashboard.component.html',
  styleUrls: ['../../../shared/page.scss', './project-dashboard.component.scss'],
})
export class ProjectDashboardComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);
  private readonly auth = inject(AuthService);

  readonly statusLabels = PROJECT_STATUS_LABELS;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly projects = signal<Project[]>([]);
  readonly summary = signal<ProjectSummary | null>(null);
  readonly search = signal('');
  readonly cardFilter = signal<CardFilter>(null);
  readonly page = signal(1);

  readonly filtered = computed(() => {
    const term = this.search().trim().toLowerCase();
    const filter = this.cardFilter();
    return this.projects().filter((project) => {
      if (term && !project.name.toLowerCase().includes(term)) {
        return false;
      }
      if (filter === 'DELAYED') {
        return project.isDelayed;
      }
      return !filter || project.status === filter;
    });
  });

  readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filtered().length / PAGE_SIZE)));
  readonly visible = computed(() => {
    const start = (Math.min(this.page(), this.pageCount()) - 1) * PAGE_SIZE;
    return this.filtered().slice(start, start + PAGE_SIZE);
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({ projects: this.api.list(), summary: this.api.summary() }).subscribe({
      next: ({ projects, summary }) => {
        this.projects.set(projects);
        this.summary.set(summary);
        this.loading.set(false);
      },
      error: () => {
        this.error.set('Impossible de charger les projets. Réessayez.');
        this.loading.set(false);
      },
    });
  }

  setSearch(value: string): void {
    this.search.set(value);
    this.page.set(1);
  }

  /** Clicking the selected card again shows every project. */
  toggleCard(filter: Exclude<CardFilter, null>): void {
    this.cardFilter.update((current) => (current === filter ? null : filter));
    this.page.set(1);
  }

  /** The signed-in user's role in the project, or « Équipe » for managers outside it. */
  myRole(project: Project): string {
    const userId = this.auth.user()?.id;
    const mine = project.members.filter((item) => item.employee.userId === userId);
    return mine.length ? mine.map(memberRoleLabel).join(' + ') : 'Équipe';
  }

  memberCount(project: Project): number {
    return project.members.length;
  }

  previousPage(): void {
    this.page.update((page) => Math.max(1, page - 1));
  }

  nextPage(): void {
    this.page.update((page) => Math.min(this.pageCount(), page + 1));
  }
}
