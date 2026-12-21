import { Component, ElementRef, OnInit, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';
import { apiErrorMessage } from '../../../core/http-error';
import {
  ConfigurationApiService,
  WORKFLOW_ROLES,
  WorkflowChain,
  WorkflowGroup,
  WorkflowRequestType,
  WorkflowStepRole,
} from '../../../core/configuration/configuration-api.service';
import { LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { CertificatesApiService } from '../../../core/certificates/certificates-api.service';

/** Sous-type d'une demande : type de congé ou type d'attestation. */
interface SubType {
  code: string;
  name: string;
}

const REQUEST_TYPES: { type: WorkflowRequestType; label: string; description: string }[] = [
  {
    type: 'LEAVE',
    label: 'Demandes de congé',
    description: 'Circuit appliqué à toutes les demandes de congé, sauf si un type de congé a son propre circuit.',
  },
  {
    type: 'TRAINING',
    label: 'Demandes de formation',
    description: 'Circuit appliqué aux demandes d’inscription et aux formations hors catalogue.',
  },
  {
    type: 'CERTIFICATE',
    label: 'Demandes d’attestation',
    description: 'Circuit appliqué à toutes les demandes d’attestation, sauf si un type (travail, stage…) a son propre circuit.',
  },
];

interface EditorState {
  requestType: WorkflowRequestType;
  subTypeCode: string | null;
  /** Vrai pour « Ajouter un circuit pour un type » : le type est à choisir. */
  pickSubType: boolean;
  roles: WorkflowStepRole[];
}

/** « Workflows de validation » : qui valide les demandes, et dans quel ordre. */
@Component({
  selector: 'app-workflows',
  imports: [FormsModule],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss'],
  styles: `
    .workflow-grid { display: grid; gap: 1.1rem; }
    .chain { align-items: center; display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0.6rem 0; }
    .chip {
      background: #edf2ff; border: 1px solid #d6e0fb; border-radius: 999px; color: #2d4bb3;
      font-size: 0.8rem; font-weight: 650; padding: 0.28rem 0.7rem;
    }
    .arrow { color: #9aa5bb; font-size: 0.9rem; }
    .default-tag {
      background: #f3f4f7; border-radius: 999px; color: #738098; font-size: 0.72rem;
      font-weight: 650; margin-left: 0.4rem; padding: 0.15rem 0.5rem;
    }
    .specific-list { border-top: 1px solid #edf0f6; display: grid; gap: 0.2rem; margin-top: 1rem; padding-top: 0.8rem; }
    .specific-list h3 { color: #1d2b49; font-size: 0.9rem; margin: 0 0 0.3rem; }
    .specific-row { align-items: center; display: flex; flex-wrap: wrap; gap: 0.8rem; justify-content: space-between; }
    .specific-row strong { color: #1d2b49; font-size: 0.86rem; min-width: 10rem; }
    .role-options { display: grid; gap: 0.5rem; }
    .role-option {
      align-items: flex-start; border: 1px solid #e3e8f2; border-radius: 0.7rem; cursor: pointer;
      display: flex; gap: 0.7rem; padding: 0.65rem 0.8rem;
    }
    .role-option.is-checked { background: #f5f8ff; border-color: #c9d6fa; }
    .role-option span { display: grid; gap: 0.1rem; }
    .role-option small { color: #738098; font-size: 0.76rem; }
    .step-no {
      background: #2d4bb3; border-radius: 999px; color: #fff; font-size: 0.72rem; font-weight: 700;
      margin-left: auto; padding: 0.1rem 0.5rem;
    }
    .rules { color: #4d5b75; font-size: 0.82rem; line-height: 1.5; margin: 0; padding-left: 1.1rem; }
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
      <div class="loading-card"><span class="loading-dot"></span> Chargement des circuits…</div>
    } @else {
      <div class="workflow-grid">
        @for (group of groups(); track group.requestType) {
          <article class="content-card">
            <div class="panel-heading">
              <div>
                <h2>{{ typeLabel(group.requestType) }}</h2>
                <p>{{ typeDescription(group.requestType) }}</p>
              </div>
              <div class="row-actions">
                <button class="button button-secondary" type="button" (click)="openEditor(group.global)">Modifier</button>
                @if (!group.global.isDefault) {
                  <button class="button button-secondary" type="button" [disabled]="saving()" (click)="reset(group.global)">Réinitialiser</button>
                }
              </div>
            </div>
            <div class="chain">
              @for (role of group.global.roles; track role; let last = $last) {
                <span class="chip">{{ roleLabel(role) }}</span>
                @if (!last) { <span class="arrow">→</span> }
              }
              @if (group.global.isDefault) { <span class="default-tag">par défaut</span> }
            </div>

            @if (group.requestType !== 'TRAINING') {
              <div class="specific-list">
                <div class="specific-row">
                  <h3>Circuits propres à un type {{ group.requestType === 'LEAVE' ? 'de congé' : 'd’attestation' }}</h3>
                  <button class="button button-secondary" type="button" [disabled]="freeSubTypes(group.requestType).length === 0" (click)="openNewSpecific(group.requestType)">
                    Ajouter un circuit pour un type
                  </button>
                </div>
                @for (chain of group.specific; track chain.subTypeCode) {
                  <div class="specific-row">
                    <strong>{{ subTypeName(chain.requestType, chain.subTypeCode) }}</strong>
                    <div class="chain">
                      @for (role of chain.roles; track role; let last = $last) {
                        <span class="chip">{{ roleLabel(role) }}</span>
                        @if (!last) { <span class="arrow">→</span> }
                      }
                    </div>
                    <div class="row-actions">
                      <button class="icon-button" type="button" title="Modifier" aria-label="Modifier ce circuit" (click)="openEditor(chain)">✎</button>
                      <button class="icon-button danger" type="button" title="Supprimer" aria-label="Supprimer ce circuit" [disabled]="saving()" (click)="reset(chain)">✕</button>
                    </div>
                  </div>
                } @empty {
                  <p class="muted">Aucun : tous les types suivent le circuit ci-dessus.</p>
                }
              </div>
            }
          </article>
        }

        <article class="content-card">
          <div class="panel-heading"><div><h2>Règles appliquées</h2></div></div>
          <ul class="rules">
            <li>Les étapes se suivent dans l’ordre : Chef d’équipe → Manager → RH → Administrateur.</li>
            <li>Le chef d’équipe et le manager se choisissent dans Organisation (modifier une équipe ou un département).</li>
            <li>Une étape est sautée si personne n’occupe ce rôle pour le demandeur, ou si c’est le demandeur lui-même ; s’il ne reste aucune étape, la demande passe aux RH.</li>
            <li>Un refus à n’importe quelle étape refuse la demande. Le solde de congé n’est débité qu’à la dernière approbation.</li>
            <li>Un changement de circuit s’applique aux nouvelles demandes ; les demandes en cours gardent le leur.</li>
          </ul>
        </article>
      </div>
    }

    <dialog #editorDialog class="app-dialog" (close)="editor.set(null)">
      @if (editor(); as state) {
        <form class="dialog-card" (ngSubmit)="save()">
          <div class="dialog-heading">
            <div>
              <p class="section-kicker">{{ typeLabel(state.requestType) }}</p>
              <h2>{{ state.subTypeCode && !state.pickSubType ? 'Circuit : ' + subTypeName(state.requestType, state.subTypeCode) : state.pickSubType ? 'Nouveau circuit pour un type' : 'Circuit général' }}</h2>
            </div>
          </div>
          @if (state.pickSubType) {
            <div class="field">
              <label for="wf-subtype">{{ state.requestType === 'LEAVE' ? 'Type de congé' : 'Type d’attestation' }}</label>
              <select class="field-control" id="wf-subtype" name="subTypeCode" required [(ngModel)]="state.subTypeCode">
                <option [ngValue]="null" disabled>Choisir…</option>
                @for (type of freeSubTypes(state.requestType); track type.code) {
                  <option [ngValue]="type.code">{{ type.name }}</option>
                }
              </select>
            </div>
          }
          <div class="role-options">
            @for (option of roleOptions; track option.role) {
              <label class="role-option" [class.is-checked]="state.roles.includes(option.role)">
                <input type="checkbox" [checked]="state.roles.includes(option.role)" (change)="toggleRole(option.role)" />
                <span><strong>{{ option.label }}</strong><small>{{ option.hint }}</small></span>
                @if (state.roles.includes(option.role)) {
                  <span class="step-no">Étape {{ stepNumber(option.role) }}</span>
                }
              </label>
            }
          </div>
          @if (dialogError()) { <p class="notice notice-error" role="alert">{{ dialogError() }}</p> }
          <div class="dialog-footer">
            <button class="button button-secondary" type="button" (click)="closeEditor()">Annuler</button>
            <button class="button button-primary" type="submit" [disabled]="saving() || state.roles.length === 0 || (state.pickSubType && !state.subTypeCode)">
              {{ saving() ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          </div>
        </form>
      }
    </dialog>
  `,
})
export class WorkflowsComponent implements OnInit {
  private readonly api = inject(ConfigurationApiService);
  private readonly leavesApi = inject(LeavesApiService);
  private readonly certificatesApi = inject(CertificatesApiService);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('editorDialog');

  readonly roleOptions = WORKFLOW_ROLES;
  readonly groups = signal<WorkflowGroup[]>([]);
  readonly leaveTypes = signal<SubType[]>([]);
  readonly certificateTypes = signal<SubType[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly editor = signal<EditorState | null>(null);

  /** Types (congé ou attestation) qui n'ont pas encore de circuit propre. */
  freeSubTypes(requestType: WorkflowRequestType): SubType[] {
    const used = new Set(
      this.groups()
        .find((group) => group.requestType === requestType)
        ?.specific.map((chain) => chain.subTypeCode) ?? [],
    );
    return this.subTypes(requestType).filter((type) => !used.has(type.code));
  }

  private subTypes(requestType: WorkflowRequestType): SubType[] {
    if (requestType === 'LEAVE') return this.leaveTypes();
    if (requestType === 'CERTIFICATE') return this.certificateTypes();
    return [];
  }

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

  typeLabel(type: WorkflowRequestType): string {
    return REQUEST_TYPES.find((item) => item.type === type)?.label ?? type;
  }

  typeDescription(type: WorkflowRequestType): string {
    return REQUEST_TYPES.find((item) => item.type === type)?.description ?? '';
  }

  roleLabel(role: WorkflowStepRole): string {
    return WORKFLOW_ROLES.find((item) => item.role === role)?.label ?? role;
  }

  subTypeName(requestType: WorkflowRequestType, code: string | null): string {
    return this.subTypes(requestType).find((type) => type.code === code)?.name ?? code ?? '';
  }

  openEditor(chain: WorkflowChain): void {
    this.openWith({
      requestType: chain.requestType,
      subTypeCode: chain.subTypeCode,
      pickSubType: false,
      roles: [...chain.roles],
    });
  }

  openNewSpecific(requestType: WorkflowRequestType): void {
    const global = this.groups().find((group) => group.requestType === requestType)?.global;
    this.openWith({ requestType, subTypeCode: null, pickSubType: true, roles: [...(global?.roles ?? ['HR'])] });
  }

  closeEditor(): void {
    this.dialog()?.nativeElement.close();
  }

  toggleRole(role: WorkflowStepRole): void {
    this.editor.update((state) => {
      if (!state) return state;
      const roles = state.roles.includes(role)
        ? state.roles.filter((item) => item !== role)
        : [...state.roles, role];
      // Toujours dans l'ordre hiérarchique, comme côté serveur.
      const order = WORKFLOW_ROLES.map((item) => item.role);
      return { ...state, roles: roles.sort((a, b) => order.indexOf(a) - order.indexOf(b)) };
    });
  }

  stepNumber(role: WorkflowStepRole): number {
    return (this.editor()?.roles.indexOf(role) ?? -1) + 1;
  }

  save(): void {
    const state = this.editor();
    if (!state || state.roles.length === 0) return;
    this.saving.set(true);
    this.dialogError.set('');
    this.api
      .saveWorkflow({
        requestType: state.requestType,
        subTypeCode: state.subTypeCode ?? undefined,
        roles: state.roles,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeEditor();
          this.flash('Circuit enregistré.');
          this.load();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(apiErrorMessage(error, 'Enregistrement impossible.'));
        },
      });
  }

  reset(chain: WorkflowChain): void {
    const message = chain.subTypeCode
      ? `Supprimer le circuit propre à « ${this.subTypeName(chain.requestType, chain.subTypeCode)} » ? Ce type suivra le circuit général.`
      : 'Revenir au circuit par défaut (validation par les RH uniquement) ?';
    if (!confirm(message)) return;
    this.saving.set(true);
    this.api.resetWorkflow({ requestType: chain.requestType, subTypeCode: chain.subTypeCode }).subscribe({
      next: () => {
        this.saving.set(false);
        this.flash(chain.subTypeCode ? 'Circuit supprimé.' : 'Circuit réinitialisé.');
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'Réinitialisation impossible.'));
      },
    });
  }

  private openWith(state: EditorState): void {
    this.dialogError.set('');
    this.editor.set(state);
    this.dialog()?.nativeElement.showModal();
  }

  private flash(message: string): void {
    this.error.set('');
    this.success.set(message);
    setTimeout(() => this.success.set(''), 3000);
  }
}
