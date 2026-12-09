import { Component, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-dashboard',
  template: `
    <section class="page-heading">
      <p class="eyebrow">VOTRE ESPACE</p>
      <h1>Bienvenue</h1>
      <p>Vous êtes connecté avec le compte {{ auth.user()?.email }}.</p>
    </section>
    <section class="welcome-card">
      <div>
        <span class="card-label">Rôles attribués</span>
        <strong>{{ auth.user()?.roles?.join(', ') || 'Aucun rôle attribué' }}</strong>
      </div>
      <div>
        <span class="card-label">Permissions</span>
        <strong>{{ auth.user()?.permissions?.length || 0 }} autorisation(s)</strong>
      </div>
    </section>
    <p class="helper-text">
      Les fonctionnalités RH seront ajoutées progressivement dans cet espace.
    </p>
  `,
  styles: `
    .page-heading {
      margin-bottom: 1.5rem;
    }
    .eyebrow {
      color: #64708a;
      font-size: 0.72rem;
      font-weight: 700;
      letter-spacing: 0.12em;
    }
    h1 {
      color: #17213a;
      font-size: 2rem;
      margin: 0.35rem 0;
    }
    .page-heading p:last-child,
    .helper-text {
      color: #6b7488;
    }
    .welcome-card {
      background: white;
      border: 1px solid #e8ebf2;
      border-radius: 1rem;
      display: flex;
      flex-wrap: wrap;
      gap: 2rem;
      padding: 1.5rem;
    }
    .welcome-card div {
      display: grid;
      gap: 0.45rem;
    }
    .card-label {
      color: #6b7488;
      font-size: 0.82rem;
    }
    .welcome-card strong {
      color: #17213a;
    }
    .helper-text {
      margin-top: 1.25rem;
    }
  `,
})
export class DashboardComponent {
  readonly auth = inject(AuthService);
}
