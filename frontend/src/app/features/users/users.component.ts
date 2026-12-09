import { Component, OnInit, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ManagedRole, ManagedUser, UsersApiService } from '../../core/users/users-api.service';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-users',
  imports: [ReactiveFormsModule],
  template: `
    <section class="page-heading">
      <div>
        <p class="eyebrow">ADMINISTRATION</p>
        <h1>Utilisateurs</h1>
        <p>Créez les comptes et attribuez leurs rôles.</p>
      </div>
    </section>

    @if (error()) {
      <p class="notice error" role="alert">{{ error() }}</p>
    }

    @if (auth.hasPermission('user.create')) {
      <section class="panel">
        <h2>Créer un compte</h2>
        <form [formGroup]="form" (ngSubmit)="createUser()">
          <label for="new-email">E-mail</label>
          <input id="new-email" type="email" formControlName="email" autocomplete="off" />

          <label for="new-password">Mot de passe temporaire</label>
          <input
            id="new-password"
            type="password"
            formControlName="password"
            autocomplete="new-password"
            minlength="12"
          />
          <small>Au moins 12 caractères. Communiquez-le à l’employé de façon sécurisée.</small>

          <label for="new-roles">Rôles</label>
          <select id="new-roles" formControlName="roleIds" multiple size="3">
            @for (role of roles(); track role.id) {
              <option [value]="role.id">{{ role.name }} ({{ role.code }})</option>
            }
          </select>

          <button type="submit" [disabled]="form.invalid || saving()">
            {{ saving() ? 'Création...' : 'Créer le compte' }}
          </button>
        </form>
      </section>
    }

    @if (editingUser(); as user) {
      <section class="panel">
        <div class="section-title">
          <div>
            <h2>Modifier {{ user.email }}</h2>
            <p>Le mot de passe est facultatif; laissez-le vide pour le conserver.</p>
          </div>
          <button class="secondary" type="button" (click)="cancelEdit()">Annuler</button>
        </div>
        <form [formGroup]="editForm" (ngSubmit)="saveUser()">
          <label for="edit-email">E-mail</label>
          <input id="edit-email" type="email" formControlName="email" autocomplete="off" />
          <label for="edit-password">Nouveau mot de passe</label>
          <input
            id="edit-password"
            type="password"
            formControlName="password"
            autocomplete="new-password"
            placeholder="Laisser vide pour ne pas le modifier"
          />
          <label for="edit-roles">Rôles</label>
          <select id="edit-roles" formControlName="roleIds" multiple size="3">
            @for (role of roles(); track role.id) {
              <option [value]="role.id">{{ role.name }} ({{ role.code }})</option>
            }
          </select>
          <button type="submit" [disabled]="editForm.invalid || saving()">
            {{ saving() ? 'Enregistrement...' : 'Enregistrer' }}
          </button>
        </form>
      </section>
    }

    <section class="panel">
      <div class="section-title">
        <div>
          <h2>Comptes existants</h2>
          <p>Les comptes désactivés ne peuvent plus se connecter.</p>
        </div>
        <button class="secondary" type="button" (click)="load()">Actualiser</button>
      </div>

      @if (loading()) {
        <p class="empty-state">Chargement des utilisateurs...</p>
      } @else if (users().length === 0) {
        <p class="empty-state">Aucun utilisateur pour le moment.</p>
      } @else {
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>E-mail</th>
                <th>Rôles</th>
                <th>Statut</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              @for (user of users(); track user.id) {
                <tr>
                  <td>{{ user.email }}</td>
                  <td>{{ roleNames(user) }}</td>
                  <td>
                    <span class="status" [class.inactive]="user.status === 'INACTIVE'">
                      {{ user.status === 'ACTIVE' ? 'Actif' : 'Désactivé' }}
                    </span>
                  </td>
                  <td>
                    @if (auth.hasPermission('user.update')) {
                      <button class="secondary action-button" type="button" (click)="edit(user)">
                        Modifier
                      </button>
                    }
                    @if (user.status === 'ACTIVE') {
                      @if (auth.hasPermission('user.deactivate')) {
                        <button
                          class="danger action-button"
                          type="button"
                          (click)="deactivate(user)"
                          [disabled]="saving()"
                        >
                          Désactiver
                        </button>
                      }
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
  styleUrl: './users.component.scss',
})
export class UsersComponent implements OnInit {
  private readonly api = inject(UsersApiService);
  readonly auth = inject(AuthService);

  readonly users = signal<ManagedUser[]>([]);
  readonly roles = signal<ManagedRole[]>([]);
  readonly editingUser = signal<ManagedUser | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(12)],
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
      error: () => this.error.set('Impossible de charger les utilisateurs.'),
      complete: () => this.loading.set(false),
    });
    this.api.listRoles().subscribe({
      next: (roles) => this.roles.set(roles),
      error: () => this.error.set('Impossible de charger les rôles.'),
    });
  }

  createUser(): void {
    if (this.form.invalid || this.saving()) {
      return;
    }

    this.saving.set(true);
    this.error.set('');
    this.api.createUser(this.form.getRawValue()).subscribe({
      next: () => {
        this.form.reset({ email: '', password: '', roleIds: [] });
        this.load();
      },
      error: () => this.error.set('La création a échoué. Vérifiez l’e-mail et les rôles.'),
      complete: () => this.saving.set(false),
    });
  }

  edit(user: ManagedUser): void {
    this.editingUser.set(user);
    this.editForm.reset({
      email: user.email,
      password: '',
      roleIds: user.roles.map((role) => role.id),
    });
  }

  cancelEdit(): void {
    this.editingUser.set(null);
    this.editForm.reset({ email: '', password: '', roleIds: [] });
  }

  saveUser(): void {
    const user = this.editingUser();
    if (!user || this.editForm.invalid || this.saving()) {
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

  roleNames(user: ManagedUser): string {
    return user.roles.map((role) => role.code).join(', ') || 'Aucun rôle';
  }
}
