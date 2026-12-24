import { NgTemplateOutlet } from '@angular/common';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { CertificatesApiService } from '../../../core/certificates/certificates-api.service';
import {
  ConfigurationApiService,
  WORKFLOW_ROLES,
  WorkflowChain,
  WorkflowGroup,
  WorkflowRequestType,
  WorkflowStepRole,
} from '../../../core/configuration/configuration-api.service';
import { apiErrorMessage } from '../../../core/http-error';
import { LeavesApiService } from '../../../core/leaves/leaves-api.service';

/** Sous-type d'une demande : type de congé ou type d'attestation. */
interface SubType {
  code: string;
  name: string;
}

interface RequestTab {
  type: WorkflowRequestType;
  label: string;
  title: string;
  hasSubTypes: boolean;
}

const TABS: RequestTab[] = [
  { type: 'LEAVE', label: 'Congés', title: 'Congés', hasSubTypes: true },
  { type: 'TRAINING', label: 'Formations', title: 'Formations', hasSubTypes: false },
  { type: 'CERTIFICATE', label: 'Attestations', title: 'Attestations', hasSubTypes: true },
];

/** Présentation des étapes : libellé, description, couleur et icône. */
const STEP_META: Record<WorkflowStepRole, { title: string; short: string; description: string; color: string; icon: string }> = {
  TEAM_LEAD: {
    title: 'Étape Chef d’équipe',
    short: 'Chef d’équipe',
    description: 'Validation par le chef de l’équipe du demandeur',
    color: '#0f766e',
    icon: 'M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6L3.3 9.2l6.1-.6z',
  },
  MANAGER: {
    title: 'Étape Manager',
    short: 'Manager',
    description: 'Validation par le responsable du département',
    color: '#4f46e5',
    icon: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
  },
  HR: {
    title: 'Étape RH',
    short: 'RH',
    description: 'Validation finale et administrative',
    color: '#16a34a',
    icon: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20v-1a5 5 0 0 1 10 0v1M17 11a2.5 2.5 0 1 0 0-5M21 20v-1a4 4 0 0 0-3-3.9',
  },
  ADMIN: {
    title: 'Étape Admin',
    short: 'Admin',
    description: 'Validation par l’administrateur système',
    color: '#475569',
    icon: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z',
  },
};

const ORDER = WORKFLOW_ROLES.map((item) => item.role);

