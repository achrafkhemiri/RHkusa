import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

interface RequestTab {
  label: string;
  path: string;
  permission: string;
}

const REQUEST_TABS: RequestTab[] = [
  { label: 'Demandes de congés', path: 'leaves', permission: 'leave.read' },
  { label: "Demandes d'attestation", path: 'certificates', permission: 'certificate.read' },
];

/** "Gestion des demandes": tabs for leave and certificate requests above the selected page. */
@Component({
  selector: 'app-requests',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  templateUrl: './requests.component.html',
  styleUrl: './requests.component.scss',
})
export class RequestsComponent {
  private readonly auth = inject(AuthService);

  readonly tabs = computed(() => {
    const permissions = this.auth.user()?.permissions ?? [];
    return REQUEST_TABS.filter((tab) => permissions.includes(tab.permission));
  });
}
