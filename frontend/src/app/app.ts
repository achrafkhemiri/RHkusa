import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from './core/auth/auth.service';
import { NotificationCenterComponent } from './features/notifications/notification-center.component';

const SIDEBAR_KEY = 'rh.sidebarCollapsed';

function readSidebarPreference(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, NotificationCenterComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);
  readonly logoutError = signal('');
  /** Barre latérale repliée (icônes seules) ; le choix est gardé d'une visite à l'autre. */
  readonly sidebarCollapsed = signal(readSidebarPreference());

  /** En-tête de la barre latérale selon le profil : super administrateur, RH ou employé. */
  readonly brand = computed(() => {
    const roles = this.auth.user()?.roles ?? [];
    if (roles.includes('ADMIN')) {
      return { mark: 'SA', title: 'Super Admin', subtitle: 'ESPACE ADMINISTRATION' };
    }
    if (roles.includes('HR_MANAGER')) {
      return { mark: 'RH', title: 'Gestion RH', subtitle: 'ESPACE RH' };
    }
    return { mark: 'ME', title: 'Mon espace', subtitle: 'ESPACE EMPLOYÉ' };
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

  logout(): void {
    this.logoutError.set('');
    this.auth.logout().subscribe({
      next: () => void this.router.navigateByUrl('/login'),
      error: () => this.logoutError.set('La déconnexion a échoué. Réessayez.'),
    });
  }
}
