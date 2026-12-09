import { Component, OnInit, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  ManagedRole,
  PermissionSummary,
  UsersApiService,
} from '../../core/users/users-api.service';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-roles',
  imports: [ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <p class="eyebrow">ADMINISTRATION</p>
      <h1>Rôles et permissions</h1>
      <p>Définissez les actions autorisées pour chaque rôle.</p>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }

    @if (auth.hasPermission('role.create')) {
      <section class="panel">
        <h2>Créer un rôle</h2>
        <form class="create-form" [formGroup]="createForm" (ngSubmit)="createRole()">
          <label for="role-code">Code</label>
          <input
            id="role-code"
            formControlName="code"
            placeholder="COMPTABLE"
            pattern="[A-Z][A-Z0-9_]*"
          />
          <label for="role-name">Nom affiché</label>
          <input id="role-name" formControlName="name" placeholder="Comptable" />
          <button type="submit" [disabled]="createForm.invalid || saving()">Créer</button>
        </form>
      </section>
    }

    <section class="panel">
      <h2>Configurer les permissions</h2>
      @if (roles().length === 0) {
        <p class="empty-state">Aucun rôle disponible.</p>
      } @else {
        <label for="role-select">Rôle à modifier</label>
        <select id="role-select" [value]="selectedRoleId()" (change)="selectRole($event)">
          @for (role of roles(); track role.id) {
            <option [value]="role.id">{{ role.name }} ({{ role.code }})</option>
          }
        </select>

        @if (selectedRole(); as role) {
          <div class="permission-list">
            @for (permission of permissions(); track permission.id) {
              <label class="permission-item">
                <input
                  type="checkbox"
                  [checked]="selectedPermissionIds().includes(permission.id)"
                  [disabled]="!auth.hasPermission('role.manage')"
                  (change)="togglePermission(permission.id, $event)"
                />
                <span>
                  <strong>{{ permission.code }}</strong>
                  @if (permission.description) {
                    <small>{{ permission.description }}</small>
                  }
                </span>
              </label>
            }
          </div>
          @if (auth.hasPermission('role.manage')) {
            <button type="button" (click)="savePermissions()" [disabled]="saving()">
              {{ saving() ? 'Enregistrement...' : 'Enregistrer les permissions' }}
            </button>
          }
        }
      }
    </section>
  `,
  styleUrl: './roles.component.scss',
})
export class RolesComponent implements OnInit {
  private readonly api = inject(UsersApiService);
  readonly auth = inject(AuthService);

  readonly roles = signal<ManagedRole[]>([]);
  readonly permissions = signal<PermissionSummary[]>([]);
  readonly selectedRoleId = signal('');
  readonly selectedPermissionIds = signal<string[]>([]);
  readonly saving = signal(false);
  readonly error = signal('');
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

  selectedRole(): ManagedRole | undefined {
    return this.roles().find((role) => role.id === this.selectedRoleId());
  }

  load(): void {
    this.error.set('');
    this.api.listRoles().subscribe({
      next: (roles) => {
        this.roles.set(roles);
        const selected = roles.find((role) => role.id === this.selectedRoleId()) ?? roles[0];
        this.selectRoleById(selected?.id ?? '');
      },
      error: () => this.error.set('Impossible de charger les rôles.'),
    });
    this.api.listPermissions().subscribe({
      next: (permissions) => this.permissions.set(permissions),
      error: () => this.error.set('Impossible de charger les permissions.'),
    });
  }

  selectRole(event: Event): void {
    const select = event.target as HTMLSelectElement;
    this.selectRoleById(select.value);
  }

  togglePermission(permissionId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const current = new Set(this.selectedPermissionIds());
    if (checked) {
      current.add(permissionId);
    } else {
      current.delete(permissionId);
    }
    this.selectedPermissionIds.set([...current]);
  }

  createRole(): void {
    if (this.createForm.invalid || this.saving()) {
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.api.createRole({ ...this.createForm.getRawValue(), permissionIds: [] }).subscribe({
      next: (role) => {
        this.createForm.reset({ code: '', name: '' });
        this.load();
        this.selectRoleById(role.id);
      },
      error: () => this.error.set('La création du rôle a échoué.'),
      complete: () => this.saving.set(false),
    });
  }

  savePermissions(): void {
    const roleId = this.selectedRoleId();
    if (!roleId || this.saving()) {
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.api.updateRolePermissions(roleId, this.selectedPermissionIds()).subscribe({
      next: (updatedRole) => {
        this.roles.update((roles) =>
          roles.map((role) => (role.id === updatedRole.id ? updatedRole : role)),
        );
        this.selectRoleById(updatedRole.id);
      },
      error: () => this.error.set('La mise à jour des permissions a échoué.'),
      complete: () => this.saving.set(false),
    });
  }

  private selectRoleById(id: string): void {
    this.selectedRoleId.set(id);
    const role = this.roles().find((candidate) => candidate.id === id);
    this.selectedPermissionIds.set(role?.permissions.map(({ id }) => id) ?? []);
  }
}
