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
  /** Hides the tab from users holding this permission (e.g. the employee tabs for HR). */
  hideWhen?: string;
  /** Label shown instead of `label` to users without `permission` of `altLabel`. */
  altLabel?: { unless: string; label: string };
  component?: Route['component'];
  loadComponent?: Route['loadComponent'];
}

const TABS_KEY = 'sectionTabs';

function sectionTabs(route: ActivatedRouteSnapshot | null): SectionTab[] {
  return (route?.data[TABS_KEY] as SectionTab[] | undefined) ?? [];
}

/** The tabs shown to a user with these permissions. */
export function visibleTabs(tabs: SectionTab[], permissions: string[]): SectionTab[] {
  return tabs.filter(
    (tab) => permissions.includes(tab.permission) && !(tab.hideWhen && permissions.includes(tab.hideWhen)),
  );
}

export function tabLabel(tab: SectionTab, permissions: string[]): string {
  return tab.altLabel && !permissions.includes(tab.altLabel.unless) ? tab.altLabel.label : tab.label;
}

/** Sends the section's own URL to the first tab the user may open. */
const firstAllowedTabGuard: CanActivateFn = (route) => {
  const permissions = inject(AuthService).user()?.permissions ?? [];
  const router = inject(Router);
  const tab = visibleTabs(sectionTabs(route.parent), permissions)[0];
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
          {{ label(tab) }}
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

  private readonly permissions = computed(() => this.auth.user()?.permissions ?? []);

  readonly tabs = computed(() => visibleTabs(this.allTabs, this.permissions()));

  label(tab: SectionTab): string {
    return tabLabel(tab, this.permissions());
  }
}
