import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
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
      <header class="page-head">
        <h1>Mon profil</h1>
        <p class="muted">Informations de votre compte et sécurité de connexion.</p>
      </header>

      @if (auth.user(); as user) {
        @if (user.mustChangePassword) {
          <p class="notice warning" role="alert">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
            <span>
              <strong>Action requise :</strong> remplacez le mot de passe par défaut avant de continuer,
              pour sécuriser votre compte.
            </span>
          </p>
        }

        <div class="layout">
          <article class="card account">
            <div class="identity">
              <span class="avatar" aria-hidden="true">{{ initials() }}</span>
              <div class="who">
                <strong>{{ displayName() }}</strong>
                <span class="email">{{ user.email }}</span>
              </div>
            </div>

            <dl>
              <div>
                <dt>Poste</dt>
                <dd class="chips">
                  @for (role of user.roleNames ?? []; track role) { <span class="chip">{{ role }}</span> }
                  @empty { <span>—</span> }
                </dd>
              </div>
              <div>
                <dt>Sécurité</dt>
                <dd>
                  @if (user.mustChangePassword) {
                    <span class="status status-warning">Mot de passe à changer</span>
                  } @else {
                    <span class="status status-ok">Mot de passe personnel</span>
                  }
                </dd>
              </div>
            </dl>
          </article>

          <article class="card password">
            <div class="card-head">
              <span class="card-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
              </span>
              <div>
                <h2>Changer le mot de passe</h2>
                <p class="muted small">Choisissez un mot de passe que vous n’utilisez nulle part ailleurs.</p>
              </div>
            </div>

            <form [formGroup]="form" (ngSubmit)="submit()">
              <div class="field full">
                <label for="current-password">Mot de passe actuel</label>
                <div class="secret">
                  <input id="current-password" [type]="visible() ? 'text' : 'password'" autocomplete="current-password" formControlName="currentPassword" />
                </div>
              </div>

              <div class="field">
                <label for="new-password">Nouveau mot de passe</label>
                <div class="secret">
                  <input id="new-password" [type]="visible() ? 'text' : 'password'" autocomplete="new-password" formControlName="newPassword" />
                </div>
              </div>

              <div class="field">
                <label for="confirm-password">Confirmer</label>
                <div class="secret">
                  <input
                    id="confirm-password"
                    [type]="visible() ? 'text' : 'password'"
                    autocomplete="new-password"
                    formControlName="confirmPassword"
                    [class.invalid]="form.controls.confirmPassword.touched && form.hasError('mismatch')"
                  />
                </div>
              </div>

              <div class="full checks-row">
                <ul class="checks" aria-label="Règles du nouveau mot de passe">
                  @for (check of checks(); track check.label) {
                    <li [class.ok]="check.ok">
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        @if (check.ok) { <path d="m5 12 5 5 9-10" /> } @else { <circle cx="12" cy="12" r="4" /> }
                      </svg>
                      {{ check.label }}
                    </li>
                  }
                </ul>
                <label class="show">
                  <input type="checkbox" [checked]="visible()" (change)="visible.set(!visible())" />
                  Afficher
                </label>
              </div>

              @if (form.controls.confirmPassword.touched && form.hasError('mismatch')) {
                <small class="error full">Les deux mots de passe ne correspondent pas.</small>
              }
              @if (error()) { <p class="notice error full" role="alert">{{ error() }}</p> }
              @if (success()) { <p class="notice success full" role="status">{{ success() }}</p> }

              <div class="actions full">
                <button type="submit" [disabled]="form.invalid || saving()">
                  {{ saving() ? 'Enregistrement…' : 'Changer le mot de passe' }}
                </button>
              </div>
            </form>
          </article>
        </div>
      }
    </section>
  `,
  styles: `
    .profile-page { display: grid; gap: 1rem; max-width: 1040px; }
    .page-head h1 { margin: 0; }
    h2 { font-size: 1.02rem; margin: 0; }
    .muted { color: var(--text-3); margin: .25rem 0 0; }
    .muted.small { font-size: .8rem; margin-top: .15rem; }

    .notice { border-radius: 12px; margin: 0; padding: .7rem .9rem; }
    .notice.warning {
      align-items: center; background: var(--warning-soft); border: 1px solid color-mix(in srgb, var(--warning-text) 25%, transparent);
      color: var(--warning-text); display: flex; gap: .7rem;
    }
    .notice.warning svg { fill: none; flex: none; height: 1.25rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.25rem; }
    .notice.error { background: var(--danger-soft); color: var(--danger-text); }
    .notice.success { background: var(--success-soft); color: var(--success-text); }

    .layout { align-items: start; display: grid; gap: 1rem; grid-template-columns: minmax(250px, 320px) 1fr; }
    @media (max-width: 860px) { .layout { grid-template-columns: 1fr; } }

    .card { background: var(--surface); border: 1px solid var(--accent-line); border-radius: 16px; padding: 1.15rem 1.2rem; }

    .account { display: grid; gap: 1rem; }
    .identity { align-items: center; display: flex; gap: .8rem; min-width: 0; }
    .avatar {
      background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 55%, #a855f7));
      border-radius: 14px; color: #fff; display: grid; flex: none; font-weight: 750; height: 3rem; place-items: center; width: 3rem;
    }
    .who { display: grid; min-width: 0; }
    .who strong { font-size: 1rem; }
    .email { color: var(--text-3); font-size: .84rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    dl { border-top: 1px solid var(--line); display: grid; gap: .8rem; margin: 0; padding-top: .9rem; }
    dt { color: var(--text-3); font-size: .74rem; font-weight: 650; letter-spacing: .04em; margin-bottom: .3rem; text-transform: uppercase; }
    dd { margin: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: .35rem; }
    .chip { background: var(--accent-soft, color-mix(in srgb, var(--accent) 12%, transparent)); border-radius: 999px; color: var(--accent); font-size: .8rem; font-weight: 650; padding: .2rem .65rem; }
    .status { border-radius: 999px; font-size: .8rem; font-weight: 650; padding: .2rem .65rem; }
    .status-warning { background: var(--warning-soft); color: var(--warning-text); }
    .status-ok { background: var(--success-soft); color: var(--success-text); }

    .card-head { align-items: center; display: flex; gap: .75rem; margin-bottom: 1rem; }
    .card-icon { background: color-mix(in srgb, var(--accent) 12%, transparent); border-radius: 12px; color: var(--accent); display: grid; flex: none; height: 2.4rem; place-items: center; width: 2.4rem; }
    .card-icon svg { fill: none; height: 1.2rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; width: 1.2rem; }

    form { display: grid; gap: .75rem .9rem; grid-template-columns: 1fr 1fr; }
    @media (max-width: 560px) { form { grid-template-columns: 1fr; } }
    .full { grid-column: 1 / -1; }
    .field { display: grid; gap: .35rem; }
    .field label { font-size: .84rem; font-weight: 650; }
    .secret input { background: var(--surface-2, var(--surface)); border: 1px solid var(--accent-line); border-radius: 10px; box-sizing: border-box; color: var(--text); font: inherit; padding: .6rem .75rem; width: 100%; }
    .secret input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); outline: none; }
    .secret input.invalid { border-color: var(--danger-text); }

    .checks-row { align-items: center; display: flex; flex-wrap: wrap; gap: .5rem 1rem; justify-content: space-between; }
    .checks { display: flex; flex-wrap: wrap; gap: .35rem .9rem; list-style: none; margin: 0; padding: 0; }
    .checks li { align-items: center; color: var(--text-3); display: flex; font-size: .8rem; gap: .3rem; }
    .checks li.ok { color: var(--success-text); }
    .checks svg { fill: none; height: .95rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2.4; width: .95rem; }
    .show { align-items: center; color: var(--text-2, var(--text-3)); cursor: pointer; display: flex; font-size: .82rem; gap: .35rem; }
    .show input { accent-color: var(--accent); margin: 0; }
    small.error { color: var(--danger-text); }

    .actions { display: flex; justify-content: flex-end; }
    button { background: var(--accent); border: 0; border-radius: 10px; color: #fff; cursor: pointer; font: inherit; font-weight: 650; padding: .65rem 1.3rem; }
    button:disabled { cursor: not-allowed; opacity: .55; }
  `,
})
export class ProfileComponent {
  readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Affiche les mots de passe en clair. */
  readonly visible = signal(false);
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

  private readonly values = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });

  /** Initiales de l'avatar (à partir de l'e-mail : prenom.nom@ → PN). */
  readonly initials = computed(() => {
    const parts = this.localParts();
    const local = (this.auth.user()?.email ?? '?').split('@')[0];
    return (parts.length > 1 ? parts[0][0] + parts[1][0] : local.slice(0, 2)).toUpperCase();
  });

  readonly displayName = computed(() =>
    this.localParts()
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(' '),
  );

  /** Règles du nouveau mot de passe, cochées au fil de la saisie. */
  readonly checks = computed(() => {
    const { currentPassword = '', newPassword = '', confirmPassword = '' } = this.values();
    return [
      { label: '8 caractères minimum', ok: newPassword.length >= 8 },
      { label: 'Différent de l’actuel', ok: !!newPassword && newPassword !== currentPassword },
      { label: 'Confirmation identique', ok: !!newPassword && newPassword === confirmPassword },
    ];
  });

  private localParts(): string[] {
    return (this.auth.user()?.email ?? '').split('@')[0].split(/[._-]+/).filter(Boolean);
  }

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
