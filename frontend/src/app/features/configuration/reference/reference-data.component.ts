import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import {
  ConfigurationApiService,
  REFERENCE_LISTS,
  ReferenceItem,
  ReferenceKind,
} from '../../../core/configuration/configuration-api.service';
import { RolesApiService } from '../../../core/roles/roles-api.service';

/** « Données de référence » : les listes déroulantes du dossier employé. */
import { findDuplicate, sameText } from '../../../shared/duplicates';
import { PaginatorComponent, pager } from '../../../shared/pagination';

@Component({
  selector: 'app-reference-data',
  imports: [PaginatorComponent, FormsModule],
  styleUrls: ['../../../shared/page.scss', '../configuration.scss'],
  template: `
    <section class="page-heading">
      <div>
        <p class="section-kicker">Configuration</p>
        <h1>Données de référence</h1>
        <p>Les listes proposées dans la fiche employé. Une valeur déjà utilisée se désactive au lieu d’être supprimée.</p>
      </div>
    </section>

    @if (error()) {
      <div class="notice notice-error" role="alert">{{ error() }}</div>
    }
    @if (success()) {
      <div class="notice notice-success" role="status">{{ success() }}</div>
    }

    <div class="config-layout">
      <nav class="content-card list-nav" aria-label="Listes de référence">
        @for (list of lists; track list.kind) {
          <button type="button" [class.is-active]="kind() === list.kind" [attr.aria-current]="kind() === list.kind" (click)="select(list.kind)">
            {{ list.label }}
          </button>
        }
      </nav>

      <section class="content-card">
        <header class="panel-heading">
          <div>
            <h2>{{ current().label }}</h2>
            <p>{{ current().hint }} · {{ items().length }} valeur{{ items().length > 1 ? 's' : '' }}</p>
          </div>
        </header>

        <form class="inline-form" (ngSubmit)="add()">
          <label class="field">
            <span>Nouvelle valeur</span>
            <input name="label" [(ngModel)]="newLabel" maxlength="120" placeholder="Libellé" [class.is-invalid]="labelConflict(newLabel)" [attr.aria-invalid]="labelConflict(newLabel) ? true : null" />
          </label>
          @if (kind() === 'skillCategories') {
            <label class="field">
              <span>Domaine</span>
              <select name="domain" [(ngModel)]="newDomainId">
                <option value="">Choisir un domaine…</option>
                @for (domain of domains(); track domain.id) {
                  <option [value]="domain.id">{{ domain.label }}</option>
                }
              </select>
            </label>
          }
          @if (kind() === 'qualifications') {
            <label class="field">
              <span>Poste</span>
              <select name="poste" [(ngModel)]="newRoleId">
                <option value="">Commune à tous les postes</option>
                @for (poste of postes(); track poste.id) {
                  <option [value]="poste.id">{{ poste.name }}</option>
                }
              </select>
            </label>
          }
          <button class="button button-primary" type="submit" [disabled]="saving() || !!labelConflict(newLabel)">Ajouter</button>
          @if (labelConflict(newLabel); as message) { <p class="field-error form-line" role="alert">{{ message }}</p> }
        </form>

        @if (loading()) {
          <div class="loading-card"><span class="loading-dot"></span>Chargement…</div>
        } @else {
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Libellé</th>
                  @if (kind() === 'skillCategories') { <th scope="col">Domaine</th> }
                  @if (kind() === 'qualifications') { <th scope="col">Poste</th> }
                  <th scope="col">Utilisation</th>
                  <th scope="col">Statut</th>
                  <th scope="col" class="actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                @for (item of itemsPager.items(); track item.id) {
                  <tr [class.is-inactive]="!item.isActive">
                    <td>
                      @if (editingId() === item.id) {
                        <input class="edit-input" [(ngModel)]="editLabel" [ngModelOptions]="{ standalone: true }" maxlength="120" (keydown.enter)="saveEdit(item)" (keydown.escape)="editingId.set(null)" [attr.aria-label]="'Nouveau libellé pour ' + item.label" [class.is-invalid]="labelConflict(editLabel, item.id)" />
                        @if (labelConflict(editLabel, item.id); as message) { <small class="field-error" role="alert">{{ message }}</small> }
                      } @else {
                        <strong>{{ item.label }}</strong>
                      }
                    </td>
                    @if (kind() === 'skillCategories') {
                      <td>{{ domainName(item.skillDomainId) }}</td>
                    }
                    @if (kind() === 'qualifications') {
                      <td>
                        <select class="edit-input" [ngModel]="item.roleId ?? ''" [ngModelOptions]="{ standalone: true }" (ngModelChange)="changePoste(item, $event)" [disabled]="saving()" [attr.aria-label]="'Poste de ' + item.label">
                          <option value="">Commune à tous les postes</option>
                          @for (poste of postes(); track poste.id) {
                            <option [value]="poste.id">{{ poste.name }}</option>
                          }
                        </select>
                      </td>
                    }
                    <td>
                      <span class="chip">{{ item._count.employees }} employé{{ item._count.employees > 1 ? 's' : '' }}</span>
                      @if (item._count.skillCategories) {
                        <span class="chip">{{ item._count.skillCategories }} spécialité{{ item._count.skillCategories > 1 ? 's' : '' }}</span>
                      }
                    </td>
                    <td>
                      <span class="chip" [class.chip-green]="item.isActive" [class.chip-grey]="!item.isActive">{{ item.isActive ? 'Active' : 'Désactivée' }}</span>
                    </td>
                    <td class="actions-col">
                      <div class="row-actions">
                        @if (editingId() === item.id) {
                          <button class="action-icon is-success" type="button" (click)="saveEdit(item)" [disabled]="saving() || !!labelConflict(editLabel, item.id)" aria-label="Enregistrer le nouveau nom" title="Enregistrer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></button>
                          <button class="action-icon" type="button" (click)="editingId.set(null)" aria-label="Annuler la modification" title="Annuler"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></svg></button>
                        } @else {
                          <button class="action-icon" type="button" (click)="startEdit(item)" [attr.aria-label]="'Renommer ' + item.label" title="Renommer">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></svg>
                          </button>
                          <button class="action-icon" [class.is-success]="!item.isActive" type="button" (click)="toggleActive(item)" [disabled]="saving()" [attr.aria-label]="(item.isActive ? 'Désactiver ' : 'Activer ') + item.label" [title]="item.isActive ? 'Désactiver' : 'Activer'">
                            @if (item.isActive) { <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></svg> } @else { <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg> }
                          </button>
                          <button class="action-icon is-danger" type="button" (click)="remove(item)" [disabled]="saving() || item._count.employees > 0" [attr.aria-label]="'Supprimer ' + item.label" [title]="item._count.employees > 0 ? 'Utilisée : désactivez-la plutôt' : 'Supprimer'">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                          </button>
                        }
                      </div>
                    </td>
                  </tr>
                } @empty {
                  <tr><td class="muted" [attr.colspan]="kind() === 'skillCategories' || kind() === 'qualifications' ? 5 : 4">Aucune valeur pour l’instant.</td></tr>
                }
              </tbody>
            </table>
          </div>
          <app-paginator [pager]="itemsPager" label="valeurs" />
        }
      </section>
    </div>
  `,
})
export class ReferenceDataComponent implements OnInit {
  /** Pagination du tableau (valeurs). */
  readonly itemsPager = pager(() => this.items());
  private readonly api = inject(ConfigurationApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly rolesApi = inject(RolesApiService);

  readonly lists = REFERENCE_LISTS;
  readonly kind = signal<ReferenceKind>('degreeLevels');
  readonly current = computed(
    () => this.lists.find((list) => list.kind === this.kind()) ?? this.lists[0],
  );
  readonly items = signal<ReferenceItem[]>([]);
  /** Domaines, pour rattacher une spécialité de compétences. */
  readonly domains = signal<ReferenceItem[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly editingId = signal<string | null>(null);

  newLabel = '';
  newDomainId = '';
  newRoleId = '';
  /** Postes (rôles hors Super administrateur), pour rattacher une qualification. */
  readonly postes = signal<{ id: string; name: string }[]>([]);
  editLabel = '';

  ngOnInit(): void {
    this.load();
  }

  select(kind: ReferenceKind): void {
    this.kind.set(kind);
    this.newLabel = '';
    this.newDomainId = '';
    this.editingId.set(null);
    this.error.set('');
    this.success.set('');
    this.load();
  }

  load(): void {
    const kind = this.kind();
    this.loading.set(true);
    this.api.listReference(kind).subscribe({
      next: (items) => {
        if (kind !== this.kind()) return;
        this.items.set(items);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error, 'Impossible de charger cette liste.'));
      },
    });
    if (kind === 'qualifications' && !this.postes().length) {
      this.rolesApi.listRoles().subscribe({
        next: (roles) =>
          this.postes.set(roles.filter((role) => role.code !== 'ADMIN').map(({ id, name }) => ({ id, name }))),
      });
    }
    if (kind === 'skillCategories') {
      this.api.listReference('skillDomains').subscribe({
        next: (domains) => this.domains.set(domains.filter((domain) => domain.isActive)),
      });
    }
  }

