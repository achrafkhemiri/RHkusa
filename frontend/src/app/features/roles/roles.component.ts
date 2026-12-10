import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  ManagedRole,
  PermissionSummary,
  UsersApiService,
} from '../../core/users/users-api.service';
import { AuthService } from '../../core/auth/auth.service';

interface PermissionGroup {
  key: string;
  label: string;
  permissions: PermissionSummary[];
}

@Component({
  selector: 'app-roles',
  imports: [ReactiveFormsModule],
  templateUrl: './roles.component.html',
  styleUrl: './roles.component.scss',
})
export class RolesComponent implements OnInit {
  private readonly api = inject(UsersApiService);
  readonly auth = inject(AuthService);

  @ViewChild('createDialog') private createDialog?: ElementRef<HTMLDialogElement>;

  readonly roles = signal<ManagedRole[]>([]);
  readonly permissions = signal<PermissionSummary[]>([]);
  readonly selectedRoleId = signal('');
  readonly selectedPermissionIds = signal<string[]>([]);
  readonly savedPermissionIds = signal<string[]>([]);
  readonly permissionSearch = signal('');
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
  readonly permissionGroups = computed<PermissionGroup[]>(() => {
    const query = this.permissionSearch().trim().toLocaleLowerCase();
    const groups = new Map<string, PermissionSummary[]>();

    for (const permission of this.permissions()) {
      const searchableText = `${permission.code} ${permission.description ?? ''}`.toLocaleLowerCase();
      if (query && !searchableText.includes(query)) continue;

      const key = permission.code.split('.')[0] || 'other';
      const group = groups.get(key) ?? [];
      group.push(permission);
      groups.set(key, group);
    }

    return [...groups.entries()]
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([key, permissions]) => ({
        key,
        label: this.permissionCategoryLabel(key),
        permissions: permissions.sort((first, second) => first.code.localeCompare(second.code)),
      }));
  });

  readonly createForm = new FormGroup({
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[A-Z][A-Z0-9_]*$/)],
    }),
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
  });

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
    this.createForm.reset({ code: '', name: '' });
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
    this.createForm.reset({ code: '', name: '' });
    this.error.set('');
  }

  onCreateDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.createDialog?.nativeElement) this.closeCreateDialog();
  }

  selectRole(event: Event): void {
    this.selectRoleById((event.target as HTMLSelectElement).value);
    this.success.set('');
  }

  onPermissionSearch(event: Event): void {
    this.permissionSearch.set((event.target as HTMLInputElement).value);
  }

  togglePermission(permissionId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = new Set(this.selectedPermissionIds());
    if (checked) current.add(permissionId);
    else current.delete(permissionId);
    this.selectedPermissionIds.set([...current]);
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
        this.success.set(`Le rôle « ${role.name} » a été créé. Configurez ses permissions ci-dessous.`);
        this.load();
        this.selectRoleById(role.id);
      },
      error: () => this.error.set('La création du rôle a échoué. Vérifiez le code et réessayez.'),
      complete: () => this.saving.set(false),
    });
  }

  savePermissions(): void {
    const roleId = this.selectedRoleId();
    if (!roleId || this.saving() || !this.hasPermissionChanges()) return;

    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.api.updateRolePermissions(roleId, this.selectedPermissionIds()).subscribe({
      next: (updatedRole) => {
        this.roles.update((roles) =>
          roles.map((role) => (role.id === updatedRole.id ? updatedRole : role)),
        );
        this.selectRoleById(updatedRole.id);
        this.success.set(`Les permissions de « ${updatedRole.name} » ont été mises à jour.`);
      },
      error: () => this.error.set('La mise à jour des permissions a échoué. Réessayez.'),
      complete: () => this.saving.set(false),
    });
  }

  permissionCategoryLabel(key: string): string {
    const labels: Record<string, string> = {
      accounting: 'Comptabilité',
      certificate: 'Attestations',
      certificates: 'Attestations',
      employee: 'Employés',
      employees: 'Employés',
      leave: 'Congés',
      leaves: 'Congés',
      organization: 'Organisation',
      payroll: 'Paie',
      role: 'Rôles',
      roles: 'Rôles',
      user: 'Utilisateurs',
      users: 'Utilisateurs',
    };
    return labels[key.toLocaleLowerCase()] ?? key.replace(/[_-]+/g, ' ');
  }

  private selectRoleById(id: string): void {
    this.selectedRoleId.set(id);
    const role = this.roles().find((candidate) => candidate.id === id);
    const permissionIds = role?.permissions.map(({ id }) => id) ?? [];
    this.selectedPermissionIds.set(permissionIds);
    this.savedPermissionIds.set(permissionIds);
  }
}
