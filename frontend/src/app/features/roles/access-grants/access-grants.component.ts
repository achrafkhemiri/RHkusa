import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../../../core/auth/auth.service';
import { apiErrorMessage } from '../../../core/http-error';
import {
  AccessGrant,
  AccessUnitOption,
  AccessUserOption,
  RolesApiService,
} from '../../../core/roles/roles-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { PaginatorComponent, pager } from '../../../shared/pagination';
import {
  AccessGrantLevel,
  AccessUnitType,
  GRANT_LEVEL_LABELS,
  UNIT_TYPE_LABELS,
} from '../data-scope';

const UNIT_TYPES: AccessUnitType[] = ['COMPANY', 'BRANCH', 'DEPARTMENT', 'TEAM'];

/**
 * Accès supplémentaires : un administrateur ouvre à un utilisateur une entreprise, une branche,
 * un département ou une équipe précise, sans lui donner toute l'organisation. L'accès élargit le
 * périmètre des permissions de ses rôles ; il n'ajoute aucune permission.
 */
@Component({
  selector: 'app-access-grants',
  imports: [PaginatorComponent, ReactiveFormsModule],
  templateUrl: './access-grants.component.html',
  styleUrl: './access-grants.component.scss',
})
export class AccessGrantsComponent implements OnInit {
  private readonly api = inject(RolesApiService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  readonly auth = inject(AuthService);

  @ViewChild('grantDialog') private grantDialog?: ElementRef<HTMLDialogElement>;

  readonly unitTypes = UNIT_TYPES;
  readonly unitTypeLabels = UNIT_TYPE_LABELS;
  readonly levelLabels = GRANT_LEVEL_LABELS;

  readonly grants = signal<AccessGrant[]>([]);
  readonly users = signal<AccessUserOption[]>([]);
  readonly units = signal<AccessUnitOption[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly dialogError = signal('');
  readonly search = signal('');
  readonly userSearch = signal('');
  /** Accès modifié (fenêtre en modification) ; null : création. */
  readonly editing = signal<AccessGrant | null>(null);
  readonly canManage = computed(() => this.auth.hasPermission('role.manage'));

  readonly form = new FormGroup({
    userId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    unitType: new FormControl<AccessUnitType>('DEPARTMENT', { nonNullable: true }),
    unitId: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    level: new FormControl<AccessGrantLevel>('READ', { nonNullable: true }),
    expiresAt: new FormControl('', { nonNullable: true }),
    note: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(300)] }),
  });
  private readonly unitType = signal<AccessUnitType>('DEPARTMENT');

  readonly filteredGrants = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    return this.grants().filter(
      (grant) =>
        !query ||
        `${grant.userName} ${grant.userEmail} ${grant.unitPath} ${grant.unitName}`
          .toLocaleLowerCase()
          .includes(query),
    );
  });
  readonly grantsPager = pager(() => this.filteredGrants());
  readonly activeCount = computed(() => this.grants().filter((grant) => !grant.expired).length);

  /** Comptes proposés, filtrés par la recherche (l'utilisateur connecté exclu : pas d'auto-attribution). */
  readonly userOptions = computed(() => {
    const query = this.userSearch().trim().toLocaleLowerCase();
    const me = this.auth.user()?.id;
    return this.users().filter(
      (user) =>
        user.id !== me &&
        (!query ||
          `${user.name} ${user.email} ${user.roleNames.join(' ')}`
            .toLocaleLowerCase()
            .includes(query)),
    );
  });
  readonly unitOptions = computed(() =>
    this.units().filter((unit) => unit.type === this.unitType()),
  );
  /** Date minimale du champ « Fin de l'accès » : aujourd'hui. */
  readonly today = new Date().toISOString().slice(0, 10);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.listAccessGrants().subscribe({
      next: (grants) => {
        this.grants.set(grants);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('Impossible de charger les accès supplémentaires.');
      },
    });
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  onUserSearch(event: Event): void {
    this.userSearch.set((event.target as HTMLInputElement).value);
  }

  onUnitTypeChange(): void {
    this.unitType.set(this.form.controls.unitType.value);
    this.form.controls.unitId.setValue('');
  }

  openCreate(): void {
    this.editing.set(null);
    this.resetForm();
    this.openDialog();
  }

  openEdit(grant: AccessGrant): void {
    this.editing.set(grant);
    this.resetForm();
    this.form.patchValue({
      userId: grant.userId,
      unitType: grant.unitType,
      unitId: grant.unitId,
      level: grant.level,
      expiresAt: grant.expiresAt ? grant.expiresAt.slice(0, 10) : '',
      note: grant.note ?? '',
    });
    this.unitType.set(grant.unitType);
    this.openDialog();
  }

  closeDialog(): void {
    this.grantDialog?.nativeElement.close();
  }

  onDialogClosed(): void {
    this.editing.set(null);
    this.dialogError.set('');
  }

  onBackdropClick(event: MouseEvent): void {
    if (event.target === this.grantDialog?.nativeElement) this.closeDialog();
  }

  save(): void {
    if (this.saving()) return;
    const editing = this.editing();
    if (!editing && this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    const payload = {
      level: value.level,
      expiresAt: value.expiresAt || null,
      note: value.note.trim() || null,
    };
    this.saving.set(true);
    this.dialogError.set('');
    this.success.set('');
    const request$ = editing
      ? this.api.updateAccessGrant(editing.id, payload)
      : this.api.createAccessGrant({
          ...payload,
          userId: value.userId,
          unitType: value.unitType,
          unitId: value.unitId,
        });
    request$.subscribe({
      next: () => {
        this.saving.set(false);
        this.closeDialog();
        this.success.set(
          editing
            ? `L’accès de ${editing.userName} à « ${editing.unitName} » a été modifié.`
            : 'L’accès supplémentaire a été accordé. Il s’applique à la prochaine action de l’utilisateur.',
        );
        this.load();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(apiErrorMessage(error, 'L’enregistrement de l’accès a échoué.'));
      },
    });
  }

  async remove(grant: AccessGrant): Promise<void> {
    if (this.saving()) return;
    const confirmed = await this.confirmDialog.confirm({
      title: 'Retirer cet accès supplémentaire ?',
      message:
        'L’utilisateur ne verra plus les données de cette unité (sauf si ses rôles les couvrent déjà).',
      details: [
        { label: 'Utilisateur', value: grant.userName },
        { label: this.unitTypeLabels[grant.unitType], value: grant.unitPath || grant.unitName },
      ],
      confirmLabel: 'Retirer l’accès',
    });
    if (!confirmed) return;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.deleteAccessGrant(grant.id).subscribe({
      next: () => {
        this.saving.set(false);
        this.grants.update((grants) => grants.filter((item) => item.id !== grant.id));
        this.success.set(`L’accès de ${grant.userName} à « ${grant.unitName} » a été retiré.`);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'Le retrait de l’accès a échoué.'));
      },
    });
  }

  /** « 31 déc. 2026 », ou « Sans limite ». */
  expiryLabel(grant: AccessGrant): string {
    if (!grant.expiresAt) return 'Sans limite';
    return new Date(grant.expiresAt).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  fieldInvalid(name: 'userId' | 'unitId'): boolean {
    const control = this.form.controls[name];
    return control.invalid && control.touched;
  }

  private resetForm(): void {
    this.form.reset({
      userId: '',
      unitType: 'DEPARTMENT',
      unitId: '',
      level: 'READ',
      expiresAt: '',
      note: '',
    });
    this.unitType.set('DEPARTMENT');
    this.userSearch.set('');
    this.dialogError.set('');
  }

  private openDialog(): void {
    const dialog = this.grantDialog?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
    if (this.users().length === 0 && this.units().length === 0) {
      this.api.accessGrantOptions().subscribe({
        next: (options) => {
          this.users.set(options.users);
          this.units.set(options.units);
        },
        error: () => this.dialogError.set('Impossible de charger les utilisateurs et les unités.'),
      });
    }
  }
}