  /** Libellé déjà présent dans la liste (le serveur compare sans tenir compte de la casse). */
  labelConflict(label: string, exceptId?: string): string {
    const clash = findDuplicate(this.items(), label, (item) => item.label, exceptId, sameText);
    if (!clash) return '';
    return `« ${clash.label} » existe déjà dans cette liste${clash.isActive ? '' : ' (désactivée : réactivez-la plutôt)'}.`;
  }

  domainName(id?: string | null): string {
    return this.domains().find((domain) => domain.id === id)?.label ?? '—';
  }

  add(): void {
    const label = this.newLabel.trim();
    if (label.length < 2) {
      this.error.set('Le libellé doit contenir au moins 2 caractères.');
      return;
    }
    const conflict = this.labelConflict(label);
    if (conflict) {
      this.error.set(conflict);
      return;
    }
    if (this.kind() === 'skillCategories' && !this.newDomainId) {
      this.error.set('Choisissez le domaine de cette spécialité.');
      return;
    }
    this.run(
      this.api.createReference(this.kind(), {
        label,
        ...(this.newDomainId ? { skillDomainId: this.newDomainId } : {}),
        ...(this.kind() === 'qualifications' && this.newRoleId ? { roleId: this.newRoleId } : {}),
      }),
      `« ${label} » a été ajouté.`,
      () => {
        this.newLabel = '';
      },
    );
  }

