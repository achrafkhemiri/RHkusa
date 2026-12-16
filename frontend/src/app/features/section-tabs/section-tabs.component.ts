import { Component, computed, inject } from '@angular/core';
import {
  ActivatedRoute,
  ActivatedRouteSnapshot,
  CanActivateFn,
  Route,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { authGuard, permissionGuard } from '../../core/auth/auth.guards';

/** One tab of a section: its label, sub-path, required permission and page. */
export interface SectionTab {
  label: string;
  path: string;
  permission: string;
  component?: Route['component'];
  loadComponent?: Route['loadComponent'];
}

const TABS_KEY = 'sectionTabs';

function sectionTabs(route: ActivatedRouteSnapshot | null): SectionTab[] {
  return (route?.data[TABS_KEY] as SectionTab[] | undefined) ?? [];
}

/** Sends the section's own URL to the first tab the user may open. */
const firstAllowedTabGuard: CanActivateFn = (route) => {
  const permissions = inject(AuthService).user()?.permissions ?? [];
  const router = inject(Router);
  const tab = sectionTabs(route.parent).find((item) => permissions.includes(item.permission));
  return router.createUrlTree(tab ? [...urlOf(route.parent), tab.path] : ['/']);
};

function urlOf(route: ActivatedRouteSnapshot | null): string[] {
  return ['/', ...(route?.pathFromRoot.flatMap((item) => item.url.map((part) => part.path)) ?? [])];
}

/** Routes for a page with tabs on top, one child route per tab. */
export function sectionRoute(path: string, tabs: SectionTab[]): Route {
  return {
    path,
    component: SectionTabsComponent,
    canActivate: [authGuard],
    data: { [TABS_KEY]: tabs },
    children: [
      ...tabs.map(
        (tab): Route => ({
          path: tab.path,
          component: tab.component,
          loadComponent: tab.loadComponent,
          canActivate: [permissionGuard],
          data: { permission: tab.permission },
        }),
      ),
      { path: '', pathMatch: 'full', canActivate: [firstAllowedTabGuard], children: [] },
    ],
  };
}

/** Section page: the tabs the user may open, with the selected tab's page below. */
@Component({
  selector: 'app-section-tabs',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  template: `
    <nav class="section-tabs" aria-label="Onglets de la section">
      @for (tab of tabs(); track tab.path) {
        <a [routerLink]="tab.path" routerLinkActive="active" ariaCurrentWhenActive="page">
          {{ tab.label }}
        </a>
      }
    </nav>

    <router-outlet />
  `,
  styleUrl: './section-tabs.component.scss',
})
export class SectionTabsComponent {
  private readonly auth = inject(AuthService);
  private readonly allTabs = sectionTabs(inject(ActivatedRoute).snapshot);

  readonly tabs = computed(() => {
    const permissions = this.auth.user()?.permissions ?? [];
    return this.allTabs.filter((tab) => permissions.includes(tab.permission));
  });
}
