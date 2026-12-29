import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  ManagedRole,
  PermissionSummary,
  RoleMember,
  RolesApiService,
} from '../../core/roles/roles-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { apiErrorMessage } from '../../core/http-error';
import {
  AccessLevel,
  PermissionModule,
  PermissionResource,
  accessSummary,
  buildPermissionCatalog,
  levelLabel,
  levelOf,
  withLevel,
} from './permission-labels';
import { previewCode } from '../../shared/sequential-code';
import { concatMap, Observable, of } from 'rxjs';
import { AccessGrantsComponent } from './access-grants/access-grants.component';
import { DATA_SCOPES, DataScope, scopeDescription, scopeLabel } from './data-scope';

import { PaginatorComponent, pager } from '../../shared/pagination';

@Component({
  selector: 'app-roles',
  imports: [AccessGrantsComponent, PaginatorComponent, ReactiveFormsModule],
  templateUrl: './roles.component.html',
  styleUrls: ['./roles.component.scss', './member-extras.scss'],
})
export class RolesComponent implements OnInit {
  /** Pagination du tableau (rôles). */
  readonly rolesPager = pager(() => this.filteredRoles());
  private readonly api = inject(RolesApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly auth = inject(AuthService);

  @ViewChild('createDialog') private createDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('permissionDialog') private permissionDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('renameDialog') private renameDialog?: ElementRef<HTMLDialogElement>;

  /** Rôle en cours de renommage (seul le nom affiché change, jamais le code). */
  readonly renaming = signal<ManagedRole | null>(null);
  readonly renameError = signal('');
  readonly renameControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.minLength(2), Validators.maxLength(80)],
  });
  readonly renameForm = new FormGroup({ name: this.renameControl });

  readonly roles = signal<ManagedRole[]>([]);
  readonly permissions = signal<PermissionSummary[]>([]);
  readonly selectedRoleId = signal('');
  readonly selectedPermissionIds = signal<string[]>([]);
  readonly savedPermissionIds = signal<string[]>([]);
  /** Périmètre des données du rôle ouvert (Son équipe, Son département…). */
  readonly selectedScope = signal<DataScope>('ALL');
  readonly savedScope = signal<DataScope>('ALL');
  readonly dataScopes = DATA_SCOPES;
  readonly scopeLabel = scopeLabel;
  readonly scopeDescription = scopeDescription;
  readonly hasScopeChange = computed(() => this.selectedScope() !== this.savedScope());

  /** Personnes du rôle ouvert, avec leur périmètre propre (exceptions au périmètre du rôle). */
  readonly members = signal<RoleMember[] | null>(null);
  readonly membersError = signal('');
  readonly memberSearch = signal('');
  /** « Périmètre par personne » : repliée à chaque ouverture de la fenêtre. */
  readonly membersOpen = signal(false);
  /** Personne dont le périmètre est en cours d'enregistrement. */
  readonly savingMember = signal('');
  readonly memberExceptions = computed(() =>
    (this.members() ?? []).filter((member) => this.hasOwnSettings(member)),
  );
  readonly shownMembers = computed(() => {
    const query = this.memberSearch().trim().toLowerCase();
    const members = this.members() ?? [];
    // En lecture : seulement les personnes qui ont leur propre périmètre ou des permissions en plus.
    const list =
      this.permissionMode() === 'edit'
        ? members
        : members.filter((member) => this.hasOwnSettings(member));
    return query
      ? list.filter((member) =>
          `${member.name} ${member.employeeNumber ?? ''} ${member.email}`
            .toLowerCase()
            .includes(query),
        )
      : list;
  });
  /** Personne dont on règle les permissions en plus (une seule à la fois). */
  readonly extrasMemberId = signal('');
  /** Brouillon : permissions du rôle enregistré + permissions en plus choisies (identifiants). */
  readonly extrasDraft = signal<ReadonlySet<string>>(new Set());
  readonly extrasSearch = signal('');
  readonly extrasError = signal('');
  readonly permissionByCode = computed(
    () => new Map(this.permissions().map((permission) => [permission.code, permission])),
  );
  /** Permissions du rôle tel qu'il est enregistré (et non les cases en cours de modification). */
  readonly savedRoleSet = computed(() => new Set(this.savedPermissionIds()));
  /**
   * Ressources auxquelles on peut ajouter un accès pour une personne : celles que le rôle ne
   * donne pas déjà en gestion, hors rôles et configuration (réservés à un rôle).
   */
  readonly extrasModules = computed<PermissionModule[]>(() => {
    const saved = this.savedRoleSet();
    return buildPermissionCatalog(this.permissions(), this.extrasSearch())
      .modules.map((module) => ({
        ...module,
        resources: module.resources.filter(
          (resource) =>
            !resource.read?.superAdminOnly &&
            !resource.manage?.superAdminOnly &&
            levelOf(resource, saved) !== 'manage',
        ),
      }))
      .filter((module) => module.resources.length > 0);
  });
  readonly extrasHasChanges = computed(() => {
    const member = this.members()?.find((item) => item.userId === this.extrasMemberId());
    if (!member) return false;
    const current = this.extraCodesOf(this.extrasDraft());
    const saved = new Set(this.knownExtras(member));
    return current.length !== saved.size || current.some((code) => !saved.has(code));
  });
  readonly permissionSearch = signal('');
  readonly roleSearch = signal('');
  /** Fenêtre ouverte sur un rôle : consultation ou modification de ses permissions. */
  readonly permissionMode = signal<'view' | 'edit' | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly createDialogOpen = signal(false);
  readonly selectedRole = computed(() =>
    this.roles().find((role) => role.id === this.selectedRoleId()),
  );
  readonly hasPermissionChanges = computed(() => {
    const current = [...this.selectedPermissionIds()].sort();
    const saved = [...this.savedPermissionIds()].sort();
    return current.length !== saved.length || current.some((id, index) => id !== saved[index]);
  });
  readonly hasChanges = computed(() => this.hasPermissionChanges() || this.hasScopeChange());
  readonly filteredRoles = computed(() => {
    const query = this.roleSearch().trim().toLocaleLowerCase();
    return this.roles().filter(
      (role) => !query || `${role.name} ${role.code}`.toLocaleLowerCase().includes(query),
    );
  });
  readonly selectedSet = computed(() => new Set(this.selectedPermissionIds()));
  /** Catalogue complet (modules › ressources), sans recherche : sert aux résumés. */
  readonly fullCatalog = computed(() => buildPermissionCatalog(this.permissions()));
  readonly resourceCount = computed(
    () => this.fullCatalog().modules.flatMap((module) => module.resources).length,
  );
  /** Modules de la fenêtre ; en consultation, seules les ressources accordées sont listées. */
  readonly permissionModules = computed<PermissionModule[]>(() => {
    const catalog = buildPermissionCatalog(this.permissions(), this.permissionSearch());
    if (this.permissionMode() !== 'view') return catalog.modules;
    const selected = this.selectedSet();
    return catalog.modules
      .map((module) => ({
        ...module,
        resources: module.resources.filter((resource) => levelOf(resource, selected) !== 'none'),
      }))
      .filter((module) => module.resources.length > 0);
  });
  readonly selfService = computed(() => this.fullCatalog().selfService);
  readonly selectedSummary = computed(() =>
    accessSummary(this.fullCatalog().modules, this.selectedSet()),
  );

  readonly createForm = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
    /** Par défaut, un nouveau rôle ne voit que le département de l'employé (confidentialité). */
    dataScope: new FormControl<DataScope>('DEPARTMENT', { nonNullable: true }),
  });

  /** Aperçu du code attribué automatiquement au nouveau rôle (ROLE-001…). */
  readonly nextRoleCode = computed(() =>
    previewCode(
      'role',
      this.roles().map((role) => role.code),
    ),
  );

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.listRoles().subscribe({
      next: (roles) => {
        this.roles.set(roles);
        const selected = roles.find((role) => role.id === this.selectedRoleId()) ?? roles[0];
        this.selectRoleById(selected?.id ?? '');
      },
      error: () => {
        this.error.set('Impossible de charger les rôles. Réessayez dans un instant.');
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
    this.api.listPermissions().subscribe({
      next: (permissions) => this.permissions.set(permissions),
      error: () => this.error.set('Impossible de charger le catalogue des permissions.'),
    });
  }

  openCreateDialog(): void {
    this.error.set('');
    this.success.set('');
    this.createForm.reset({ name: '', dataScope: 'DEPARTMENT' });
    this.createDialogOpen.set(true);
    const dialog = this.createDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  closeCreateDialog(): void {
    const dialog = this.createDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    else this.onCreateDialogClosed();
  }

  onCreateDialogClosed(): void {
    this.createDialogOpen.set(false);
    this.createForm.reset({ name: '', dataScope: 'DEPARTMENT' });
    this.error.set('');
  }

  onCreateDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.createDialog?.nativeElement) this.closeCreateDialog();
  }

  onRoleSearch(event: Event): void {
    this.roleSearch.set((event.target as HTMLInputElement).value);
  }

  openRole(roleId: string, mode: 'view' | 'edit'): void {
    this.error.set('');
    this.success.set('');
    this.permissionSearch.set('');
    this.selectRoleById(roleId);
    this.permissionMode.set(mode);
    this.loadMembers(roleId);
    const dialog = this.permissionDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
  }

  /** Personnes du rôle (pas pour un rôle de responsabilité, attribué par l'organigramme). */
  private loadMembers(roleId: string): void {
    this.members.set(null);
    this.membersError.set('');
    this.memberSearch.set('');
    this.membersOpen.set(false);
    this.closeMemberExtras();
    if (this.selectedRole()?.isLeadership) return;
    this.api.listRoleMembers(roleId).subscribe({
      next: (members) => {
        if (this.selectedRoleId() === roleId) this.members.set(members);
      },
      error: (error: unknown) =>
        this.membersError.set(
          apiErrorMessage(error, 'Impossible de charger les personnes de ce rôle.'),
        ),
    });
  }

  onMemberSearch(event: Event): void {
    this.memberSearch.set((event.target as HTMLInputElement).value);
  }

  /** Périmètre propre d'une personne ('' : celui du rôle), enregistré aussitôt. */
  setMemberScope(member: RoleMember, select: HTMLSelectElement): void {
    const roleId = this.selectedRoleId();
    const dataScope = (select.value || null) as DataScope | null;
    if (dataScope === member.dataScope) return;
    this.savingMember.set(member.userId);
    this.error.set('');
    this.api.updateMemberScope(roleId, member.userId, dataScope).subscribe({
      next: () => {
        this.savingMember.set('');
        this.members.update((members) =>
          (members ?? []).map((item) =>
            item.userId === member.userId ? { ...item, dataScope } : item,
          ),
        );
        this.success.set(
          dataScope
            ? `${member.name} : périmètre « ${scopeLabel(dataScope)} » pour ce rôle.`
            : `${member.name} reprend le périmètre du rôle.`,
        );
      },
      error: (error: unknown) => {
        this.savingMember.set('');
        // Le choix affiché revient à la valeur enregistrée.
        select.value = member.dataScope ?? '';
        this.error.set(
          apiErrorMessage(error, 'Le périmètre de cette personne n’a pas pu être enregistré.'),
        );
      },
    });
  }

  /** Périmètre propre ou permissions en plus : la personne ne suit pas seulement le rôle. */
  hasOwnSettings(member: RoleMember): boolean {
    return !!member.dataScope || this.knownExtras(member).length > 0;
  }

  /** Permissions en plus connues du catalogue (une permission retirée du catalogue est ignorée). */
  private knownExtras(member: RoleMember): string[] {
    const byCode = this.permissionByCode();
    return (member.extraPermissions ?? []).filter((code) => byCode.has(code));
  }

  /** « Congés : gestion · Paie : lecture » : ce que la personne a en plus du rôle. */
  extrasSummary(member: RoleMember): string {
    const extras = new Set(
      this.knownExtras(member).map((code) => this.permissionByCode().get(code)!.id),
    );
    if (extras.size === 0) return '';
    return this.fullCatalog()
      .modules.flatMap((module) => module.resources)
      .map((resource) => {
        const level = levelOf(resource, extras);
        if (level === 'none') return '';
        const detail = level === 'read' ? 'lecture' : resource.read ? 'gestion' : 'autorisé';
        return `${resource.label} : ${detail}`;
      })
      .filter(Boolean)
      .join(' · ');
  }

  /** Nombre de ressources auxquelles la personne a un accès en plus du rôle. */
  extrasCount(member: RoleMember): number {
    const extras = new Set(
      this.knownExtras(member).map((code) => this.permissionByCode().get(code)!.id),
    );
    const { manage, read } = accessSummary(this.fullCatalog().modules, extras);
    return manage + read;
  }

  /** Ouvre (ou referme) le réglage des permissions en plus d'une personne. */
  toggleMemberExtras(member: RoleMember): void {
    if (this.extrasMemberId() === member.userId) {
      this.closeMemberExtras();
      return;
    }
    const ids = this.knownExtras(member).map((code) => this.permissionByCode().get(code)!.id);
    this.extrasDraft.set(new Set([...this.savedPermissionIds(), ...ids]));
    this.extrasSearch.set('');
    this.extrasError.set('');
    this.extrasMemberId.set(member.userId);
  }

  closeMemberExtras(): void {
    this.extrasMemberId.set('');
    this.extrasDraft.set(new Set());
    this.extrasSearch.set('');
    this.extrasError.set('');
  }

  onExtrasSearch(event: Event): void {
    this.extrasSearch.set((event.target as HTMLInputElement).value);
  }

  /** Niveau que donne le rôle enregistré, sans les permissions en plus. */
  roleLevelOf(resource: PermissionResource): AccessLevel {
    return levelOf(resource, this.savedRoleSet());
  }

  extrasLevelOf(resource: PermissionResource): AccessLevel {
    return levelOf(resource, this.extrasDraft());
  }

  /** Niveaux proposés : jamais moins que ce que le rôle donne déjà. */
  extrasLevels(resource: PermissionResource): { level: AccessLevel; label: string }[] {
    const rank: Record<AccessLevel, number> = { none: 0, read: 1, manage: 2 };
    const fromRole = levelOf(resource, this.savedRoleSet());
    const levels: { level: AccessLevel; label: string }[] = [
      { level: 'none', label: 'Comme le rôle' },
    ];
    if (resource.read) {
      levels.push({
        level: 'read',
        label: fromRole === 'read' ? 'Lecture seule (rôle)' : 'Lecture seule',
      });
    }
    if (resource.manage) {
      levels.push({ level: 'manage', label: resource.read ? 'Lecture et gestion' : 'Autorisé' });
    }
    return levels.filter(({ level }) => rank[level] >= rank[fromRole]);
  }

  setExtrasLevel(resource: PermissionResource, level: AccessLevel): void {
    if (this.savingMember()) return;
    // « Comme le rôle » : on revient au niveau que donne le rôle.
    const target = level === 'none' ? levelOf(resource, this.savedRoleSet()) : level;
    this.extrasDraft.set(withLevel(resource, target, this.extrasDraft()));
  }

  /** Codes à enregistrer : ce que le brouillon ajoute au rôle enregistré. */
  private extraCodesOf(draft: ReadonlySet<string>): string[] {
    const saved = this.savedRoleSet();
    return this.permissions()
      .filter((permission) => draft.has(permission.id) && !saved.has(permission.id))
      .map((permission) => permission.code)
      .sort();
  }

  saveMemberExtras(member: RoleMember): void {
    const roleId = this.selectedRoleId();
    if (this.savingMember() || !roleId) return;
    const codes = this.extraCodesOf(this.extrasDraft());
    this.savingMember.set(member.userId);
    this.extrasError.set('');
    this.success.set('');
    this.api.updateMemberPermissions(roleId, member.userId, codes).subscribe({
      next: ({ extraPermissions }) => {
        this.savingMember.set('');
        this.members.update((members) =>
          (members ?? []).map((item) =>
            item.userId === member.userId ? { ...item, extraPermissions } : item,
          ),
        );
        this.closeMemberExtras();
        this.success.set(
          extraPermissions.length
            ? `${member.name} : permissions en plus enregistrées pour ce rôle.`
            : `${member.name} n’a plus que les permissions du rôle.`,
        );
      },
      error: (error: unknown) => {
        this.savingMember.set('');
        this.extrasError.set(
          apiErrorMessage(
            error,
            'Les permissions de cette personne n’ont pas pu être enregistrées.',
          ),
        );
      },
    });
  }

  closePermissionDialog(): void {
    const dialog = this.permissionDialog?.nativeElement;
    if (dialog?.open) dialog.close();
    else this.onPermissionDialogClosed();
  }

  onPermissionDialogClosed(): void {
    this.permissionMode.set(null);
    this.permissionSearch.set('');
    this.closeMemberExtras();
    // Annule les cases cochées mais non enregistrées.
    this.selectedPermissionIds.set(this.savedPermissionIds());
    this.selectedScope.set(this.savedScope());
  }

  onPermissionDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.permissionDialog?.nativeElement) this.closePermissionDialog();
  }

  onPermissionSearch(event: Event): void {
    this.permissionSearch.set((event.target as HTMLInputElement).value);
  }

  levelOf(resource: PermissionResource): AccessLevel {
    return levelOf(resource, this.selectedSet());
  }

  levelLabel(resource: PermissionResource): string {
    return levelLabel(resource, this.levelOf(resource));
  }

  /** Aucun accès, Lecture seule, ou Lecture et gestion (la gestion inclut la lecture). */
  setLevel(resource: PermissionResource, level: AccessLevel): void {
    if (this.saving()) return;
    this.selectedPermissionIds.set([...withLevel(resource, level, this.selectedSet())]);
    this.success.set('');
  }

  /** « 3 en gestion · 2 en lecture » pour la liste des rôles. */
  roleAccessSummary(role: ManagedRole): string {
    const summary = accessSummary(
      this.fullCatalog().modules,
      new Set(role.permissions.map(({ id }) => id)),
    );
    if (summary.manage === 0 && summary.read === 0) return 'Aucun accès';
    return [
      summary.manage ? `${summary.manage} en gestion` : '',
      summary.read ? `${summary.read} en lecture` : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  setScope(scope: DataScope): void {
    if (this.saving()) return;
    this.selectedScope.set(scope);
    this.success.set('');
  }

  createRole(): void {
    if (this.createForm.invalid || this.saving()) {
      this.createForm.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.createRole({ ...this.createForm.getRawValue(), permissionIds: [] }).subscribe({
      next: (role) => {
        this.closeCreateDialog();
        this.success.set(
          `Le rôle « ${role.name} » (${role.code}) a été créé. Cliquez sur « Modifier » pour configurer ses permissions.`,
        );
        this.load();
      },
      error: () => this.error.set('La création du rôle a échoué. Réessayez.'),
      complete: () => this.saving.set(false),
    });
  }

  savePermissions(): void {
    const roleId = this.selectedRoleId();
    if (!roleId || this.saving() || !this.hasChanges()) return;

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    // Périmètre puis permissions, chacun seulement s'il a changé.
    const scope$: Observable<ManagedRole | null> = this.hasScopeChange()
      ? this.api.updateRoleScope(roleId, this.selectedScope())
      : of(null);
    const permissions = this.hasPermissionChanges() ? this.selectedPermissionIds() : null;
    scope$
      .pipe(
        concatMap((scoped) =>
          permissions
            ? this.api.updateRolePermissions(roleId, permissions)
            : of(scoped as ManagedRole),
        ),
      )
      .subscribe({
        next: (updatedRole) => {
          this.roles.update((roles) =>
            // Garde les informations de liste (comptes, rôle système, responsabilité).
            roles.map((role) => (role.id === updatedRole.id ? { ...role, ...updatedRole } : role)),
          );
          this.selectRoleById(updatedRole.id);
          this.closePermissionDialog();
          this.success.set(`Les accès de « ${updatedRole.name} » ont été mis à jour.`);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.error.set(apiErrorMessage(error, 'La mise à jour des accès a échoué. Réessayez.'));
        },
        complete: () => this.saving.set(false),
      });
  }

  openRename(role: ManagedRole): void {
    this.renaming.set(role);
    this.renameError.set('');
    this.renameControl.setValue(role.name);
    this.renameDialog?.nativeElement.showModal();
  }

  closeRename(): void {
    this.renameDialog?.nativeElement.close();
    this.renaming.set(null);
  }

  saveRename(): void {
    const role = this.renaming();
    const name = this.renameControl.value.trim();
    if (!role || this.saving() || name.length < 2) return;
    if (name === role.name) {
      this.closeRename();
      return;
    }
    this.saving.set(true);
    this.renameError.set('');
    this.success.set('');
    this.api.renameRole(role.id, name).subscribe({
      next: (updated) => {
        this.saving.set(false);
        this.roles.update((roles) =>
          roles.map((item) => (item.id === updated.id ? { ...item, name: updated.name } : item)),
        );
        this.closeRename();
        this.success.set(`Le rôle « ${role.name} » s’appelle maintenant « ${updated.name} ».`);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.renameError.set(apiErrorMessage(error, 'Le renommage du rôle a échoué.'));
      },
    });
  }

  /** « 3 comptes », ou pour un rôle de responsabilité « 2 titulaires ». */
  holdersLabel(role: ManagedRole): string {
    const count = role.userCount ?? 0;
    const noun = role.isLeadership ? 'titulaire' : 'compte';
    return `${count} ${noun}${count > 1 ? 's' : ''}`;
  }

  /** Message d'aide du bouton Supprimer (désactivé si le rôle est attribué). */
  deleteTitle(role: ManagedRole): string {
    const count = role.userCount ?? 0;
    return count > 0
      ? `Attribué à ${count} compte(s) : changez d’abord leur rôle`
      : `Supprimer le rôle ${role.name}`;
  }

  async deleteRole(role: ManagedRole): Promise<void> {
    if (this.saving() || role.isSystem || (role.userCount ?? 0) > 0) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Supprimer définitivement ce rôle ?',
      message: 'Cette action est irréversible.',
      details: [{ label: 'Rôle', value: role.name }],
    });
    if (!confirmed) return;

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.deleteRole(role.id).subscribe({
      next: () => {
        this.saving.set(false);
        this.roles.update((roles) => roles.filter((item) => item.id !== role.id));
        this.success.set(`Le rôle « ${role.name} » a été supprimé.`);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La suppression du rôle a échoué.'));
      },
    });
  }

  private selectRoleById(id: string): void {
    this.selectedRoleId.set(id);
    const role = this.roles().find((candidate) => candidate.id === id);
    const permissionIds = role?.permissions.map(({ id }) => id) ?? [];
    this.selectedPermissionIds.set(permissionIds);
    this.savedPermissionIds.set(permissionIds);
    this.selectedScope.set(role?.dataScope ?? 'ALL');
    this.savedScope.set(role?.dataScope ?? 'ALL');
  }
}
