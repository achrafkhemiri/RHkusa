import { Routes } from '@angular/router';
import { authGuard, permissionGuard, sessionGuard } from './core/auth/auth.guards';
import { guestGuard } from './core/auth/guest.guard';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { LoginComponent } from './features/auth/login.component';
import { LeavesComponent } from './features/leaves/leaves.component';
import { RolesComponent } from './features/roles/roles.component';
import { EmployeesComponent } from './features/employees/employees.component';
import { CertificatesComponent } from './features/certificates/certificates.component';
import { PayrollComponent } from './features/payroll/payroll.component';
import { sectionRoute } from './features/section-tabs/section-tabs.component';

export const routes: Routes = [
  {
    path: 'login',
    component: LoginComponent,
    canActivate: [guestGuard],
  },
  sectionRoute('requests', [
    {
      label: 'Demandes de congés',
      path: 'leaves',
      permission: 'leave.read',
      component: LeavesComponent,
    },
    {
      label: "Demandes d'attestation",
      path: 'certificates',
      permission: 'certificate.read',
      component: CertificatesComponent,
    },
  ]),
  sectionRoute('administration', [
    {
      label: 'Paie',
      path: 'payroll',
      permission: 'payroll.read',
      component: PayrollComponent,
    },
    {
      label: 'Comptabilité',
      path: 'accounting',
      permission: 'accounting.read',
      loadComponent: () =>
        import('./features/accounting/accounting.component').then(
          (module) => module.AccountingComponent,
        ),
    },
    {
      label: 'Juridique',
      path: 'legal',
      permission: 'legal.read',
      loadComponent: () =>
        import('./features/legal/legal.component').then((module) => module.LegalComponent),
    },
  ]),
  sectionRoute('projects', [
    {
      label: 'Dashboard projet',
      path: 'dashboard',
      permission: 'project.read',
      loadComponent: () =>
        import('./features/projects/dashboard/project-dashboard.component').then(
          (module) => module.ProjectDashboardComponent,
        ),
    },
    {
      label: 'Liste des projets',
      path: 'list',
      permission: 'project.read',
      loadComponent: () =>
        import('./features/projects/list/project-list.component').then(
          (module) => module.ProjectListComponent,
        ),
    },
  ]),
  { path: 'leaves', redirectTo: 'requests/leaves', pathMatch: 'full' },
  { path: 'certificates', redirectTo: 'requests/certificates', pathMatch: 'full' },
  { path: 'payroll', redirectTo: 'administration/payroll', pathMatch: 'full' },
  { path: 'accounting', redirectTo: 'administration/accounting', pathMatch: 'full' },
  { path: 'legal', redirectTo: 'administration/legal', pathMatch: 'full' },
  {
    path: 'employees',
    component: EmployeesComponent,
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'employee.read' },
  },
  {
    path: 'organization',
    loadComponent: () =>
      import('./features/organization/organization.component').then(
        (module) => module.OrganizationComponent,
      ),
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'organization.read' },
  },
  {
    path: 'roles',
    component: RolesComponent,
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'role.read' },
  },
  {
    path: 'profile',
    loadComponent: () =>
      import('./features/auth/profile.component').then((module) => module.ProfileComponent),
    canActivate: [sessionGuard],
  },
  {
    path: '',
    component: DashboardComponent,
    canActivate: [authGuard],
  },
  { path: '**', redirectTo: '' },
];
