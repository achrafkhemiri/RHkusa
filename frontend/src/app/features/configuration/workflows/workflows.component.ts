import { NgTemplateOutlet } from '@angular/common';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { forkJoin } from 'rxjs';
import { CertificatesApiService } from '../../../core/certificates/certificates-api.service';
import {
  ConfigurationApiService,
  WorkflowChain,
  WorkflowChainStep,
  WorkflowGroup,
  WorkflowRequestType,
  WorkflowStepKind,
  AvailableWorkflowStep,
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
  { type: 'ABSENCE', label: 'Absences', title: 'Absences de quelques heures', hasSubTypes: false },
  { type: 'RESIGNATION', label: 'Démissions', title: 'Démissions déposées par les employés', hasSubTypes: false },
];

/** Présentation d'une étape selon sa nature : couleur, icône et explication. */
const KIND_META: Record<WorkflowStepKind, { color: string; icon: string; description: string; group: string }> = {
  LEADER: {
    color: '#0f766e',
    icon: 'M12 3l2.6 5.6 6.1.6-4.6 4.1 1.3 6-5.4-3.1-5.4 3.1 1.3-6L3.3 9.2l6.1-.6z',
    description: 'Le responsable du demandeur dans Organisation valide',
    group: 'Responsables (organigramme du demandeur)',
  },
  ROLE: {
    color: '#4f46e5',
    icon: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20v-1a5 5 0 0 1 10 0v1M17 11a2.5 2.5 0 1 0 0-5M21 20v-1a4 4 0 0 0-3-3.9',
    description: 'Tout compte actif ayant ce rôle peut valider',
    group: 'Vos rôles',
  },
  ADMIN: {
    color: '#475569',
    icon: 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z',
    description: 'Les comptes administrateur valident',
    group: 'Administration',
  },
  HR: {
    color: '#16a34a',
    icon: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16',
    description: 'Ancienne étape : comptes qui gèrent ce type de demande',
    group: 'Ancienne étape',
  },
};

