import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from './core/auth/auth.service';
import { AccountIdentityService } from './core/auth/account-identity.service';
import { ThemeService } from './core/theme/theme.service';
import { NotificationCenterComponent } from './features/notifications/notification-center.component';
import { ConfirmDialogComponent } from './shared/confirm-dialog/confirm-dialog.component';
import { ToastStackComponent } from './shared/toast/toast-stack.component';
import { FormErrorDialogComponent } from './shared/form-error/form-error-dialog.component';

const SIDEBAR_KEY = 'rh.sidebarCollapsed';

/** Nom d'un compte sans fiche (« Prénom Nom »), vide s'il n'en a pas choisi. */
function accountName(account?: { firstName: string | null; lastName: string | null } | null): string {
  return [account?.firstName, account?.lastName].filter(Boolean).join(' ');
}

function readSidebarPreference(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

/** Tracés des icônes (grille 24 × 24, trait). */
export const ICONS = {
  dashboard: ['M4 4h6v8H4z', 'M14 4h6v4h-6z', 'M14 12h6v8h-6z', 'M4 16h6v4H4z'],
  roles: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', 'm9 12 2 2 4-4'],
  organization: [
    'M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z',
    'M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2',
    'M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2',
    'M10 6h4',
    'M10 10h4',
    'M10 14h4',
    'M10 18h4',
  ],
  employees: [
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2',
    'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    'M22 21v-2a4 4 0 0 0-3-3.87',
    'M16 3.13a4 4 0 0 1 0 7.75',
  ],
  requests: [
    'M22 12h-6l-2 3h-4l-2-3H2',
    'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
  ],
  projects: [
    'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z',
    'M8 10v4',
    'M12 10v2',
    'M16 10v6',
  ],
  training: ['M22 10 12 5 2 10l10 5 10-5z', 'M6 12v5c3 3 9 3 12 0v-5'],
  jobSheets: ['M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z', 'M14 3v6h6', 'M8 13h8', 'M8 17h5'],
  administration: ['M3 6h18v12H3z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M7 12h.01', 'M17 12h.01'],
  configuration: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M2 14h4', 'M10 8h4', 'M18 16h4'],
  profile: ['M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  sun: [
    'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    'M12 2v2',
    'M12 20v2',
    'm4.93 4.93 1.41 1.41',
    'm17.66 17.66 1.41 1.41',
    'M2 12h2',
    'M20 12h2',
    'm6.34 17.66-1.41 1.41',
    'm19.07 4.93-1.41 1.41',
  ],
  moon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4'],
} as const;

export type IconName = keyof typeof ICONS;

interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  exact?: boolean;
  /** Le lien s'affiche si le compte a au moins une de ces permissions (aucune = toujours). */
  anyOf: string[];
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

const NAVIGATION: NavGroup[] = [
  {
    label: 'Pilotage',
    items: [{ path: '/', label: 'Tableau de bord', icon: 'dashboard', exact: true, anyOf: [] }],
  },
  {
    label: 'Ressources humaines',
    items: [
      { path: '/roles', label: 'Rôles et permissions', icon: 'roles', anyOf: ['role.read'] },
      { path: '/organization', label: 'Organisation', icon: 'organization', anyOf: ['organization.read'] },
      { path: '/employees', label: 'Employés', icon: 'employees', anyOf: ['employee.read'] },
      { path: '/job-sheets', label: 'Fiches fonctionnelles', icon: 'jobSheets', anyOf: ['jobsheet.self'] },
    ],
  },
  {
    label: 'Activité',
    items: [
      {
        path: '/requests',
        label: 'Gestion des demandes',
        icon: 'requests',
        anyOf: ['leave.read', 'certificate.read', 'certificate.request', 'resignation.request', 'resignation.read'],
      },
      { path: '/projects', label: 'Projets', icon: 'projects', anyOf: ['project.read', 'project.self'] },
      { path: '/training', label: 'Formation', icon: 'training', anyOf: ['training.read'] },
    ],
  },
  {
    label: 'Administration',
    items: [
      {
        path: '/administration',
        label: 'Gestion administrative et financière',
        icon: 'administration',
        anyOf: ['payroll.read', 'accounting.read', 'legal.read'],
      },
      { path: '/configuration', label: 'Configuration', icon: 'configuration', anyOf: ['config.manage', 'jobsheet.read'] },
    ],
  },
];

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, NotificationCenterComponent, ConfirmDialogComponent, ToastStackComponent, FormErrorDialogComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);
  /** Nom, photo, entreprise et logo de l'utilisateur connecté. */
  readonly account = inject(AccountIdentityService);
  readonly theme = inject(ThemeService);
  readonly icons = ICONS;
  readonly logoutError = signal('');
  /** Barre latérale repliée (icônes seules) ; le choix est gardé d'une visite à l'autre. */
  readonly sidebarCollapsed = signal(readSidebarPreference());
  /** Tiroir de navigation ouvert (petits écrans). */
  readonly mobileNavOpen = signal(false);

  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => {
        this.mobileNavOpen.set(false);
        return event.urlAfterRedirects;
      }),
    ),
    { initialValue: this.router.url },
  );

  /** Groupes de navigation visibles pour ce compte (un groupe vide est masqué). */
  readonly navigation = computed(() => {
    const permissions = this.auth.user()?.permissions ?? [];
    return NAVIGATION.map((group) => ({
      label: group.label,
      items: group.items.filter(
        (item) => item.anyOf.length === 0 || item.anyOf.some((code) => permissions.includes(code)),
      ),
    })).filter((group) => group.items.length > 0);
  });

  /** Rubrique de la page affichée, pour le fil d'Ariane de l'en-tête. */
  readonly currentSection = computed(() => {
    const segment = '/' + ((this.currentUrl() ?? '/').split(/[?#]/)[0].split('/')[1] ?? '');
    if (segment === '/profile') return 'Mon profil';
    const item = NAVIGATION.flatMap((group) => group.items).find((entry) => entry.path === segment);
    return item?.label ?? 'Tableau de bord';
  });

  /** En-tête de la barre latérale selon le profil : super administrateur, RH ou employé. */
  readonly brand = computed(() => {
    const roles = this.auth.user()?.roles ?? [];
    const space = roles.includes('ADMIN')
      ? { mark: 'SA', title: 'Super Admin', subtitle: 'Espace administration' }
      : roles.includes('HR_MANAGER')
        ? { mark: 'RH', title: 'Gestion RH', subtitle: 'Espace RH' }
        : { mark: 'ME', title: 'Mon espace', subtitle: 'Espace employé' };
    // Employé rattaché à une entreprise : son nom (et son logo) à la place du titre de l'espace.
    const company = this.account.identity()?.company;
    return company ? { ...space, mark: this.initialsOf(company.name), title: company.name } : space;
  });

  private initialsOf(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2)).toUpperCase();
  }

  /** Initiales affichées dans l'avatar (à partir de l'e-mail : prenom.nom@ → PN). */
  readonly initials = computed(() => {
    const employee = this.account.identity()?.employee;
    if (employee) return (employee.firstName.charAt(0) + employee.lastName.charAt(0)).toUpperCase();
    const named = accountName(this.account.identity()?.account);
    if (named) return named.split(' ').slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase();
    const local = (this.auth.user()?.email ?? '?').split('@')[0];
    const parts = local.split(/[._-]+/).filter(Boolean);
    const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : local.slice(0, 2);
    return letters.toUpperCase();
  });

  readonly displayName = computed(() => {
    const employee = this.account.identity()?.employee;
    if (employee) return `${employee.firstName} ${employee.lastName}`;
    const named = accountName(this.account.identity()?.account);
    if (named) return named;
    const local = (this.auth.user()?.email ?? '').split('@')[0];
    return local
      .split(/[._-]+/)
      .filter(Boolean)
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(' ');
  });

  hasPermission(permission: string): boolean {
    return this.auth.user()?.permissions.includes(permission) ?? false;
  }

  toggleSidebar(): void {
    const collapsed = !this.sidebarCollapsed();
    this.sidebarCollapsed.set(collapsed);
    try {
      globalThis.localStorage?.setItem(SIDEBAR_KEY, collapsed ? '1' : '0');
    } catch {
      // Stockage indisponible (navigation privée…) : le choix vaut pour cette page.
    }
  }

  toggleMobileNav(): void {
    this.mobileNavOpen.update((open) => !open);
  }

  logout(): void {
    this.logoutError.set('');
    this.auth.logout().subscribe({
      next: () => void this.router.navigateByUrl('/login'),
      error: () => this.logoutError.set('La déconnexion a échoué. Réessayez.'),
    });
  }
}
