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
      <section class="login-card">
        <div class="brand-mark">RH</div>
        <p class="eyebrow">ESPACE ENTREPRISE</p>
        <h1>Connexion</h1>
        <p class="intro">Connectez-vous pour accéder à votre espace RH.</p>

        <form [formGroup]="form" (ngSubmit)="submit()">
          <label for="identifier">Nom d’utilisateur ou e-mail</label>
          <input
            id="identifier"
            type="text"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            formControlName="identifier"
            placeholder="nom.prenom ou nom@entreprise.tn"
          />

          <label for="password">Mot de passe</label>
          <input
            id="password"
            type="password"
            autocomplete="current-password"
            formControlName="password"
            placeholder="Votre mot de passe"
          />

          @if (error()) {
            <p class="error-message" role="alert">{{ error() }}</p>
          }

          <button type="submit" [disabled]="form.invalid || loading()">
            {{ loading() ? 'Connexion...' : 'Se connecter' }}
          </button>
        </form>

        <p class="security-note">Accès réservé aux utilisateurs autorisés.</p>
      </section>
    </main>
  `,
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly loading = signal(false);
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
