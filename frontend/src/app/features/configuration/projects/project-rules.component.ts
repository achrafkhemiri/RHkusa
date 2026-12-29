import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  ALL_MEMBERS,
  frameBounds,
  OBJECTIVE_KIND_LABELS,
  OBJECTIVE_MODE_LABELS,
  ObjectiveKind,
  ObjectiveMode,
  ProjectFrame,
  ProjectRules,
  ProjectRulesOverview,
  ProjectsApiService,
  ProjectType,
  taskAssignersLabel,
} from '../../../core/projects/projects-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';

/** Dénominations proposées en un clic. */
const FRAME_SUGGESTIONS = ['Chef de projet', 'Sponsor', 'Scrum Master', 'Product Owner', 'Référent technique'];

const newKey = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

const clone = <T>(value: T): T => structuredClone(value);

/**
 * Configuration › Projets : types de projets (cadres attendus, objectif, qui assigne les tâches)
 * et cumul des rôles. Une règle générale, et une règle propre à une entreprise si besoin.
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
        <p>Types de projets proposés à la création, cadres attendus pour chacun, objectif du projet, cumul des rôles et qui assigne les tâches. Chaque entreprise peut avoir sa propre règle.</p>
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
          <button type="button" role="tab" [class.is-active]="scope() === ''" [attr.aria-selected]="scope() === ''" (click)="setScope('')">Général (toutes les entreprises)</button>
          @for (company of data.companies; track company.id) {
            <button type="button" role="tab" [class.is-active]="scope() === company.id" [attr.aria-selected]="scope() === company.id" (click)="setScope(company.id)">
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
            {{ companyName(scope()) }} suit la règle générale. Personnalisez-la pour lui donner ses propres types de projets et cadres.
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
              @let rules = draft ?? general;
              <article class="company-rule" [class.is-custom]="draft">
                <div class="company-rule-head">
                  <span class="company-avatar" aria-hidden="true">{{ initials(company.name) }}</span>
                  <div class="company-rule-name">
                    <strong>{{ company.name }}</strong>
                    <span class="status-pill" [class.is-custom]="draft">{{ draft ? 'Règle propre' : 'Suit la règle générale' }}</span>
                  </div>
                  <div class="rule-chips">
                    <span class="rule-chip">{{ activeTypes(rules).length }} type(s) de projet</span>
                    @for (type of activeTypes(rules).slice(0, 3); track type.key) {
                      <span class="rule-chip">{{ type.name }}</span>
                    }
                    <span class="rule-chip" [class.is-on]="rules.allowMultipleRoles">
                      {{ rules.allowMultipleRoles ? 'Cumul autorisé' : 'Un rôle par personne' }}
                    </span>
                  </div>
                  <button class="button button-secondary" type="button" (click)="setScope(company.id)">Ouvrir</button>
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
              @for (type of activeTypes(general); track type.key) {
                <span class="rule-chip">{{ type.name }}</span>
              }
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
        <label class="rule-tile switch-tile" [class.is-on]="rules.allowMultipleRoles">
          <span class="rule-icon icon-mix" aria-hidden="true">⇄</span>
          <span class="rule-text">
            <strong>Cumul des rôles</strong>
            <small>Une même personne peut tenir plusieurs dénominations sur un projet (ex. Chef de projet et Référent technique). Utile pour une petite équipe.</small>
          </span>
          <input class="switch" type="checkbox" role="switch" [(ngModel)]="rules.allowMultipleRoles" [ngModelOptions]="{ standalone: true }" />
        </label>
      </div>

      <div class="types-layout">
        <aside class="types-list" aria-label="Types de projets">
          <div class="types-list-head">
            <strong>Types de projets</strong>
            <small>{{ activeTypes(rules).length }} actif(s) sur {{ rules.projectTypes.length }}</small>
          </div>
          @for (type of rules.projectTypes; track type.key) {
            <button type="button" class="type-item" [class.is-selected]="selectedType(rules)?.key === type.key" [class.is-off]="!type.isActive" (click)="selectedKey.set(type.key)">
              <span class="type-item-name">{{ type.name || 'Sans nom' }}</span>
              <span class="type-item-meta">{{ type.frames.length }} cadre(s) · {{ type.isActive ? 'Actif' : 'Désactivé' }}</span>
            </button>
          }
          <button type="button" class="button button-secondary add-type" (click)="addType(rules)">+ Ajouter un type</button>
        </aside>

        @if (selectedType(rules); as type) {
          <div class="type-editor">
            <div class="type-editor-head">
              <label class="field type-name">
                <span>Nom du type</span>
                <input [(ngModel)]="type.name" [ngModelOptions]="{ standalone: true }" maxlength="80" placeholder="ex. Cycle en V" />
              </label>
              <label class="inline-switch">
                <input class="switch" type="checkbox" role="switch" [(ngModel)]="type.isActive" [ngModelOptions]="{ standalone: true }" />
                {{ type.isActive ? 'Actif' : 'Désactivé' }}
              </label>
              <button type="button" class="button button-danger-quiet" (click)="removeType(rules, type)">Supprimer</button>
            </div>
            <label class="field">
              <span>Description <small>(facultatif)</small></span>
              <input [(ngModel)]="type.description" [ngModelOptions]="{ standalone: true }" maxlength="300" placeholder="ex. Phases séquentielles : spécification, réalisation, recette." />
            </label>

            <section class="type-block">
              <header>
                <strong>Dénominations des cadres</strong>
                <small>Rôles attendus sur un projet de ce type, avec leur nombre (min..max). Obligatoire = au moins 1.</small>
              </header>
              @if (type.frames.length) {
                <div class="frames-table" role="table" aria-label="Dénominations des cadres">
                  <div class="frames-row frames-head" role="row">
                    <span role="columnheader">Libellé</span>
                    <span role="columnheader">Min</span>
                    <span role="columnheader">Max</span>
                    <span role="columnheader">Obligatoire</span>
                    <span role="columnheader">Modifie le projet</span>
                    <span role="columnheader"><span class="sr-only">Retirer</span></span>
                  </div>
                  @for (frame of type.frames; track frame.key) {
                    <div class="frames-row" role="row">
                      <input role="cell" [(ngModel)]="frame.label" [ngModelOptions]="{ standalone: true }" maxlength="80" [attr.aria-label]="'Libellé du cadre'" />
                      <input role="cell" type="number" min="0" max="50" [ngModel]="frame.min" (ngModelChange)="setMin(frame, $event)" [ngModelOptions]="{ standalone: true }" [attr.aria-label]="'Minimum pour ' + frame.label" />
                      <span role="cell" class="max-cell">
                        @if (frame.max !== null) {
                          <input type="number" min="1" max="50" [ngModel]="frame.max" (ngModelChange)="setMax(frame, $event)" [ngModelOptions]="{ standalone: true }" [attr.aria-label]="'Maximum pour ' + frame.label" />
                        } @else {
                          <span class="unlimited">N</span>
                        }
                        <label class="mini-check" title="Pas de maximum (1..N)">
                          <input type="checkbox" [checked]="frame.max === null" (change)="toggleUnlimited(frame, $event)" /> illimité
                        </label>
                      </span>
                      <span role="cell"><input class="switch" type="checkbox" role="switch" [checked]="frame.min >= 1" (change)="toggleRequired(frame, $event)" [attr.aria-label]="frame.label + ' obligatoire'" /></span>
                      <span role="cell"><input type="checkbox" [(ngModel)]="frame.canEditProject" [ngModelOptions]="{ standalone: true }" [attr.aria-label]="frame.label + ' peut modifier le projet'" /></span>
                      <button role="cell" type="button" class="icon-remove" (click)="removeFrame(type, frame)" [attr.aria-label]="'Retirer ' + frame.label" title="Retirer">×</button>
                    </div>
                  }
                </div>
              } @else {
                <p class="empty-inline">Aucun cadre : les projets de ce type n’auront que des membres.</p>
              }
              <div class="frame-add">
                <button type="button" class="button button-secondary button-small" (click)="addFrame(type)">+ Ajouter une dénomination</button>
                @for (label of suggestions(type); track label) {
                  <button type="button" class="suggestion" (click)="addFrame(type, label)">+ {{ label }}</button>
                }
              </div>
            </section>

            <section class="type-block">
              <header>
                <strong>Objectif du projet</strong>
                <small>Champ affiché à la création d’un projet de ce type.</small>
              </header>
              <div class="segmented" role="radiogroup" aria-label="Champ objectif">
                @for (mode of objectiveModes; track mode) {
                  <button type="button" role="radio" [attr.aria-checked]="type.objectiveMode === mode" [class.is-active]="type.objectiveMode === mode" (click)="type.objectiveMode = mode">{{ objectiveModeLabels[mode] }}</button>
                }
              </div>
              @if (type.objectiveMode !== 'HIDDEN') {
                <div class="objective-grid">
                  <label class="field">
                    <span>Libellé du champ</span>
                    <input [(ngModel)]="type.objectiveLabel" [ngModelOptions]="{ standalone: true }" maxlength="80" placeholder="ex. Livrable attendu" />
                  </label>
                  <label class="field">
                    <span>Nature de l’objectif</span>
                    <select [(ngModel)]="type.objectiveKind" [ngModelOptions]="{ standalone: true }">
                      @for (kind of objectiveKinds; track kind) {
                        <option [value]="kind">{{ objectiveKindLabels[kind] }}</option>
                      }
                    </select>
                  </label>
                </div>
                <div class="templates">
                  <span class="templates-label">Modèles proposés à la création <small>(facultatif)</small></span>
                  <div class="template-chips">
                    @for (template of type.objectiveTemplates; track template) {
                      <span class="template-chip">{{ template }}<button type="button" (click)="removeTemplate(type, template)" [attr.aria-label]="'Retirer le modèle ' + template">×</button></span>
                    }
                  </div>
                  <div class="template-add">
                    <input #templateInput maxlength="200" placeholder="ex. Réduire le délai de traitement de 20 %" (keydown.enter)="$event.preventDefault(); addTemplate(type, templateInput)" aria-label="Nouveau modèle d’objectif" />
                    <button type="button" class="button button-secondary button-small" (click)="addTemplate(type, templateInput)">Ajouter</button>
                  </div>
                </div>
              }
            </section>

            <section class="type-block">
              <header>
                <strong>Qui assigne les tâches</strong>
                <small>Valeur proposée à la création d’un projet de ce type ; modifiable projet par projet.</small>
              </header>
              <div class="assigner-chips" role="group" aria-label="Qui assigne les tâches">
                @for (frame of type.frames; track frame.key) {
                  <label class="assigner-chip" [class.is-on]="type.taskAssignerRoles.includes(frame.key)">
                    <input type="checkbox" [checked]="type.taskAssignerRoles.includes(frame.key)" (change)="toggleAssigner(type, frame.key, $event)" />
                    {{ frame.label || 'Cadre sans libellé' }}
                  </label>
                }
                <label class="assigner-chip" [class.is-on]="type.taskAssignerRoles.includes(allMembers)">
                  <input type="checkbox" [checked]="type.taskAssignerRoles.includes(allMembers)" (change)="toggleAssigner(type, allMembers, $event)" />
                  Tous les membres
                </label>
              </div>
            </section>
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class ProjectRulesComponent implements OnInit {
  private readonly api = inject(ProjectsApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  readonly overview = signal<ProjectRulesOverview | null>(null);
  /** Règles propres en cours d'édition, par entreprise. */
  readonly drafts = signal<Record<string, ProjectRules | undefined>>({});
  /** Entreprise affichée ('' = règle générale). */
  readonly scope = signal('');
  /** Type de projet ouvert dans l'éditeur. */
  readonly selectedKey = signal('');
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  general: ProjectRules = { allowMultipleRoles: false, projectTypes: [] };

  readonly allMembers = ALL_MEMBERS;
  readonly objectiveModes = Object.keys(OBJECTIVE_MODE_LABELS) as ObjectiveMode[];
  readonly objectiveModeLabels = OBJECTIVE_MODE_LABELS;
  readonly objectiveKinds = Object.keys(OBJECTIVE_KIND_LABELS) as ObjectiveKind[];
  readonly objectiveKindLabels = OBJECTIVE_KIND_LABELS;

  readonly generalCount = computed(
    () => (this.overview()?.companies ?? []).filter((company) => !this.drafts()[company.id]).length,
  );

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api.rulesOverview().subscribe({
      next: (overview) => {
        this.general = clone(overview.general);
        const drafts: Record<string, ProjectRules | undefined> = {};
        for (const company of overview.companies) {
          if (company.rules) drafts[company.id] = clone(company.rules);
        }
        this.drafts.set(drafts);
        this.overview.set(overview);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error, 'Impossible de charger les règles des projets.')),
    });
  }

  setScope(scope: string): void {
    this.scope.set(scope);
    this.selectedKey.set('');
  }

  companyName(id: string): string {
    return this.overview()?.companies.find((company) => company.id === id)?.name ?? 'l’entreprise';
  }

  initials(name: string): string {
    return name.trim().slice(0, 2).toUpperCase();
  }

  activeTypes(rules: ProjectRules): ProjectType[] {
    return rules.projectTypes.filter((type) => type.isActive);
  }

  /** Type ouvert, sinon le premier. */
  selectedType(rules: ProjectRules): ProjectType | undefined {
    return rules.projectTypes.find((type) => type.key === this.selectedKey()) ?? rules.projectTypes[0];
  }

  /** Phrase lisible qui résume la règle. */
  sentence(rules: ProjectRules): string {
    const types = this.activeTypes(rules);
    const list = types
      .map((type) => {
        const frames = type.frames.map((frame) => `${frame.label} ${frameBounds(frame)}`).join(', ');
        return frames ? `${type.name} (${frames})` : type.name;
      })
      .join(' ; ');
    const mix = rules.allowMultipleRoles ? 'une personne peut cumuler plusieurs rôles' : 'un seul rôle par personne';
    return `${types.length} type(s) de projet : ${list || 'aucun'}. ${mix[0].toUpperCase()}${mix.slice(1)}.`;
  }

  // ── Types ──

  addType(rules: ProjectRules): void {
    const key = newKey('T');
    const managerKey = newKey('F');
    rules.projectTypes = [
      ...rules.projectTypes,
      {
        key,
        name: 'Nouveau type',
        description: null,
        isActive: true,
        frames: [{ key: managerKey, label: 'Chef de projet', min: 1, max: 1, canEditProject: true }],
        objectiveMode: 'OPTIONAL',
        objectiveLabel: 'Objectif du projet',
        objectiveKind: 'TEXT',
        objectiveTemplates: [],
        taskAssignerRoles: [managerKey],
      },
    ];
    this.selectedKey.set(key);
  }

  async removeType(rules: ProjectRules, type: ProjectType): Promise<void> {
    if (type.isActive && this.activeTypes(rules).length === 1) {
      this.error.set('Gardez au moins un type de projet actif.');
      return;
    }
    const confirmed = await this.confirmDialog.confirm({
      title: `Supprimer le type « ${type.name} » ?`,
      message:
        'Il ne sera plus proposé à la création. Les projets déjà créés gardent leur type et leurs cadres. Pensez à enregistrer la règle.',
      confirmLabel: 'Supprimer',
    });
    if (!confirmed) return;
    rules.projectTypes = rules.projectTypes.filter((item) => item.key !== type.key);
    this.selectedKey.set('');
  }

  // ── Cadres ──

  suggestions(type: ProjectType): string[] {
    const used = new Set(type.frames.map((frame) => frame.label.trim().toLocaleLowerCase('fr')));
    return FRAME_SUGGESTIONS.filter((label) => !used.has(label.toLocaleLowerCase('fr')));
  }

  addFrame(type: ProjectType, label = ''): void {
    type.frames = [...type.frames, { key: newKey('F'), label, min: 0, max: 1, canEditProject: false }];
  }

  removeFrame(type: ProjectType, frame: ProjectFrame): void {
    type.frames = type.frames.filter((item) => item.key !== frame.key);
    type.taskAssignerRoles = type.taskAssignerRoles.filter((role) => role !== frame.key);
    if (!type.taskAssignerRoles.length) type.taskAssignerRoles = [ALL_MEMBERS];
  }

  setMin(frame: ProjectFrame, value: number | string): void {
    frame.min = Math.min(50, Math.max(0, Math.round(Number(value) || 0)));
    if (frame.max !== null && frame.max < frame.min) frame.max = Math.max(1, frame.min);
  }

  setMax(frame: ProjectFrame, value: number | string): void {
    frame.max = Math.min(50, Math.max(1, Math.round(Number(value) || 1)));
    if (frame.min > frame.max) frame.min = frame.max;
  }

  toggleUnlimited(frame: ProjectFrame, event: Event): void {
    frame.max = (event.target as HTMLInputElement).checked ? null : Math.max(1, frame.min);
  }

  toggleRequired(frame: ProjectFrame, event: Event): void {
    frame.min = (event.target as HTMLInputElement).checked ? Math.max(1, frame.min) : 0;
    if (frame.max !== null && frame.max < frame.min) frame.max = frame.min;
  }

  // ── Objectif ──

  addTemplate(type: ProjectType, input: HTMLInputElement): void {
    const value = input.value.replace(/\s+/g, ' ').trim();
    if (!value) return;
    if (!type.objectiveTemplates.includes(value)) type.objectiveTemplates = [...type.objectiveTemplates, value];
    input.value = '';
  }

  removeTemplate(type: ProjectType, template: string): void {
    type.objectiveTemplates = type.objectiveTemplates.filter((item) => item !== template);
  }

  // ── Qui assigne les tâches ──

  toggleAssigner(type: ProjectType, role: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const next = checked
      ? [...new Set([...type.taskAssignerRoles, role])]
      : type.taskAssignerRoles.filter((item) => item !== role);
    if (!next.length) {
      // Il faut au moins un choix : on garde la case cochée.
      (event.target as HTMLInputElement).checked = true;
      this.error.set('Gardez au moins un rôle qui assigne les tâches.');
      return;
    }
    type.taskAssignerRoles = next;
  }

  assignersLabel(type: ProjectType): string {
    return taskAssignersLabel(type.taskAssignerRoles, type.frames);
  }

  // ── Enregistrement ──

  customize(companyId: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [companyId]: clone(this.general) }));
  }

  save(companyId: string | null, companyName?: string): void {
    const rules = companyId ? this.drafts()[companyId] : this.general;
    if (!rules) return;
    const payload = {
      allowMultipleRoles: !!rules.allowMultipleRoles,
      projectTypes: rules.projectTypes.map((type) => ({
        ...type,
        name: type.name.trim(),
        description: type.description?.trim() || null,
        objectiveLabel: type.objectiveLabel?.trim() || null,
        frames: type.frames.map((frame) => ({ ...frame, label: frame.label.trim() })),
      })),
      ...(companyId ? { companyId } : {}),
    };
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.saveRules(payload).subscribe({
      next: (saved) => {
        this.saving.set(false);
        if (companyId) {
          this.drafts.update((drafts) => ({ ...drafts, [companyId]: clone(saved) }));
        } else {
          this.general = clone(saved);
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
