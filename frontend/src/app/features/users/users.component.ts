import { Component, ElementRef, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ManagedRole, ManagedUser, UsersApiService } from '../../core/users/users-api.service';
import { AuthService } from '../../core/auth/auth.service';

type UserStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

@Component({
  selector: 'app-users',
  imports: [ReactiveFormsModule],
  templateUrl: './users.component.html',
  styleUrl: './users.component.scss',
})
export class UsersComponent implements OnInit {
  private readonly api = inject(UsersApiService);
  readonly auth = inject(AuthService);

  @ViewChild('createDialog') private createDialog?: ElementRef<HTMLDialogElement>;
  @ViewChild('editDialog') private editDialog?: ElementRef<HTMLDialogElement>;

  readonly users = signal<ManagedUser[]>([]);
  readonly roles = signal<ManagedRole[]>([]);
  readonly editingUser = signal<ManagedUser | null>(null);
  readonly createFormOpen = signal(false);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly search = signal('');
  readonly statusFilter = signal<UserStatusFilter>('ALL');
  readonly activeCount = computed(() => this.users().filter((user) => user.status === 'ACTIVE').length);
  readonly inactiveCount = computed(
    () => this.users().filter((user) => user.status === 'INACTIVE').length,
  );
  readonly filteredUsers = computed(() => {
    const query = this.search().trim().toLocaleLowerCase();
    const status = this.statusFilter();

    return this.users().filter((user) => {
      const matchesStatus = status === 'ALL' || user.status === status;
      const searchableText = [user.email, user.username, ...user.roles.flatMap((role) => [role.name, role.code])]
        .join(' ')
        .toLocaleLowerCase();
      return matchesStatus && (!query || searchableText.includes(query));
    });
  });

  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(12), Validators.maxLength(128)],
    }),
    roleIds: new FormControl<string[]>([], {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  readonly editForm = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.minLength(12), Validators.maxLength(128)],
    }),
    roleIds: new FormControl<string[]>([], { nonNullable: true }),
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.listUsers().subscribe({
      next: (users) => this.users.set(users),
      error: () => {
        this.error.set('Impossible de charger les utilisateurs. Réessayez dans un instant.');
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
    this.api.listRoles().subscribe({
      next: (roles) => this.roles.set(roles),
      error: () => this.error.set('Impossible de charger les rôles disponibles.'),
    });
  }

  openCreateDialog(): void {
    this.editingUser.set(null);
    this.createFormOpen.set(true);
    this.error.set('');
    const dialog = this.createDialog?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  closeCreateDialog(): void {
    const dialog = this.createDialog?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    } else {
      this.onCreateDialogClosed();
    }
  }

  onCreateDialogClosed(): void {
    this.createFormOpen.set(false);
    this.form.reset({ email: '', password: '', roleIds: [] });
    this.error.set('');
  }

  onCreateDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.createDialog?.nativeElement) {
      this.closeCreateDialog();
    }
  }

  toggleCreateRole(roleId: string, event: Event): void {
    this.updateRoleSelection(
      this.form.controls.roleIds,
      roleId,
      (event.target as HTMLInputElement).checked,
    );
  }

  toggleEditRole(roleId: string, event: Event): void {
    this.updateRoleSelection(
      this.editForm.controls.roleIds,
      roleId,
      (event.target as HTMLInputElement).checked,
    );
  }

  private updateRoleSelection(control: FormControl<string[]>, roleId: string, selected: boolean): void {
    const current = control.value;
    control.setValue(
      selected
        ? Array.from(new Set([...current, roleId]))
        : current.filter((id) => id !== roleId),
    );
    control.markAsDirty();
    control.markAsTouched();
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  setStatusFilter(status: UserStatusFilter): void {
    this.statusFilter.set(status);
  }

  clearFilters(): void {
    this.search.set('');
    this.statusFilter.set('ALL');
  }

  initials(email: string): string {
    const name = email.split('@')[0].trim();
    const parts = name.split(/[._-]+/).filter(Boolean);
    return (parts.length > 1 ? parts.slice(0, 2).map((part) => part[0]).join('') : name.slice(0, 2))
      .toUpperCase() || 'U';
  }

  createdOn(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('fr-FR');
  }

  createUser(): void {
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.api.createUser(this.form.getRawValue()).subscribe({
      next: () => {
        this.closeCreateDialog();
        this.load();
      },
      error: () => this.error.set('La création a échoué. Vérifiez l’adresse e-mail et les rôles.'),
      complete: () => this.saving.set(false),
    });
  }

  edit(user: ManagedUser): void {
    this.createFormOpen.set(false);
    this.editingUser.set(user);
    this.editForm.reset({
      email: user.email,
      password: '',
      roleIds: user.roles.map((role) => role.id),
    });
    this.error.set('');
    const dialog = this.editDialog?.nativeElement;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  cancelEdit(): void {
    this.closeEditDialog();
  }

  closeEditDialog(): void {
    const dialog = this.editDialog?.nativeElement;
    if (dialog?.open) {
      dialog.close();
    } else {
      this.onEditDialogClosed();
    }
  }

  onEditDialogClosed(): void {
    this.editingUser.set(null);
    this.editForm.reset({ email: '', password: '', roleIds: [] });
    this.error.set('');
  }

  onEditDialogBackdropClick(event: MouseEvent): void {
    if (event.target === this.editDialog?.nativeElement) {
      this.closeEditDialog();
    }
  }

  saveUser(): void {
    const user = this.editingUser();
    if (!user || this.editForm.invalid || this.saving()) {
      this.editForm.markAllAsTouched();
      return;
    }

    const { email, password, roleIds } = this.editForm.getRawValue();
    this.saving.set(true);
    this.error.set('');
    this.api
      .updateUser(user.id, {
        email,
        ...(password ? { password } : {}),
        roleIds,
      })
      .subscribe({
        next: () => {
          this.cancelEdit();
          this.load();
        },
        error: () => this.error.set('La modification du compte a échoué.'),
        complete: () => this.saving.set(false),
      });
  }

  deactivate(user: ManagedUser): void {
    if (!window.confirm(`Désactiver le compte ${user.email} ?`)) {
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.api.deactivateUser(user.id).subscribe({
      next: () => this.load(),
      error: () => this.error.set('La désactivation a échoué.'),
      complete: () => this.saving.set(false),
    });
  }
}