const KIND_ORDER: WorkflowStepKind[] = ['LEADER', 'ROLE', 'ADMIN'];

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
      font-weight: 750; gap: 0.25rem; height: 4.4rem; justify-content: center; letter-spacing: 0.03em; padding: 0 0.35rem; text-align: center;
      text-transform: uppercase; width: 6.2rem;
    }
    .node-name { -webkit-box-orient: vertical; -webkit-line-clamp: 2; display: -webkit-box; line-height: 1.2; overflow: hidden; overflow-wrap: anywhere; }
    .node-start { background: var(--surface); border: 1.5px dashed var(--line-strong); color: var(--text-3); }
    .node svg { fill: none; height: 1.1rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.1rem; }
    .node-start svg { stroke: var(--text-3); }
    .arrow { color: var(--text-4); display: inline-flex; }
    .arrow svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-width: 2; width: 1.6rem; }
    .empty-flow { color: var(--danger-text); font-size: 0.82rem; font-weight: 600; }

    .steps { display: grid; gap: 0.5rem; list-style: none; margin: 0; padding: 1rem 1.4rem 0.6rem; }
    .step {
      align-items: center; background: var(--surface); border: 1px solid var(--accent-line); border-radius: 0.75rem; cursor: grab;
      display: flex; gap: 0.75rem; padding: 0.65rem 0.8rem; transition: background 0.15s, border-color 0.15s, box-shadow 0.15s, opacity 0.15s;
    }
    .step:active { cursor: grabbing; }
    .step.is-dragging { opacity: 0.45; }
    .step.is-drop-target { border-color: var(--accent); box-shadow: 0 -3px 0 var(--accent) inset, 0 0 0 1px var(--accent); }
    .step-handle { color: var(--text-4); display: inline-flex; flex: none; }
    .step-handle svg { fill: currentColor; height: 1.1rem; width: 1.1rem; }
    .step-order { align-items: center; background: var(--accent); border-radius: 999px; color: #fff; display: inline-flex; flex: none; font-size: 0.72rem; font-weight: 750; height: 1.5rem; justify-content: center; width: 1.5rem; }
    .step-icon { align-items: center; border-radius: 0.55rem; display: inline-flex; flex: none; height: 2.1rem; justify-content: center; width: 2.1rem; }
    .step-icon svg { fill: none; height: 1.05rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.05rem; }
    .step-text { display: grid; flex: 1; gap: 0.1rem; min-width: 0; }
    .step-text strong { color: var(--text); font-size: 0.88rem; overflow-wrap: anywhere; }
    .step-text small { color: var(--text-3); font-size: 0.76rem; }
    .step-actions { display: flex; flex: none; gap: 0.3rem; }
    .empty-steps { color: var(--text-3); font-size: 0.82rem; margin: 0; padding: 0.2rem 0; }

    .add-step { align-items: center; display: flex; flex-wrap: wrap; gap: 0.6rem; padding: 0.4rem 1.4rem 1.1rem; }
    .add-step label { color: var(--text-2); font-size: 0.8rem; font-weight: 650; }
    .add-step select {
      background: var(--surface); border: 1px dashed var(--accent-line); border-radius: 0.6rem; color: var(--text); flex: 1 1 16rem;
      font: inherit; font-size: 0.85rem; max-width: 28rem; min-height: 2.4rem; padding: 0.4rem 0.6rem;
    }
    .add-step small { color: var(--text-4); flex-basis: 100%; font-size: 0.74rem; }
    .add-step .role-hint { align-items: center; color: var(--text-3); display: flex; gap: 0.35rem; }
    .add-step .role-hint svg { fill: none; flex: none; height: 0.9rem; stroke: currentColor; stroke-width: 2; width: 0.9rem; }
    .step-warning { background: #fef3c7; border-radius: 999px; color: #92400e; font-size: 0.7rem; font-weight: 650; margin-left: 0.4rem; padding: 0.1rem 0.5rem; white-space: nowrap; }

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

    @if (companies().length > 0) {
      <div class="scope-bar" role="tablist" aria-label="Entreprise">
        <button type="button" role="tab" [class.is-active]="scope() === ''" [attr.aria-selected]="scope() === ''" (click)="setScope('')">Général (toutes les entreprises)</button>
        @for (company of companies(); track company.id) {
          <button type="button" role="tab" [class.is-active]="scope() === company.id" [attr.aria-selected]="scope() === company.id" (click)="setScope(company.id)">{{ company.name }}</button>
        }
      </div>
      <p class="scope-hint">
        @if (scope() === '') {
          Circuits appliqués aux entreprises qui n’ont pas leur propre circuit.
        } @else {
          {{ companyName(scope()) }} : ses circuits propres s’appliquent à ses employés ; sinon, elle suit les circuits généraux (marqués « Hérité du général »). Enregistrer un circuit hérité crée un circuit propre à {{ companyName(scope()) }}.
        }
      </p>
    }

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
              <h2>Workflow global — {{ activeMeta().title }}@if (scope()) { · {{ companyName(scope()) }} }</h2>
              <p>{{ activeMeta().hasSubTypes ? 'Appliqué à tous les types sauf ceux qui ont un workflow spécifique' : 'Appliqué à toutes les demandes de ce type' }}</p>
            </div>
            <span class="badge">{{ group.global.inherited ? 'Hérité du général' : group.global.isDefault ? 'Par défaut' : 'Personnalisé' }}</span>
          </header>
          <ng-container *ngTemplateOutlet="editor; context: { $implicit: group.global }" />
          <footer class="wf-foot">
            @if (draft(group.global).length === 0) {
              <span class="warn">Ajoutez au moins une étape.</span>
            } @else {
              <span class="label">Workflow global — {{ activeMeta().title }}{{ isDirty(group.global) ? ' · modifications non enregistrées' : '' }}</span>
            }
            <button class="button button-secondary" type="button" [disabled]="saving() || group.global.isDefault || group.global.inherited" (click)="reset(group.global)">{{ scope() ? 'Revenir au général' : 'Rétablir défaut' }}</button>
            <button class="button button-primary" type="button" [disabled]="saving() || !canSave(group.global)" (click)="save(group.global)">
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
                      } @else if (chain.inherited) {
                        <span class="badge badge-custom">Hérité du général</span>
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
                            <span class="warn">Ajoutez au moins une étape.</span>
                          } @else {
                            <span class="label">{{ subTypeName(chain.subTypeCode) }}</span>
                          }
                          @if (!chain.inherited) {
                            <button class="button button-danger-soft" type="button" [disabled]="saving()" (click)="removeOverride(chain)">Supprimer</button>
                          }
                          <button class="button button-primary" type="button" [disabled]="saving() || !canSave(chain)" (click)="save(chain)">Enregistrer</button>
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
            <li>Les étapes se suivent dans l’ordre affiché : glissez-déposez une étape (ou utilisez les flèches) pour changer l’ordre.</li>
            <li>Les étapes sont vos rôles de « Rôles et permissions » (renommer un rôle renomme l’étape).</li>
            <li>Chef d’équipe, chef de département, directeur de branche : c’est le responsable du demandeur dans Organisation qui valide.</li>
            <li>Autre rôle (ex. Manager) : tout compte actif ayant ce rôle peut valider, et tous sont notifiés.</li>
            <li>Une étape est sautée si personne ne peut la valider (ou seulement le demandeur lui-même) ; s’il ne reste aucune étape, la demande passe aux RH.</li>
            <li>Un refus à n’importe quelle étape refuse la demande.</li>
            <li>Un changement de workflow s’applique aux nouvelles demandes ; les demandes en cours gardent le leur.</li>
            <li>Chaque entreprise peut avoir ses propres circuits : ceux de l’entreprise du demandeur s’appliquent, sinon les circuits généraux. Dès qu’une entreprise a son propre workflow global pour un type de demande, les workflows spécifiques généraux de ce type ne s’appliquent plus à elle.</li>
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
          @for (code of draft(chain); track code) {
            <span class="arrow" aria-hidden="true"><svg viewBox="0 0 32 24"><path d="M2 12h26m-5-5 5 5-5 5" /></svg></span>
            <span class="node" [style.background]="meta(code, chain).color" [title]="stepName(code, chain)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="meta(code, chain).icon" /></svg>
              <span class="node-name">{{ stepName(code, chain) }}</span>
            </span>
          }
          @if (draft(chain).length === 0) {
            <span class="empty-flow">Aucune étape : le workflow ne peut pas être enregistré.</span>
          }
        </div>
      </div>
      <ol class="steps" [attr.aria-label]="'Étapes, dans l’ordre de validation'">
        @for (code of draft(chain); track code; let index = $index; let first = $first; let last = $last) {
          <li class="step" draggable="true"
              [class.is-dragging]="isDragging(chain, index)" [class.is-drop-target]="isDropTarget(chain, index)"
              (dragstart)="onDragStart(chain, index, $event)" (dragover)="onDragOver(chain, index, $event)"
              (drop)="onDrop(chain, index, $event)" (dragend)="onDragEnd()">
            <span class="step-handle" aria-hidden="true" title="Glisser pour déplacer">
              <svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.6" /><circle cx="15" cy="6" r="1.6" /><circle cx="9" cy="12" r="1.6" /><circle cx="15" cy="12" r="1.6" /><circle cx="9" cy="18" r="1.6" /><circle cx="15" cy="18" r="1.6" /></svg>
            </span>
            <span class="step-order">{{ index + 1 }}</span>
            <span class="step-icon" [style.background]="meta(code, chain).color + '1a'" [style.color]="meta(code, chain).color" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path [attr.d]="meta(code, chain).icon" /></svg>
            </span>
            <span class="step-text">
              <strong>{{ stepName(code, chain) }}@if (stepProblem(code, chain); as problem) { <span class="step-warning" [title]="problem">⚠ {{ problem }}</span> }</strong>
              <small>{{ meta(code, chain).description }}</small>
            </span>
            <span class="step-actions">
              <button class="action-icon" type="button" [disabled]="first" (click)="move(chain, index, index - 1)" [attr.aria-label]="'Monter ' + stepName(code, chain)" title="Monter">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
              </button>
              <button class="action-icon" type="button" [disabled]="last" (click)="move(chain, index, index + 1)" [attr.aria-label]="'Descendre ' + stepName(code, chain)" title="Descendre">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              <button class="action-icon is-danger" type="button" (click)="removeStep(chain, code)" [attr.aria-label]="'Retirer l’étape ' + stepName(code, chain)" title="Retirer l’étape">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
              </button>
            </span>
          </li>
        } @empty {
          <li class="empty-steps">Aucune étape : ajoutez-en au moins une ci-dessous.</li>
        }
      </ol>
      <div class="add-step">
        <label [attr.for]="'add-step-' + key(chain)">Ajouter une étape</label>
        <select [id]="'add-step-' + key(chain)" (change)="addStep(chain, $any($event.target))" [disabled]="addableGroups(chain).length === 0">
          <option value="">{{ addableGroups(chain).length ? 'Choisir un rôle…' : 'Aucun autre rôle disponible' }}</option>
          @for (group of addableGroups(chain); track group.kind) {
            <optgroup [label]="group.label">
              @for (role of group.roles; track role.code) {
                <option [value]="role.code">{{ role.name }}</option>
              }
            </optgroup>
          }
        </select>
        <small class="role-hint"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>Si vous ne trouvez pas un rôle, cela signifie qu’il ne dispose pas des permissions nécessaires pour gérer cette étape.</small>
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
  readonly groups = signal<WorkflowGroup[]>([]);
  /** Rôles proposés comme étapes (Rôles et permissions). */
  readonly roleOptions = signal<AvailableWorkflowStep[]>([]);
  /** Étape en cours de glissement, et place visée. */
  readonly dragging = signal<{ key: string; index: number } | null>(null);
  readonly dropIndex = signal<number | null>(null);
  readonly leaveTypes = signal<SubType[]>([]);
  readonly certificateTypes = signal<SubType[]>([]);
  readonly activeTab = signal<WorkflowRequestType>('LEAVE');
  readonly companies = signal<{ id: string; name: string }[]>([]);
  /** Entreprise affichée ('' = circuits généraux). */
  readonly scope = signal('');
  readonly expanded = signal<string | null>(null);
  /** Étapes modifiées non encore enregistrées, par circuit (« type|sous-type »). */
  readonly drafts = signal<Record<string, string[]>>({});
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
      groups: this.api.listWorkflows(this.scope() || null),
      roles: this.api.listWorkflowRoles(this.scope() || null),
      types: this.leavesApi.listTypes(),
      certificateTypes: this.certificatesApi.requestTypes(),
      companies: this.api.listCompanies(),
    }).subscribe({
      next: ({ groups, roles, types, certificateTypes, companies }) => {
        this.groups.set(groups);
        this.companies.set(companies);
        this.roleOptions.set(roles);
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

  /** Changer d'entreprise abandonne les modifications non enregistrées. */
  setScope(companyId: string): void {
    if (companyId === this.scope()) return;
    this.scope.set(companyId);
    this.drafts.set({});
    this.unsaved.set({});
    this.expanded.set(null);
    this.success.set('');
    this.load();
  }

  companyName(id: string): string {
    return this.companies().find((company) => company.id === id)?.name ?? '';
  }

  /** Enregistrable : au moins une étape, et une modification — ou un circuit hérité / nouveau à créer. */
  canSave(chain: WorkflowChain): boolean {
    if (this.draft(chain).length === 0) return false;
    return this.isDirty(chain) || this.isUnsaved(chain) || Boolean(chain.inherited);
  }

  // ── Affichage ──

  /** Étape connue : d'abord la liste des rôles, sinon le circuit enregistré (ex. ancienne étape RH). */
  private stepInfo(code: string, chain: WorkflowChain): WorkflowChainStep {
    return (
      this.roleOptions().find((role) => role.code === code) ??
      chain.steps.find((step) => step.code === code) ?? { code, name: code, kind: 'ROLE' }
    );
  }

  /** Étape déjà dans le circuit mais qui ne peut plus être traitée (permission retirée, rôle absent). */
  stepProblem(code: string, chain: WorkflowChain): string {
    const role = this.roleOptions().find((item) => item.code === code);
    if (!role) return '';
    if (!role.present) return this.scope() ? 'Absent de l’entreprise' : 'Aucun titulaire';
    if (!role.eligibleFor.includes(chain.requestType)) return 'Sans permission de traitement';
    return '';
  }

  stepName(code: string, chain: WorkflowChain): string {
    return this.stepInfo(code, chain).name;
  }

  meta(code: string, chain: WorkflowChain) {
    return KIND_META[this.stepInfo(code, chain).kind];
  }

  /** Rôles pas encore dans le circuit, regroupés par nature. */
  addableGroups(chain: WorkflowChain): { kind: WorkflowStepKind; label: string; roles: WorkflowChainStep[] }[] {
    const used = new Set(this.draft(chain));
    return KIND_ORDER.map((kind) => ({
      kind,
      label: KIND_META[kind].group,
      // Seuls les rôles qui peuvent traiter ce type de demande et existent dans l'entreprise.
      roles: this.roleOptions().filter(
        (role) => role.kind === kind && !used.has(role.code) && role.eligibleFor.includes(chain.requestType),
      ),
    })).filter((group) => group.roles.length > 0);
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

  draft(chain: WorkflowChain): string[] {
    return this.drafts()[this.key(chain)] ?? chain.steps.map((step) => step.code);
  }

  isDirty(chain: WorkflowChain): boolean {
    const draft = this.drafts()[this.key(chain)];
    return Boolean(draft) && draft.join() !== chain.steps.map((step) => step.code).join();
  }

  addStep(chain: WorkflowChain, select: HTMLSelectElement): void {
    const code = select.value;
    select.value = '';
    if (!code || this.draft(chain).includes(code)) return;
    this.setDraft(chain, [...this.draft(chain), code]);
  }

  removeStep(chain: WorkflowChain, code: string): void {
    this.setDraft(chain, this.draft(chain).filter((item) => item !== code));
  }

  /** Déplace une étape (flèches ou glisser-déposer). */
  move(chain: WorkflowChain, from: number, to: number): void {
    const steps = [...this.draft(chain)];
    if (from === to || to < 0 || to >= steps.length) return;
    const [moved] = steps.splice(from, 1);
    steps.splice(to, 0, moved);
    this.setDraft(chain, steps);
  }

  // ── Glisser-déposer ──

  onDragStart(chain: WorkflowChain, index: number, event: DragEvent): void {
    this.dragging.set({ key: this.key(chain), index });
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      // Firefox ne démarre le glissement qu'avec une donnée.
      event.dataTransfer.setData('text/plain', String(index));
    }
  }

  onDragOver(chain: WorkflowChain, index: number, event: DragEvent): void {
    const dragging = this.dragging();
    if (!dragging || dragging.key !== this.key(chain)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.dropIndex.set(index);
  }

  onDrop(chain: WorkflowChain, index: number, event: DragEvent): void {
    const dragging = this.dragging();
    if (!dragging || dragging.key !== this.key(chain)) return;
    event.preventDefault();
    this.move(chain, dragging.index, index);
    this.onDragEnd();
  }

  onDragEnd(): void {
    this.dragging.set(null);
    this.dropIndex.set(null);
  }

  isDragging(chain: WorkflowChain, index: number): boolean {
    const dragging = this.dragging();
    return dragging?.key === this.key(chain) && dragging.index === index;
  }

  isDropTarget(chain: WorkflowChain, index: number): boolean {
    const dragging = this.dragging();
    return dragging?.key === this.key(chain) && dragging.index !== index && this.dropIndex() === index;
  }

  private setDraft(chain: WorkflowChain, steps: string[]): void {
    this.drafts.update((drafts) => ({ ...drafts, [this.key(chain)]: steps }));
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
        steps: this.draft(group.global).map((item) => this.stepInfo(item, group.global)),
        isDefault: false,
        companyId: this.scope() || null,
        inherited: false,
      };
      this.unsaved.update((items) => ({ ...items, [this.key(chain)]: chain }));
    }
    this.expanded.set(code);
  }

  // ── Enregistrement ──

  save(chain: WorkflowChain): void {
    const steps = this.draft(chain);
    if (steps.length === 0) return;
    this.saving.set(true);
    this.api
      .saveWorkflow({
        requestType: chain.requestType,
        subTypeCode: chain.subTypeCode ?? undefined,
        steps,
        companyId: this.scope() || null,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.forget(chain);
          const where = this.scope() ? ` pour ${this.companyName(this.scope())}` : '';
          this.flash(chain.subTypeCode ? `Workflow « ${this.subTypeName(chain.subTypeCode)} » enregistré${where}.` : `Workflow global enregistré${where}.`);
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error, 'Enregistrement impossible.'));
        },
      });
  }

  async reset(chain: WorkflowChain): Promise<void> {
    const company = this.companyName(this.scope());
    const confirmed = await this.confirmDialog.confirm(
      company
        ? {
            title: 'Revenir au workflow général ?',
            message: `${company} suivra de nouveau les workflows généraux pour ce type de demande.`,
            confirmLabel: 'Revenir au général',
            tone: 'warning',
          }
        : {
            title: 'Rétablir le workflow par défaut ?',
            message: 'Les demandes seront validées par les RH uniquement.',
            confirmLabel: 'Rétablir',
            tone: 'warning',
          },
    );
    if (!confirmed) return;
    this.callReset(chain, company ? `${company} suit de nouveau le workflow général.` : 'Workflow global rétabli par défaut.');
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
      message: this.scope()
        ? `Pour ${this.companyName(this.scope())}, ce type suivra de nouveau le workflow global.`
        : 'Ce type suivra de nouveau le workflow global.',
      details: [{ label: 'Type', value: name }],
    });
    if (!confirmed) return;
    this.callReset(chain, `Workflow « ${name} » supprimé.`);
  }

  private callReset(chain: WorkflowChain, message: string): void {
    this.saving.set(true);
    this.api.resetWorkflow({ requestType: chain.requestType, subTypeCode: chain.subTypeCode, companyId: this.scope() || null }).subscribe({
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

  key(chain: Pick<WorkflowChain, 'requestType' | 'subTypeCode'>): string {
    return `${this.scope()}|${chain.requestType}|${chain.subTypeCode ?? ''}`;
  }

  private flash(message: string): void {
    this.error.set('');
    this.success.set(message);
    setTimeout(() => this.success.set(''), 3000);
  }
}
