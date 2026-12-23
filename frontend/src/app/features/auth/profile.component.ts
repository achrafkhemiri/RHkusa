import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

function passwordsMatch(group: AbstractControl): ValidationErrors | null {
  const { newPassword, confirmPassword } = group.getRawValue() as {
    newPassword: string;
    confirmPassword: string;
  };
  return newPassword === confirmPassword ? null : { mismatch: true };
}

@Component({
  selector: 'app-profile',
  imports: [ReactiveFormsModule],
  template: `
    <section class="profile-page">
      <header>
        <h1>Mon profil</h1>
        <p class="muted">Informations de votre compte et sécurité de connexion.</p>
      </header>

      @if (auth.user(); as user) {
        @if (user.mustChangePassword) {
          <p class="notice warning" role="alert">
            Pour sécuriser votre compte, vous devez remplacer le mot de passe par défaut avant de
            continuer.
          </p>
        }

        <article class="card">
          <h2>Compte</h2>
          <dl>
            <div><dt>Adresse e-mail</dt><dd>{{ user.email }}</dd></div>
            <div><dt>Poste</dt><dd>{{ user.roleNames?.join(', ') || '—' }}</dd></div>
          </dl>
        </article>

        <article class="card">
          <h2>Changer le mot de passe</h2>
          <form [formGroup]="form" (ngSubmit)="submit()">
            <label for="current-password">Mot de passe actuel</label>
            <input id="current-password" type="password" autocomplete="current-password" formControlName="currentPassword" />

            <label for="new-password">Nouveau mot de passe</label>
            <input id="new-password" type="password" autocomplete="new-password" formControlName="newPassword" />
            <small>8 caractères minimum, différent du mot de passe par défaut.</small>

            <label for="confirm-password">Confirmer le nouveau mot de passe</label>
            <input id="confirm-password" type="password" autocomplete="new-password" formControlName="confirmPassword" />
            @if (form.touched && form.hasError('mismatch')) {
              <small class="error">Les deux mots de passe ne correspondent pas.</small>
            }

            @if (error()) { <p class="notice error" role="alert">{{ error() }}</p> }
            @if (success()) { <p class="notice success" role="status">{{ success() }}</p> }

            <button type="submit" [disabled]="form.invalid || saving()">
              {{ saving() ? 'Enregistrement…' : 'Changer le mot de passe' }}
            </button>
          </form>
        </article>
      }
    </section>
  `,
  styles: `
    .profile-page { display: grid; gap: 1.1rem; max-width: 640px; }
    h1 { margin: 0; }
    h2 { font-size: 1.05rem; margin: 0 0 .8rem; }
    .muted { color: var(--text-3); margin: .25rem 0 0; }
    .card { background: var(--surface); border: 1px solid var(--accent-line); border-radius: 14px; padding: 1.2rem; }
    dl { display: grid; gap: .6rem; margin: 0; }
    dt { color: var(--text-3); font-size: .8rem; }
    dd { font-weight: 650; margin: 0; }
    form { display: grid; gap: .45rem; }
    label { font-size: .85rem; font-weight: 650; margin-top: .4rem; }
    input { border: 1px solid var(--accent-line); border-radius: 10px; font: inherit; padding: .6rem .75rem; }
    small { color: var(--text-3); }
    small.error { color: var(--danger-text); }
    button { background: var(--accent); border: 0; border-radius: 10px; color: #fff; cursor: pointer; font: inherit; font-weight: 650; margin-top: .8rem; padding: .7rem 1rem; }
    button:disabled { cursor: not-allowed; opacity: .55; }
    .notice { border-radius: 10px; margin: 0; padding: .7rem .9rem; }
    .notice.warning { background: var(--warning-soft); color: var(--warning-text); }
    .notice.error { background: var(--danger-soft); color: var(--danger-text); }
    .notice.success { background: var(--success-soft); color: var(--success-text); }
  `,
})
export class ProfileComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly saving = signal(false);
  readonly error = signal('');
  readonly success = signal('');

  readonly form = new FormGroup(
    {
      currentPassword: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
      newPassword: new FormControl('', {
        nonNullable: true,
        validators: [Validators.required, Validators.minLength(8)],
      }),
      confirmPassword: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    },
    { validators: passwordsMatch },
  );

  submit(): void {
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }

    const { currentPassword, newPassword } = this.form.getRawValue();
    const wasForced = this.auth.user()?.mustChangePassword ?? false;
    this.saving.set(true);
    this.error.set('');
    this.success.set('');
    this.auth.changePassword(currentPassword, newPassword).subscribe({
      next: () => {
        this.form.reset();
        this.saving.set(false);
        if (wasForced) {
          void this.router.navigateByUrl('/');
        } else {
          this.success.set('Votre mot de passe a été modifié.');
        }
      },
      error: (error: unknown) => {
        this.saving.set(false);
        if (error instanceof HttpErrorResponse && error.status === 401) {
          this.error.set('Le mot de passe actuel est incorrect.');
        } else if (error instanceof HttpErrorResponse && error.status === 400) {
          const message = (error.error as { message?: string | string[] } | null)?.message;
          this.error.set(
            (Array.isArray(message) ? message[0] : message) ??
              'Le nouveau mot de passe est refusé. Choisissez-en un autre.',
          );
        } else {
          this.error.set('Le changement de mot de passe a échoué. Réessayez.');
        }
      },
    });
  }
}