  changePoste(item: ReferenceItem, roleId: string): void {
    const poste = this.postes().find((entry) => entry.id === roleId)?.name;
    this.run(
      this.api.updateReference(this.kind(), item.id, { roleId: roleId || null }),
      poste ? `« ${item.label} » appartient maintenant au poste ${poste}.` : `« ${item.label} » est commune à tous les postes.`,
    );
  }

  startEdit(item: ReferenceItem): void {
    this.editingId.set(item.id);
    this.editLabel = item.label;
  }

  saveEdit(item: ReferenceItem): void {
    const label = this.editLabel.trim();
    if (label.length < 2) {
      this.error.set('Le libellé doit contenir au moins 2 caractères.');
      return;
    }
    if (label === item.label) {
      this.editingId.set(null);
      return;
    }
    const conflict = this.labelConflict(label, item.id);
    if (conflict) {
      this.error.set(conflict);
      return;
    }
    this.run(this.api.updateReference(this.kind(), item.id, { label }), 'Le libellé a été modifié.', () =>
      this.editingId.set(null),
    );
  }

  toggleActive(item: ReferenceItem): void {
    this.run(
      this.api.updateReference(this.kind(), item.id, { isActive: !item.isActive }),
      item.isActive
        ? `« ${item.label} » n’est plus proposé dans la fiche employé.`
        : `« ${item.label} » est de nouveau proposé.`,
    );
  }

  async remove(item: ReferenceItem): Promise<void> {
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer cette valeur ?',
      details: [{ label: 'Valeur', value: item.label }],
    });
    if (!confirmed) return;
    this.run(this.api.deleteReference(this.kind(), item.id), `« ${item.label} » a été supprimé.`);
  }

  private run(
    request: ReturnType<ConfigurationApiService['deleteReference']>,
    message: string,
    after?: () => void,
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
        this.error.set(apiErrorMessage(error, 'L’opération a échoué.'));
      },
    });
  }
}
