import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  DEFAULT_TASK_ASSIGNERS,
  TASK_ASSIGNER_OPTIONS,
  TaskAssignerRole,
  taskAssignersLabel,
  ProjectRules,
  ProjectRulesOverview,
  ProjectsApiService,
} from '../../../core/projects/projects-api.service';

/**
 * Configuration › Projets : composition des équipes projet. Une règle générale, et une
 * règle propre à une entreprise si besoin (grande entreprise avec plusieurs SM, start-up où
 * une personne cumule plusieurs rôles…).
 */
@Component({
  selector: 'app-project-rules',
  imports: [FormsModule, NgTemplateOutlet],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss', './project-rules.component.scss'],
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Règles des projets</h1>
        <p>Combien de Scrum Masters et de Product Owners par projet, et si une même personne peut cumuler plusieurs rôles. Chaque entreprise peut avoir sa propre règle.</p>
      </div>
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }
    @if (success()) {
      <div class="notice notice-success" role="status">{{ success() }}</div>
    }

    @if (overview(); as data) {
      <section class="rules-kpis">
        <article class="rules-kpi">
          <span class="kpi-icon kpi-blue" aria-hidden="true">🏢</span>
          <div><strong>{{ data.companies.length }}</strong><small>Entreprises</small></div>
        </article>
        <article class="rules-kpi">
          <span class="kpi-icon kpi-grey" aria-hidden="true">⚙</span>
          <div><strong>{{ generalCount() }}</strong><small>Suivent la règle générale</small></div>
        </article>
        <article class="rules-kpi">
          <span class="kpi-icon kpi-violet" aria-hidden="true">★</span>
          <div><strong>{{ data.companies.length - generalCount() }}</strong><small>Ont une règle propre</small></div>
        </article>
      </section>

      <section class="content-card">
        <div class="scope-bar" role="tablist" aria-label="Entreprise">
          <button type="button" role="tab" [class.is-active]="scope() === ''" [attr.aria-selected]="scope() === ''" (click)="scope.set('')">Général (toutes les entreprises)</button>
          @for (company of data.companies; track company.id) {
            <button type="button" role="tab" [class.is-active]="scope() === company.id" [attr.aria-selected]="scope() === company.id" (click)="scope.set(company.id)">
              {{ company.name }}@if (drafts()[company.id]) { <span aria-label="règle propre"> ★</span> }
            </button>
          }
        </div>
        <p class="scope-hint">
          @if (scope() === '') {
            La règle générale s’applique à toutes les entreprises qui n’ont pas de règle propre ({{ generalCount() }} actuellement).
          } @else if (drafts()[scope()]) {
            {{ companyName(scope()) }} a sa propre règle : ses projets la suivent au lieu de la règle générale.
          } @else {
            {{ companyName(scope()) }} suit la règle générale. Personnalisez-la pour lui donner sa propre règle (ex. grande entreprise avec plusieurs SM, start-up où l’on cumule les rôles).
          }
        </p>
      </section>

      @if (scope() === '') {
        <section class="content-card rules-card">
          <header class="rules-heading">
            <div>
              <h2>Règle générale</h2>
              <p>S’applique à toutes les entreprises qui n’ont pas de règle propre.</p>
            </div>
            <span class="rules-badge">Appliquée à {{ generalCount() }} entreprise(s)</span>
          </header>
          <ng-container *ngTemplateOutlet="editor; context: { $implicit: general }" />
          <footer class="rules-actions">
            <p class="rules-summary">{{ sentence(general) }}</p>
            <button class="button button-primary" type="button" (click)="save(null)" [disabled]="saving()">Enregistrer la règle générale</button>
          </footer>
        </section>

        <section class="content-card rules-card">
          <header class="rules-heading">
            <div>
              <h2>Vue d’ensemble des entreprises</h2>
              <p>Cliquez sur une entreprise pour voir ou modifier sa règle.</p>
            </div>
          </header>
          <div class="company-rules">
            @for (company of data.companies; track company.id) {
              @let draft = drafts()[company.id];
              <article class="company-rule" [class.is-custom]="draft">
                <div class="company-rule-head">
                  <span class="company-avatar" aria-hidden="true">{{ initials(company.name) }}</span>
                  <div class="company-rule-name">
                    <strong>{{ company.name }}</strong>
                    <span class="status-pill" [class.is-custom]="draft">{{ draft ? 'Règle propre' : 'Suit la règle générale' }}</span>
                  </div>
                  <div class="rule-chips">
                    <span class="rule-chip">{{ (draft ?? general).maxScrumMasters }} SM</span>
                    <span class="rule-chip">{{ (draft ?? general).maxProductOwners }} PO</span>
                    <span class="rule-chip">Tâches : {{ assignersLabel(draft ?? general) }}</span>
                    <span class="rule-chip" [class.is-on]="(draft ?? general).allowMultipleRoles">
                      {{ (draft ?? general).allowMultipleRoles ? 'Cumul autorisé' : 'Un rôle par personne' }}
                    </span>
                  </div>
                  <button class="button button-secondary" type="button" (click)="scope.set(company.id)">Ouvrir</button>
                </div>
              </article>
            } @empty {
              <p class="empty-state">Aucune entreprise. Créez-en une dans Organisation.</p>
            }
          </div>
        </section>
      } @else {
        @let draft = drafts()[scope()];
        <section class="content-card rules-card">
          <header class="rules-heading">
            <div>
              <h2>Règle de {{ companyName(scope()) }}</h2>
              <p>{{ draft ? 'Règle propre à cette entreprise.' : 'Cette entreprise suit la règle générale.' }}</p>
            </div>
            <span class="status-pill" [class.is-custom]="draft">{{ draft ? 'Règle propre' : 'Suit la règle générale' }}</span>
          </header>
          @if (draft) {
            <ng-container *ngTemplateOutlet="editor; context: { $implicit: draft }" />
            <footer class="rules-actions">
              <p class="rules-summary">{{ sentence(draft) }}</p>
              <button class="button button-secondary" type="button" (click)="reset(scope(), companyName(scope()))" [disabled]="saving()">Revenir à la règle générale</button>
              <button class="button button-primary" type="button" (click)="save(scope(), companyName(scope()))" [disabled]="saving()">Enregistrer</button>
            </footer>
          } @else {
            <div class="rule-chips">
              <span class="rule-chip">{{ general.maxScrumMasters }} SM</span>
              <span class="rule-chip">{{ general.maxProductOwners }} PO</span>
              <span class="rule-chip">Tâches : {{ assignersLabel(general) }}</span>
              <span class="rule-chip" [class.is-on]="general.allowMultipleRoles">{{ general.allowMultipleRoles ? 'Cumul autorisé' : 'Un rôle par personne' }}</span>
            </div>
            <footer class="rules-actions">
              <p class="rules-summary">{{ sentence(general) }}</p>
              <button class="button button-primary" type="button" (click)="customize(scope())">Personnaliser pour {{ companyName(scope()) }}</button>
            </footer>
          }
        </section>
      }
    } @else if (!error()) {
      <div class="loading-card"><span class="loading-dot"></span>Chargement…</div>
    }

    <ng-template #editor let-rules>
      <div class="rules-grid">
        <div class="rule-tile">
          <span class="rule-icon icon-sm" aria-hidden="true">SM</span>
          <div class="rule-text">
            <strong>Scrum Masters</strong>
            <small>Maximum par projet</small>
          </div>
          <div class="stepper">
            <button type="button" aria-label="Moins de Scrum Masters" (click)="step(rules, 'maxScrumMasters', -1)" [disabled]="rules.maxScrumMasters <= 1">−</button>
            <input type="number" min="1" max="20" aria-label="Scrum Masters par projet (max)" [(ngModel)]="rules.maxScrumMasters" [ngModelOptions]="{ standalone: true }" />
            <button type="button" aria-label="Plus de Scrum Masters" (click)="step(rules, 'maxScrumMasters', 1)" [disabled]="rules.maxScrumMasters >= 20">+</button>
          </div>
        </div>
        <div class="rule-tile">
          <span class="rule-icon icon-po" aria-hidden="true">PO</span>
          <div class="rule-text">
            <strong>Product Owners</strong>
            <small>Maximum par projet</small>
          </div>
          <div class="stepper">
            <button type="button" aria-label="Moins de Product Owners" (click)="step(rules, 'maxProductOwners', -1)" [disabled]="rules.maxProductOwners <= 1">−</button>
            <input type="number" min="1" max="20" aria-label="Product Owners par projet (max)" [(ngModel)]="rules.maxProductOwners" [ngModelOptions]="{ standalone: true }" />
            <button type="button" aria-label="Plus de Product Owners" (click)="step(rules, 'maxProductOwners', 1)" [disabled]="rules.maxProductOwners >= 20">+</button>
          </div>
        </div>
        <label class="rule-tile switch-tile" [class.is-on]="rules.allowMultipleRoles">
          <span class="rule-icon icon-mix" aria-hidden="true">⇄</span>
          <span class="rule-text">
            <strong>Cumul des rôles</strong>
            <small>Une personne peut être, par ex., Scrum Master et Développeur. Utile pour une petite équipe.</small>
          </span>
          <input class="switch" type="checkbox" role="switch" [(ngModel)]="rules.allowMultipleRoles" [ngModelOptions]="{ standalone: true }" />
        </label>
        <div class="rule-tile assigners-tile">
          <span class="rule-icon icon-task" aria-hidden="true">✓</span>
          <div class="rule-text">
            <strong>Qui assigne les tâches</strong>
            <small>Valeur proposée à la création d’un projet ; modifiable projet par projet.</small>
          </div>
          <div class="assigner-chips" role="group" aria-label="Qui assigne les tâches">
            @for (option of assignerOptions; track option.value) {
              <label class="assigner-chip" [class.is-on]="hasAssigner(rules, option.value)">
                <input type="checkbox" [checked]="hasAssigner(rules, option.value)" (change)="toggleAssigner(rules, option.value, $event)" />
                {{ option.label }}
              </label>
            }
          </div>
        </div>
      </div>
    </ng-template>
  `,
})
export class ProjectRulesComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);

  readonly overview = signal<ProjectRulesOverview | null>(null);
  /** Règles propres en cours d'édition, par entreprise. */
  readonly drafts = signal<Record<string, ProjectRules | undefined>>({});
  /** Entreprise affichée ('' = règle générale). */
  readonly scope = signal('');
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  general: ProjectRules = {
    maxScrumMasters: 1,
    maxProductOwners: 1,
    allowMultipleRoles: false,
    taskAssignerRoles: [...DEFAULT_TASK_ASSIGNERS],
  };
  readonly assignerOptions = TASK_ASSIGNER_OPTIONS;

  hasAssigner(rules: ProjectRules, role: TaskAssignerRole): boolean {
    return (rules.taskAssignerRoles?.length ? rules.taskAssignerRoles : DEFAULT_TASK_ASSIGNERS).includes(role);
  }

  toggleAssigner(rules: ProjectRules, role: TaskAssignerRole, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = rules.taskAssignerRoles?.length ? rules.taskAssignerRoles : [...DEFAULT_TASK_ASSIGNERS];
    const next = checked ? [...new Set([...current, role])] : current.filter((item) => item !== role);
    if (!next.length) {
      // Il faut au moins un rôle : on garde la case cochée.
      (event.target as HTMLInputElement).checked = true;
      this.error.set('Gardez au moins un rôle qui assigne les tâches.');
      return;
    }
    rules.taskAssignerRoles = next;
  }

  assignersLabel(rules: ProjectRules): string {
    return taskAssignersLabel(rules.taskAssignerRoles);
  }

  readonly generalCount = computed(
    () => (this.overview()?.companies ?? []).filter((company) => !this.drafts()[company.id]).length,
  );

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.rulesOverview().subscribe({
      next: (overview) => {
        this.general = { ...overview.general };
        const drafts: Record<string, ProjectRules | undefined> = {};
        for (const company of overview.companies) {
          if (company.rules) drafts[company.id] = { ...company.rules };
        }
        this.drafts.set(drafts);
        this.overview.set(overview);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error, 'Impossible de charger les règles des projets.')),
    });
  }

  companyName(id: string): string {
    return this.overview()?.companies.find((company) => company.id === id)?.name ?? 'l’entreprise';
  }

  initials(name: string): string {
    return name.trim().slice(0, 2).toUpperCase();
  }

  step(rules: ProjectRules, key: 'maxScrumMasters' | 'maxProductOwners', delta: number): void {
    rules[key] = Math.min(20, Math.max(1, (Number(rules[key]) || 1) + delta));
  }

  /** Phrase lisible qui résume la règle. */
  sentence(rules: ProjectRules): string {
    const sm = rules.maxScrumMasters > 1 ? `jusqu’à ${rules.maxScrumMasters} Scrum Masters` : '1 Scrum Master';
    const po = rules.maxProductOwners > 1 ? `jusqu’à ${rules.maxProductOwners} Product Owners` : '1 Product Owner';
    const mix = rules.allowMultipleRoles ? 'une personne peut cumuler plusieurs rôles' : 'un seul rôle par personne';
    return `Chaque projet : ${sm}, ${po} ; ${mix} ; tâches assignées par ${taskAssignersLabel(rules.taskAssignerRoles)}.`;
  }

  customize(companyId: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [companyId]: { ...this.general } }));
  }

  save(companyId: string | null, companyName?: string): void {
    const rules = companyId ? this.drafts()[companyId] : this.general;
    if (!rules) return;
    const payload = {
      maxScrumMasters: Math.min(20, Math.max(1, Math.round(Number(rules.maxScrumMasters) || 1))),
      maxProductOwners: Math.min(20, Math.max(1, Math.round(Number(rules.maxProductOwners) || 1))),
      allowMultipleRoles: !!rules.allowMultipleRoles,
      taskAssignerRoles: rules.taskAssignerRoles?.length ? rules.taskAssignerRoles : [...DEFAULT_TASK_ASSIGNERS],
      ...(companyId ? { companyId } : {}),
    };
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.saveRules(payload).subscribe({
      next: (saved) => {
        this.saving.set(false);
        if (companyId) {
          this.drafts.update((drafts) => ({ ...drafts, [companyId]: { ...saved } }));
        } else {
          this.general = { ...saved };
        }
        this.success.set(companyId ? `Règle de « ${companyName} » enregistrée.` : 'Règle générale enregistrée.');
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La règle n’a pas pu être enregistrée.'));
      },
    });
  }

  reset(companyId: string, companyName: string): void {
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.resetCompanyRules(companyId).subscribe({
      next: () => {
        this.saving.set(false);
        this.drafts.update((drafts) => {
          const next = { ...drafts };
          delete next[companyId];
          return next;
        });
        this.success.set(`« ${companyName} » suit de nouveau la règle générale.`);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La règle n’a pas pu être réinitialisée.'));
      },
    });
  }
}
