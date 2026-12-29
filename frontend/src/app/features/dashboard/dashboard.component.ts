import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { LeavePlanningDialogComponent } from '../leaves/calendar/leave-planning-dialog.component';

interface ModuleLink {
  path: string;
  label: string;
  description: string;
  tone: 'accent' | 'violet' | 'teal' | 'success' | 'warning' | 'pink';
  icon: string[];
  anyOf: string[];
}

/** Modules proposés sur l'accueil : mêmes droits que la navigation. */
const MODULES: ModuleLink[] = [
  {
    path: '/employees',
    label: 'Employés',
    description: 'Fiches, contrats et comptes',
    tone: 'accent',
    icon: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
    anyOf: ['employee.read'],
  },
  {
    path: '/organization',
    label: 'Organisation',
    description: 'Entreprises, départements, équipes',
    tone: 'violet',
    icon: ['M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z', 'M10 6h4', 'M10 10h4', 'M10 14h4', 'M10 18h4'],
    anyOf: ['organization.read'],
  },
  {
    path: '/requests',
    label: 'Demandes',
    description: 'Congés et attestations',
    tone: 'teal',
    icon: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'],
    anyOf: ['leave.read', 'certificate.read', 'certificate.request'],
  },
  {
    path: '/projects',
    label: 'Projets',
    description: 'Suivi, tâches et équipes',
    tone: 'warning',
    icon: ['M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z', 'M8 10v4', 'M12 10v2', 'M16 10v6'],
    anyOf: ['project.read', 'project.self'],
  },
  {
    path: '/training',
    label: 'Formation',
    description: 'Cours, inscriptions, historique',
    tone: 'pink',
    icon: ['M22 10 12 5 2 10l10 5 10-5z', 'M6 12v5c3 3 9 3 12 0v-5'],
    anyOf: ['training.read'],
  },
  {
    path: '/administration',
    label: 'Administration',
    description: 'Paie, comptabilité, juridique',
    tone: 'success',
    icon: ['M3 6h18v12H3z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
    anyOf: ['payroll.read', 'accounting.read', 'legal.read'],
  },
  {
    path: '/roles',
    label: 'Rôles et permissions',
    description: 'Accès et habilitations',
    tone: 'accent',
    icon: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'm9 12 2 2 4-4'],
    anyOf: ['role.read'],
  },
  {
    path: '/configuration',
    label: 'Configuration',
    description: 'Référentiels et règles',
    tone: 'violet',
    icon: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M2 14h4', 'M10 8h4', 'M18 16h4'],
    anyOf: ['config.manage'],
  },
];

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, LeavePlanningDialogComponent],
  template: `
    <section class="hero">
      <div class="hero-text">
        <p class="eyebrow">{{ today }}</p>
        <h1>{{ greeting }}, {{ firstName() }}</h1>
        <p>Vous êtes connecté avec le compte {{ auth.user()?.email }}.</p>
      </div>
      @if (auth.hasPermission('leave.read')) {
        <button class="hero-action" type="button" (click)="planning.open()">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v3m8-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z" /><path d="M8 13h2m4 0h2m-8 4h2" /></svg>
          Calendrier
        </button>
      }
      <div class="hero-orb" aria-hidden="true"></div>
    </section>

    <!-- Congés, événements, projets et jours fériés ; les RH y gèrent les événements. -->
    <app-leave-planning-dialog #planning [canManage]="auth.hasPermission('leave.event.manage')" [seesAll]="auth.hasPermission('leave.all.read')" />

    <section class="welcome-card">
      <div class="stat">
        <span class="stat-icon tone-accent" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="m9 12 2 2 4-4" /></svg>
        </span>
        <div>
          <span class="card-label">Rôles attribués</span>
          <strong>{{ (auth.user()?.roleNames?.length ? auth.user()?.roleNames : auth.user()?.roles)?.join(', ') || 'Aucun rôle attribué' }}</strong>
        </div>
      </div>
      <div class="stat">
        <span class="stat-icon tone-violet" aria-hidden="true">
          <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
        </span>
        <div>
          <span class="card-label">Permissions</span>
          <strong>{{ auth.user()?.permissions?.length || 0 }} autorisation(s)</strong>
        </div>
      </div>
      <div class="stat">
        <span class="stat-icon tone-teal" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M4 4h6v8H4z" /><path d="M14 4h6v4h-6z" /><path d="M14 12h6v8h-6z" /><path d="M4 16h6v4H4z" /></svg>
        </span>
        <div>
          <span class="card-label">Modules accessibles</span>
          <strong>{{ modules().length }} module(s)</strong>
        </div>
      </div>
    </section>

    @if (auth.hasPermission('leave.request') && auth.user()?.hasEmployee) {
      <h2 class="block-title">Actions rapides</h2>
      <section class="shortcuts" aria-label="Raccourcis">
        <a class="shortcut" routerLink="/requests/leaves" [queryParams]="{ nouvelle: 1 }">
          <span class="shortcut-icon tone-accent" aria-hidden="true">
            <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M12 14v4M10 16h4" /></svg>
          </span>
          <span><strong>Demander un congé</strong><small>Votre demande est envoyée pour validation (RH / administrateur).</small></span>
          <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </a>
        @if (auth.hasPermission('certificate.request')) {
          <a class="shortcut" routerLink="/requests/certificates" [queryParams]="{ nouvelle: 1 }">
            <span class="shortcut-icon tone-violet" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M9 13h6M9 17h4" /></svg>
            </span>
            <span><strong>Demander une attestation</strong><small>Travail, stage… envoyée pour validation, puis téléchargeable en PDF.</small></span>
            <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </a>
        }
        <a class="shortcut" routerLink="/requests/absences" [queryParams]="{ nouvelle: 1 }">
          <span class="shortcut-icon tone-accent" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
          </span>
          <span><strong>Demander une absence</strong><small>Une heure, deux heures ou une demi-journée, envoyée pour validation.</small></span>
          <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </a>
        <a class="shortcut" routerLink="/requests/leaves">
          <span class="shortcut-icon tone-teal" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
          </span>
          <span><strong>Mes congés</strong><small>Soldes, suivi de vos demandes et calendrier.</small></span>
          <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
        </a>
        @if (auth.hasPermission('project.self')) {
          <a class="shortcut" routerLink="/projects/my-work">
            <span class="shortcut-icon tone-success" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>
            </span>
            <span><strong>Mes projets et tâches</strong><small>Vos projets, les tâches qui vous sont assignées et leur avancement.</small></span>
            <svg class="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          </a>
        }
      </section>
    }

    @if (modules().length) {
      <h2 class="block-title">Vos modules</h2>
      <section class="modules" aria-label="Modules">
        @for (module of modules(); track module.path) {
          <a class="module" [routerLink]="module.path">
            <span class="module-icon tone-{{ module.tone }}" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                @for (d of module.icon; track $index) {
                  <path [attr.d]="d" />
                }
              </svg>
            </span>
            <strong>{{ module.label }}</strong>
            <small>{{ module.description }}</small>
          </a>
        }
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    svg {
      fill: none;
      height: 1.2rem;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 1.8;
      width: 1.2rem;
    }
    .hero {
      background:
        radial-gradient(70% 120% at 100% 0%, color-mix(in srgb, var(--violet) 38%, transparent) 0%, transparent 60%),
        radial-gradient(60% 120% at 0% 100%, color-mix(in srgb, var(--teal) 22%, transparent) 0%, transparent 60%),
        linear-gradient(135deg, #1b1f4b 0%, #312e81 50%, #4338ca 100%);
      border-radius: var(--radius-xl);
      box-shadow: var(--shadow-md);
      color: #fff;
      overflow: hidden;
      padding: 2rem 2.25rem;
      position: relative;
    }
    .hero::after {
      background-image:
        linear-gradient(rgb(255 255 255 / 6%) 1px, transparent 1px),
        linear-gradient(90deg, rgb(255 255 255 / 6%) 1px, transparent 1px);
      background-size: 36px 36px;
      content: '';
      inset: 0;
      mask-image: linear-gradient(90deg, transparent 30%, #000 100%);
      position: absolute;
    }
    .hero {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 1.25rem;
      justify-content: space-between;
    }
    .hero-text {
      position: relative;
      z-index: 1;
    }
    .hero-action {
      align-items: center;
      backdrop-filter: blur(6px);
      background: rgb(255 255 255 / 14%);
      border: 1px solid rgb(255 255 255 / 30%);
      border-radius: 999px;
      color: #fff;
      cursor: pointer;
      display: inline-flex;
      font: inherit;
      font-size: 0.92rem;
      font-weight: 680;
      gap: 0.55rem;
      padding: 0.7rem 1.25rem;
      position: relative;
      transition: background 0.15s, transform 0.15s;
      z-index: 1;
    }
    .hero-action:hover {
      background: rgb(255 255 255 / 24%);
      transform: translateY(-1px);
    }
    .hero-action:focus-visible {
      outline: 2px solid #fff;
      outline-offset: 2px;
    }
    .hero-action svg {
      fill: none;
      height: 1.15rem;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 2;
      width: 1.15rem;
    }
    .eyebrow {
      color: #c7d2fe;
      font-size: 0.74rem;
      font-weight: 650;
      letter-spacing: 0.1em;
      margin: 0 0 0.5rem;
      text-transform: uppercase;
    }
    h1 {
      font-size: clamp(1.7rem, 2.6vw, 2.3rem);
      font-weight: 780;
      letter-spacing: -0.035em;
      margin: 0 0 0.45rem;
    }
    .hero p:last-child {
      color: #c3c9ee;
      margin: 0;
    }
    .hero-orb {
      background: radial-gradient(circle at 30% 30%, #a5b4fc, #6366f1 45%, transparent 70%);
      border-radius: 50%;
      filter: blur(2px);
      height: 14rem;
      opacity: 0.55;
      position: absolute;
      right: -3rem;
      top: -5rem;
      width: 14rem;
      animation: float 9s ease-in-out infinite;
    }
    @keyframes float {
      50% {
        transform: translate(-1rem, 1.25rem);
      }
    }
    .welcome-card {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
      margin-top: 1.25rem;
    }
    .stat {
      align-items: center;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-sm);
      display: flex;
      gap: 0.95rem;
      padding: 1.15rem 1.2rem;
    }
    .stat > div {
      display: grid;
      gap: 0.2rem;
      min-width: 0;
    }
    .card-label {
      color: var(--text-3);
      font-size: 0.78rem;
      font-weight: 550;
    }
    .stat strong {
      color: var(--text);
      font-size: 0.98rem;
      font-weight: 680;
      overflow-wrap: anywhere;
    }
    .stat-icon,
    .shortcut-icon,
    .module-icon {
      align-items: center;
      border-radius: 12px;
      display: inline-flex;
      flex: 0 0 auto;
      height: 2.7rem;
      justify-content: center;
      width: 2.7rem;
    }
    .tone-accent { background: var(--accent-soft); color: var(--accent-text); }
    .tone-violet { background: var(--violet-soft); color: var(--violet-text); }
    .tone-teal { background: var(--teal-soft); color: var(--teal-text); }
    .tone-success { background: var(--success-soft); color: var(--success-text); }
    .tone-warning { background: var(--warning-soft); color: var(--warning-text); }
    .tone-pink { background: var(--pink-soft); color: var(--pink-text); }
    .block-title {
      color: var(--text);
      font-size: 1rem;
      font-weight: 700;
      letter-spacing: -0.01em;
      margin: 2rem 0 0.9rem;
    }
    .shortcuts {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
    }
    .shortcut {
      align-items: center;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-sm);
      color: var(--text);
      display: flex;
      gap: 0.95rem;
      padding: 1.1rem 1.2rem;
      text-decoration: none;
      transition:
        border-color var(--dur) ease,
        box-shadow var(--dur) ease,
        transform var(--dur) var(--ease-out);
    }
    .shortcut:hover {
      border-color: var(--accent-line);
      box-shadow: var(--shadow-md);
      transform: translateY(-2px);
    }
    .shortcut > span:nth-child(2) {
      display: grid;
      flex: 1;
      gap: 0.2rem;
    }
    .shortcut strong {
      font-size: 0.92rem;
      font-weight: 650;
    }
    .shortcut small {
      color: var(--text-3);
      font-size: 0.78rem;
      line-height: 1.45;
    }
    .arrow {
      color: var(--text-4);
      flex: 0 0 auto;
      transition: transform var(--dur) var(--ease-out), color var(--dur);
    }
    .shortcut:hover .arrow {
      color: var(--accent);
      transform: translateX(3px);
    }
    .modules {
      display: grid;
      gap: 1rem;
      grid-template-columns: repeat(auto-fill, minmax(12.5rem, 1fr));
    }
    .module {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-sm);
      color: var(--text);
      display: grid;
      gap: 0.25rem;
      padding: 1.15rem;
      text-decoration: none;
      transition:
        border-color var(--dur) ease,
        box-shadow var(--dur) ease,
        transform var(--dur) var(--ease-out);
    }
    .module:hover {
      border-color: var(--accent-line);
      box-shadow: var(--shadow-md);
      transform: translateY(-3px);
    }
    .module-icon {
      margin-bottom: 0.7rem;
      transition: transform var(--dur) var(--ease-spring);
    }
    .module:hover .module-icon {
      transform: scale(1.08) rotate(-4deg);
    }
    .module strong {
      font-size: 0.92rem;
      font-weight: 650;
    }
    .module small {
      color: var(--text-3);
      font-size: 0.78rem;
    }
    @media (max-width: 600px) {
      .hero {
        padding: 1.5rem;
      }
    }
  `,
})
export class DashboardComponent {
  readonly auth = inject(AuthService);

  readonly today = new Date().toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  readonly greeting = new Date().getHours() >= 18 ? 'Bonsoir' : 'Bonjour';

  /** Prénom tiré de l'e-mail (prenom.nom@… → Prenom). */
  readonly firstName = computed(() => {
    const local = (this.auth.user()?.email ?? '').split('@')[0].split(/[._-]+/)[0] ?? '';
    return local ? local[0].toUpperCase() + local.slice(1) : 'bienvenue';
  });

  readonly modules = computed(() => {
    const permissions = this.auth.user()?.permissions ?? [];
    return MODULES.filter((module) => module.anyOf.some((code) => permissions.includes(code)));
  });
}