/** « Workflows de validation » : qui valide les demandes, et dans quel ordre. */
@Component({
  selector: 'app-workflows',
  imports: [NgTemplateOutlet],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss'],
  styles: `
    .wf-tabs { border-bottom: 1px solid var(--accent-line); display: flex; margin-bottom: 1.2rem; }
    .wf-tabs button {
      background: none; border: 0; border-bottom: 3px solid transparent; color: var(--text-2); cursor: pointer;
      flex: 1; font: inherit; font-size: 0.95rem; font-weight: 650; padding: 0.85rem 1rem;
    }
    .wf-tabs button.is-active { border-bottom-color: var(--accent); color: var(--text); }
    .wf-tabs button:hover { color: var(--text); }

    .divider { align-items: center; color: var(--text-3); display: flex; font-size: 0.7rem; font-weight: 750; gap: 0.8rem; letter-spacing: 0.12em; margin: 1.4rem 0 1rem; text-transform: uppercase; }
    .divider::before, .divider::after { background: var(--accent-soft); content: ''; flex: 1; height: 1px; }

    .wf-card { background: var(--surface); border: 1px solid var(--accent-line); border-radius: 1rem; overflow: hidden; }
    .wf-head { align-items: center; background: linear-gradient(120deg, var(--ink), var(--accent-strong)); color: #fff; display: flex; gap: 1rem; padding: 1.2rem 1.4rem; }
    .wf-head-icon { align-items: center; background: rgba(255, 255, 255, 0.14); border-radius: 0.7rem; display: inline-flex; flex: none; height: 2.6rem; justify-content: center; width: 2.6rem; }
    .wf-head h2 { font-size: 1.02rem; margin: 0; }
    .wf-head p { color: #c9d3ea; font-size: 0.8rem; margin: 0.25rem 0 0; }
    .wf-head > div { flex: 1; }
    .badge { border: 1px solid currentColor; border-radius: 999px; font-size: 0.68rem; font-weight: 750; letter-spacing: 0.06em; padding: 0.25rem 0.75rem; text-transform: uppercase; white-space: nowrap; }
    .wf-head .badge { color: #fff; }
    .badge-custom { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
    .badge-new { background: var(--warning-soft); border-color: var(--warning-line); color: var(--warning-text); }

    .preview { background: var(--surface-2); border-bottom: 1px solid var(--accent-line); padding: 0.9rem 1.4rem 1.1rem; }
    .preview-title { color: var(--text-3); font-size: 0.68rem; font-weight: 750; letter-spacing: 0.1em; margin: 0 0 0.7rem; text-transform: uppercase; }
    .flow { align-items: center; display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .node {
      align-items: center; border-radius: 0.6rem; color: #fff; display: inline-flex; flex-direction: column; font-size: 0.66rem;
      font-weight: 750; gap: 0.25rem; height: 4.1rem; justify-content: center; letter-spacing: 0.03em; text-align: center;
      text-transform: uppercase; width: 4.6rem;
    }
    .node-start { background: var(--surface); border: 1.5px dashed var(--line-strong); color: var(--text-3); }
    .node svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.1rem; }
    .node-start svg { stroke: var(--text-3); }
    .arrow { color: var(--text-4); display: inline-flex; }
    .arrow svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-width: 2; width: 1.6rem; }
    .empty-flow { color: var(--danger-text); font-size: 0.82rem; font-weight: 600; }

    .steps { display: grid; gap: 0.55rem; padding: 1rem 1.4rem; }
    .step { align-items: center; background: var(--surface); border: 1px solid var(--accent-line); border-radius: 0.75rem; display: flex; gap: 0.9rem; padding: 0.75rem 1rem; transition: background 0.15s, border-color 0.15s; }
    .step.is-on { background: var(--accent-soft); border-color: var(--accent-line); }
    .step-icon { align-items: center; border-radius: 0.55rem; display: inline-flex; flex: none; height: 2.1rem; justify-content: center; width: 2.1rem; }
    .step-icon svg { fill: none; height: 1.05rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.05rem; }
    .step-text { display: grid; flex: 1; gap: 0.1rem; }
    .step-text strong { color: var(--text); font-size: 0.88rem; }
    .step-text small { color: var(--text-3); font-size: 0.76rem; }
    .step-order { background: var(--accent); border-radius: 999px; color: #fff; font-size: 0.68rem; font-weight: 750; padding: 0.12rem 0.5rem; }

    .switch {
      background: var(--surface-4); border: 2px solid var(--line-strong); border-radius: 999px; cursor: pointer; flex: none; height: 1.9rem;
      padding: 0; position: relative; transition: background 0.15s, border-color 0.15s; width: 3.5rem;
    }
    .switch::after {
      align-items: center; background: var(--text-3); border-radius: 50%; color: #fff; content: '–'; display: flex; font-size: 0.85rem;
      font-weight: 800; height: 1.35rem; justify-content: center; left: 0.2rem; position: absolute; top: 50%;
      transform: translateY(-50%); transition: left 0.18s, background 0.15s; width: 1.35rem;
    }
    .switch[aria-checked='true'] { background: var(--accent); border-color: var(--accent); }
    .switch[aria-checked='true']::after { background: var(--surface); color: var(--accent-text); content: '✓'; left: calc(100% - 1.55rem); }
    .switch:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .wf-foot { align-items: center; background: var(--surface-2); border-top: 1px solid var(--accent-line); display: flex; gap: 0.6rem; padding: 0.85rem 1.4rem; }
    .wf-foot .label { color: var(--text-3); flex: 1; font-size: 0.8rem; }
    .wf-foot .warn { color: var(--danger-text); flex: 1; font-size: 0.8rem; font-weight: 600; }
    .button-danger-soft { background: var(--danger-soft); border: 1px solid var(--danger-line); color: var(--danger-text); }
    .button-danger-soft:hover { background: var(--danger-soft); }

    .overrides-head { align-items: center; border-bottom: 1px solid var(--accent-line); display: flex; gap: 0.8rem; padding: 0.9rem 1.2rem; }
    .overrides-head > div { flex: 1; }
    .overrides-head strong { color: var(--text); font-size: 0.9rem; }
    .overrides-head small { color: var(--text-3); display: block; font-size: 0.76rem; }
    .overrides-head em { color: var(--text-4); font-size: 0.74rem; }
    .head-icon { align-items: center; background: var(--accent-soft); border-radius: 0.55rem; color: var(--accent-text); display: inline-flex; height: 2.1rem; justify-content: center; width: 2.1rem; }
    .head-icon svg, .wf-head-icon svg, .acc-head svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.1rem; }
    .chips { border-bottom: 1px solid var(--accent-line); display: flex; flex-wrap: wrap; gap: 0.45rem; padding: 0.9rem 1.2rem; }
    .chip {
      align-items: center; background: var(--surface); border: 1px solid var(--line); border-radius: 0.5rem; color: var(--text-2); cursor: pointer;
      display: inline-flex; font: inherit; font-size: 0.78rem; font-weight: 600; gap: 0.35rem; padding: 0.32rem 0.65rem;
    }
    .chip:hover { border-color: var(--accent-line); }
    .chip.is-on { background: var(--accent-soft); border-color: var(--accent-line); color: var(--accent-text); }
    .chip .dot { border: 1.5px solid currentColor; border-radius: 50%; height: 0.75rem; width: 0.75rem; }
    .chip.is-on .dot { background: currentColor; }

    .accordion { display: grid; gap: 0.6rem; padding: 0.9rem 1.2rem 1.1rem; }
    .acc-item { border: 1px solid var(--accent-line); border-radius: 0.75rem; overflow: hidden; }
    .acc-head {
      align-items: center; background: var(--surface-2); border: 0; color: var(--text); cursor: pointer; display: flex; font: inherit;
      font-size: 0.88rem; font-weight: 700; gap: 0.6rem; padding: 0.75rem 1rem; text-align: left; width: 100%;
    }
    .acc-head span.name { flex: 1; }
    .acc-head .chevron { transition: transform 0.2s; }
    .acc-item.is-open .chevron { transform: rotate(180deg); }
    .acc-body .preview { border-top: 1px solid var(--accent-line); }
    .muted-box { color: var(--text-3); font-size: 0.82rem; padding: 0.4rem 1.2rem 1.1rem; }

    .rules { color: var(--text-2); font-size: 0.82rem; line-height: 1.55; margin: 0; padding-left: 1.1rem; }
    .rules-card { margin-top: 1.4rem; }
  `,
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Workflows de validation</h1>
        <p>Définissez les étapes par lesquelles passe une demande avant d’être approuvée.</p>
      </div>
    </section>

    @if (error()) { <p class="notice notice-error" role="alert">{{ error() }}</p> }
    @if (success()) { <p class="notice notice-success" role="status">{{ success() }}</p> }

    @if (loading()) {
      <div class="loading-card"><span class="loading-dot"></span> Chargement des workflows…</div>
    } @else {
      <nav class="wf-tabs" role="tablist" aria-label="Type de demande">
        @for (tab of tabs; track tab.type) {
          <button type="button" role="tab" [class.is-active]="activeTab() === tab.type" [attr.aria-selected]="activeTab() === tab.type" (click)="activeTab.set(tab.type)">
            {{ tab.label }}
          </button>
        }
      </nav>

      @if (activeGroup(); as group) {
        <div class="divider">Workflow global</div>

        <article class="wf-card">
          <header class="wf-head">
            <span class="wf-head-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M5 5h14v15H5zM8 3v4m8-4v4M9 13l2 2 4-4" /></svg>
            </span>
            <div>
              <h2>Workflow global — {{ activeMeta().title }}</h2>
              <p>{{ activeMeta().hasSubTypes ? 'Appliqué à tous les types sauf ceux qui ont un workflow spécifique' : 'Appliqué à toutes les demandes de ce type' }}</p>
            </div>
            <span class="badge">{{ group.global.isDefault ? 'Par défaut' : 'Personnalisé' }}</span>
          </header>
          <ng-container *ngTemplateOutlet="editor; context: { $implicit: group.global }" />
          <footer class="wf-foot">
            @if (draft(group.global).length === 0) {
              <span class="warn">Activez au moins une étape.</span>
            } @else {
              <span class="label">Workflow global — {{ activeMeta().title }}{{ isDirty(group.global) ? ' · modifications non enregistrées' : '' }}</span>
            }
            <button class="button button-secondary" type="button" [disabled]="saving() || group.global.isDefault" (click)="reset(group.global)">Rétablir défaut</button>
            <button class="button button-primary" type="button" [disabled]="saving() || !isDirty(group.global) || draft(group.global).length === 0" (click)="save(group.global)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6" /></svg>
              Enregistrer
            </button>
          </footer>
        </article>

        @if (activeMeta().hasSubTypes) {
          <div class="divider">Workflows spécifiques par type</div>

          <article class="wf-card">
            <header class="overrides-head">
              <span class="head-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg></span>
              <div>
                <strong>Surcharges par type</strong>
                <small>Remplace le workflow global pour un type précis</small>
              </div>
              <em>Cliquez un type pour l’activer</em>
            </header>

            <div class="chips">
              @for (type of subTypes(activeTab()); track type.code) {
                <button type="button" class="chip" [class.is-on]="hasOverride(type.code)" [attr.aria-pressed]="hasOverride(type.code)" (click)="activateOverride(type.code)">
                  <span class="dot" aria-hidden="true"></span>{{ type.name }}
                </button>
              } @empty {
                <span class="muted">Aucun type disponible.</span>
              }
            </div>

            @if (overrides().length === 0) {
              <p class="muted-box">Aucune surcharge : tous les types suivent le workflow global.</p>
            } @else {
              <div class="accordion">
                @for (chain of overrides(); track chain.subTypeCode) {
                  <section class="acc-item" [class.is-open]="expanded() === chain.subTypeCode">
                    <button type="button" class="acc-head" [attr.aria-expanded]="expanded() === chain.subTypeCode" (click)="toggleExpanded(chain.subTypeCode)">
                      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M4.9 19.1 7 17m10-10 2.1-2.1" /></svg>
                      <span class="name">{{ subTypeName(chain.subTypeCode) }}</span>
                      @if (isUnsaved(chain)) {
                        <span class="badge badge-new">Non enregistré</span>
                      } @else {
                        <span class="badge badge-custom">Personnalisé</span>
                      }
                      <svg class="chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                    </button>
                    @if (expanded() === chain.subTypeCode) {
                      <div class="acc-body">
                        <ng-container *ngTemplateOutlet="editor; context: { $implicit: chain }" />
                        <footer class="wf-foot">
                          @if (draft(chain).length === 0) {
                            <span class="warn">Activez au moins une étape.</span>
                          } @else {
                            <span class="label">{{ subTypeName(chain.subTypeCode) }}</span>
                          }
                          <button class="button button-danger-soft" type="button" [disabled]="saving()" (click)="removeOverride(chain)">Supprimer</button>
                          <button class="button button-primary" type="button" [disabled]="saving() || draft(chain).length === 0 || (!isDirty(chain) && !isUnsaved(chain))" (click)="save(chain)">Enregistrer</button>
                        </footer>
                      </div>
                    }
                  </section>
                }
              </div>
            }
          </article>
        }

        <article class="content-card rules-card">
          <div class="panel-heading"><div><h2>Règles appliquées</h2></div></div>
          <ul class="rules">
            <li>Les étapes se suivent dans l’ordre : Chef d’équipe → Manager → RH → Admin.</li>
            <li>Le chef d’équipe et le manager se choisissent dans Organisation (modifier une équipe ou un département).</li>
            <li>Une étape est sautée si personne n’occupe ce rôle pour le demandeur, ou si c’est le demandeur lui-même ; s’il ne reste aucune étape, la demande passe aux RH.</li>
            <li>Un refus à n’importe quelle étape refuse la demande.</li>
            <li>Un changement de workflow s’applique aux nouvelles demandes ; les demandes en cours gardent le leur.</li>
          </ul>
        </article>
      }
    }

    <!-- Aperçu du flux + interrupteurs des étapes, commun au workflow global et aux surcharges -->
    <ng-template #editor let-chain>
      <div class="preview">
        <p class="preview-title">Aperçu du flux</p>
        <div class="flow">
          <span class="node node-start">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>
            Initiateur
          </span>
          @for (role of draft(chain); track role) {
            <span class="arrow" aria-hidden="true"><svg viewBox="0 0 32 24"><path d="M2 12h26m-5-5 5 5-5 5" /></svg></span>
            <span class="node" [style.background]="meta(role).color">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="meta(role).icon" /></svg>
              {{ meta(role).short }}
            </span>
          }
          @if (draft(chain).length === 0) {
            <span class="empty-flow">Aucune étape : le workflow ne peut pas être enregistré.</span>
          }
        </div>
      </div>
      <div class="steps">
        @for (role of roles; track role) {
          <div class="step" [class.is-on]="draft(chain).includes(role)">
            <span class="step-icon" [style.background]="meta(role).color + '1a'" [style.color]="meta(role).color" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path [attr.d]="meta(role).icon" /></svg>
            </span>
            <span class="step-text">
              <strong>{{ meta(role).title }}</strong>
              <small>{{ meta(role).description }}</small>
            </span>
            @if (draft(chain).includes(role)) {
              <span class="step-order">Étape {{ draft(chain).indexOf(role) + 1 }}</span>
            }
            <button type="button" class="switch" role="switch" [attr.aria-checked]="draft(chain).includes(role)" [attr.aria-label]="meta(role).title" (click)="toggleRole(chain, role)"></button>
          </div>
        }
      </div>
    </ng-template>
  `,
})
export class WorkflowsComponent implements OnInit {
  private readonly api = inject(ConfigurationApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly leavesApi = inject(LeavesApiService);
  private readonly certificatesApi = inject(CertificatesApiService);

  readonly tabs = TABS;
  readonly roles = ORDER;
  readonly groups = signal<WorkflowGroup[]>([]);
  readonly leaveTypes = signal<SubType[]>([]);
  readonly certificateTypes = signal<SubType[]>([]);
  readonly activeTab = signal<WorkflowRequestType>('LEAVE');
  readonly expanded = signal<string | null>(null);
  /** Étapes modifiées non encore enregistrées, par circuit (« type|sous-type »). */
  readonly drafts = signal<Record<string, WorkflowStepRole[]>>({});
  /** Surcharges ajoutées depuis une pastille, pas encore enregistrées. */
  readonly unsaved = signal<Record<string, WorkflowChain>>({});
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly activeMeta = computed(() => TABS.find((tab) => tab.type === this.activeTab()) ?? TABS[0]);
  readonly activeGroup = computed(() => this.groups().find((group) => group.requestType === this.activeTab()) ?? null);

  /** Surcharges enregistrées + nouvelles, dans l'ordre des types. */
  readonly overrides = computed(() => {
    const type = this.activeTab();
    const saved = this.activeGroup()?.specific ?? [];
    const fresh = Object.values(this.unsaved()).filter(
      (chain) => chain.requestType === type && !saved.some((item) => item.subTypeCode === chain.subTypeCode),
    );
    const names = this.subTypes(type).map((item) => item.code);
    return [...saved, ...fresh].sort(
      (a, b) => names.indexOf(a.subTypeCode ?? '') - names.indexOf(b.subTypeCode ?? ''),
    );
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    forkJoin({
      groups: this.api.listWorkflows(),
      types: this.leavesApi.listTypes(),
      certificateTypes: this.certificatesApi.requestTypes(),
    }).subscribe({
      next: ({ groups, types, certificateTypes }) => {
        this.groups.set(groups);
        this.leaveTypes.set(types.filter((type) => type.isActive));
        this.certificateTypes.set(certificateTypes);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'Impossible de charger les workflows.'));
        this.loading.set(false);
      },
    });
  }

  // ── Affichage ──

  meta(role: WorkflowStepRole) {
    return STEP_META[role];
  }

  subTypes(requestType: WorkflowRequestType): SubType[] {
    if (requestType === 'LEAVE') return this.leaveTypes();
    if (requestType === 'CERTIFICATE') return this.certificateTypes();
    return [];
  }

  subTypeName(code: string | null): string {
    return this.subTypes(this.activeTab()).find((type) => type.code === code)?.name ?? code ?? '';
  }

  hasOverride(code: string): boolean {
    return this.overrides().some((chain) => chain.subTypeCode === code);
  }

  isUnsaved(chain: WorkflowChain): boolean {
    return Boolean(this.unsaved()[this.key(chain)]) && !this.activeGroup()?.specific.some((item) => item.subTypeCode === chain.subTypeCode);
  }

  // ── Brouillons ──

  draft(chain: WorkflowChain): WorkflowStepRole[] {
    return this.drafts()[this.key(chain)] ?? chain.roles;
  }

  isDirty(chain: WorkflowChain): boolean {
    const draft = this.drafts()[this.key(chain)];
    return Boolean(draft) && draft.join() !== chain.roles.join();
  }

  toggleRole(chain: WorkflowChain, role: WorkflowStepRole): void {
    const current = this.draft(chain);
    const next = current.includes(role) ? current.filter((item) => item !== role) : [...current, role];
    next.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
    this.drafts.update((drafts) => ({ ...drafts, [this.key(chain)]: next }));
  }

  toggleExpanded(code: string | null): void {
    this.expanded.update((current) => (current === code ? null : code));
  }

  /** Pastille : ouvre la surcharge existante, ou en prépare une (copie du workflow global). */
  activateOverride(code: string): void {
    const group = this.activeGroup();
    if (!group) return;
    if (!this.hasOverride(code)) {
      const chain: WorkflowChain = {
        requestType: group.requestType,
        subTypeCode: code,
        roles: [...this.draft(group.global)],
        isDefault: false,
      };
      this.unsaved.update((items) => ({ ...items, [this.key(chain)]: chain }));
    }
    this.expanded.set(code);
  }

  // ── Enregistrement ──

  save(chain: WorkflowChain): void {
    const roles = this.draft(chain);
    if (roles.length === 0) return;
    this.saving.set(true);
    this.api
      .saveWorkflow({ requestType: chain.requestType, subTypeCode: chain.subTypeCode ?? undefined, roles })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.forget(chain);
          this.flash(chain.subTypeCode ? `Workflow « ${this.subTypeName(chain.subTypeCode)} » enregistré.` : 'Workflow global enregistré.');
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error, 'Enregistrement impossible.'));
        },
      });
  }

  async reset(chain: WorkflowChain): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Rétablir le workflow par défaut ?',
      message: 'Les demandes seront validées par les RH uniquement.',
      confirmLabel: 'Rétablir',
      tone: 'warning',
    });
    if (!confirmed) return;
    this.callReset(chain, 'Workflow global rétabli par défaut.');
  }

  async removeOverride(chain: WorkflowChain): Promise<void> {
    const name = this.subTypeName(chain.subTypeCode);
    if (this.isUnsaved(chain)) {
      this.forget(chain);
      this.expanded.set(null);
      return;
    }
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer ce workflow ?',
      message: 'Ce type suivra de nouveau le workflow global.',
      details: [{ label: 'Type', value: name }],
    });
    if (!confirmed) return;
    this.callReset(chain, `Workflow « ${name} » supprimé.`);
  }

  private callReset(chain: WorkflowChain, message: string): void {
    this.saving.set(true);
    this.api.resetWorkflow({ requestType: chain.requestType, subTypeCode: chain.subTypeCode }).subscribe({
      next: () => {
        this.saving.set(false);
        this.forget(chain);
        if (chain.subTypeCode) this.expanded.set(null);
        this.flash(message);
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'Opération impossible.'));
      },
    });
  }

  private forget(chain: WorkflowChain): void {
    const key = this.key(chain);
    this.drafts.update(({ [key]: _removed, ...rest }) => rest);
    this.unsaved.update(({ [key]: _removed, ...rest }) => rest);
  }

  private key(chain: Pick<WorkflowChain, 'requestType' | 'subTypeCode'>): string {
    return `${chain.requestType}|${chain.subTypeCode ?? ''}`;
  }

  private flash(message: string): void {
    this.error.set('');
    this.success.set(message);
    setTimeout(() => this.success.set(''), 3000);
  }
}
