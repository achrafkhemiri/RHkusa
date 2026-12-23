import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule],
  template: `
    <main class="login-page">
      <aside class="login-showcase" aria-hidden="true">
        <div class="showcase-brand">
          <span class="brand-mark">RH</span>
          <span>Gestion RH<small>Espace entreprise</small></span>
        </div>

        <div class="showcase-copy">
          <h2>Pilotez vos équipes, simplement.</h2>
          <p>Collaborateurs, organisation, congés, attestations, projets et paie réunis dans un seul espace.</p>
        </div>

        <ul class="showcase-features">
          <li><span class="feature-icon">✓</span>Demandes et validations en temps réel</li>
          <li><span class="feature-icon">✓</span>Soldes de congés calculés automatiquement</li>
          <li><span class="feature-icon">✓</span>Rôles et permissions sur mesure</li>
        </ul>

        <div class="showcase-modules">
          <span>Employés</span>
          <span>Organisation</span>
          <span>Congés</span>
          <span>Attestations</span>
          <span>Projets</span>
          <span>Formation</span>
          <span>Paie</span>
          <span>Comptabilité</span>
        </div>
      </aside>

      <section class="login-panel">
        <div class="login-card">
          <div class="brand-mark mobile-mark">RH</div>
          <p class="eyebrow">Espace entreprise</p>
          <h1>Bon retour 👋</h1>
          <p class="intro">Connectez-vous pour accéder à votre espace RH.</p>

          <form [formGroup]="form" (ngSubmit)="submit()">
            <label for="identifier">Nom d’utilisateur ou e-mail</label>
            <div class="input-wrap">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
              <input
                id="identifier"
                type="text"
                autocomplete="username"
                autocapitalize="none"
                spellcheck="false"
                formControlName="identifier"
                placeholder="nom.prenom ou nom@entreprise.tn"
              />
            </div>

            <label for="password">Mot de passe</label>
            <div class="input-wrap">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
              <input
                id="password"
                [type]="showPassword() ? 'text' : 'password'"
                autocomplete="current-password"
                formControlName="password"
                placeholder="Votre mot de passe"
              />
              <button
                class="reveal"
                type="button"
                (click)="showPassword.set(!showPassword())"
                [attr.aria-label]="showPassword() ? 'Masquer le mot de passe' : 'Afficher le mot de passe'"
                [attr.aria-pressed]="showPassword()"
              >
                {{ showPassword() ? 'Masquer' : 'Afficher' }}
              </button>
            </div>

            @if (error()) {
              <p class="error-message" role="alert">{{ error() }}</p>
            }

            <button class="submit" type="submit" [disabled]="form.invalid || loading()">
              @if (loading()) {
                <span class="spinner" aria-hidden="true"></span>
              }
              {{ loading() ? 'Connexion...' : 'Se connecter' }}
            </button>
          </form>

          <p class="security-note">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>
            Accès réservé aux utilisateurs autorisés.
          </p>
        </div>
      </section>
    </main>
  `,
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly loading = signal(false);
  readonly showPassword = signal(false);
  readonly error = signal('');
  readonly form = new FormGroup({
    identifier: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required],
    }),
  });

  submit(): void {
    if (this.form.invalid || this.loading()) {
      return;
    }

    this.error.set('');
    this.loading.set(true);
    this.auth.login({
      ...this.form.getRawValue(),
      identifier: this.form.getRawValue().identifier.trim(),
    }).subscribe({
      next: () => void this.router.navigateByUrl('/'),
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status === 0) {
          this.error.set('Impossible de joindre le serveur. Vérifiez que le backend est démarré.');
        } else if (error instanceof HttpErrorResponse && error.status >= 500) {
          this.error.set('Le serveur rencontre un problème. Réessayez dans un instant.');
        } else if (error instanceof HttpErrorResponse && error.status === 401) {
          this.error.set('Identifiant ou mot de passe incorrect.');
        } else {
          this.error.set('La connexion a échoué. Vérifiez vos informations et réessayez.');
        }
        this.loading.set(false);
      },
      complete: () => this.loading.set(false),
    });
  }
}
