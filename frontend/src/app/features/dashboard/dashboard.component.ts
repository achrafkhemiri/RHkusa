import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink],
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
    @if (auth.hasPermission('leave.request') && auth.user()?.hasEmployee) {
      <section class="shortcuts" aria-label="Raccourcis">
        <a class="shortcut" routerLink="/requests/leaves" [queryParams]="{ nouvelle: 1 }">
          <span class="shortcut-icon" aria-hidden="true">＋</span>
          <span><strong>Demander un congé</strong><small>Votre demande est envoyée pour validation (RH / administrateur).</small></span>
        </a>
        @if (auth.hasPermission('certificate.request')) {
          <a class="shortcut" routerLink="/requests/certificates" [queryParams]="{ nouvelle: 1 }">
            <span class="shortcut-icon" aria-hidden="true">🗎</span>
            <span><strong>Demander une attestation</strong><small>Travail, stage… envoyée pour validation, puis téléchargeable en PDF.</small></span>
          </a>
        }
        <a class="shortcut" routerLink="/requests/leaves">
          <span class="shortcut-icon" aria-hidden="true">☰</span>
          <span><strong>Mes congés</strong><small>Soldes, suivi de vos demandes et calendrier.</small></span>
        </a>
        @if (auth.hasPermission('project.self')) {
          <a class="shortcut" routerLink="/projects/my-work">
            <span class="shortcut-icon" aria-hidden="true">✓</span>
            <span><strong>Mes projets et tâches</strong><small>Vos projets, les tâches qui vous sont assignées et leur avancement.</small></span>
          </a>
        }
      </section>
    }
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
    .shortcuts {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      margin-top: 1.25rem;
    }
    .shortcut {
      align-items: center;
      background: white;
      border: 1px solid #e8ebf2;
      border-radius: 1rem;
      color: #17213a;
      display: flex;
      gap: 0.9rem;
      padding: 1.1rem 1.25rem;
      text-decoration: none;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .shortcut:hover {
      border-color: #c9d6fa;
      box-shadow: 0 6px 18px rgba(45, 75, 179, 0.08);
    }
    .shortcut span:last-child {
      display: grid;
      gap: 0.2rem;
    }
    .shortcut small {
      color: #6b7488;
    }
    .shortcut-icon {
      align-items: center;
      background: #edf2ff;
      border-radius: 0.75rem;
      color: #2d4bb3;
      display: inline-flex;
      font-size: 1.2rem;
      height: 2.6rem;
      justify-content: center;
      width: 2.6rem;
    }
  `,
})
export class DashboardComponent {
  readonly auth = inject(AuthService);
}
