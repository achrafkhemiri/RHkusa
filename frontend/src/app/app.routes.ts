import { Routes } from '@angular/router';
import { authGuard, permissionGuard, requestsHomeGuard } from './core/auth/auth.guards';
import { guestGuard } from './core/auth/guest.guard';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { LoginComponent } from './features/auth/login.component';
import { LeavesComponent } from './features/leaves/leaves.component';
import { RolesComponent } from './features/roles/roles.component';
import { EmployeesComponent } from './features/employees/employees.component';
import { CertificatesComponent } from './features/certificates/certificates.component';
import { PayrollComponent } from './features/payroll/payroll.component';
import { RequestsComponent } from './features/requests/requests.component';

export const routes: Routes = [
  {
    path: 'login',
    component: LoginComponent,
    canActivate: [guestGuard],
  },
  {
    path: 'accounting',
    loadComponent: () =>
      import('./features/accounting/accounting.component').then(
        (module) => module.AccountingComponent,
      ),
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'accounting.read' },
  },
  {
    path: 'legal',
    loadComponent: () =>
      import('./features/legal/legal.component').then((module) => module.LegalComponent),
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'legal.read' },
  },
  {
    path: 'payroll',
    component: PayrollComponent,
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'payroll.read' },
  },
  {
    path: 'requests',
    component: RequestsComponent,
    canActivate: [authGuard],
    children: [
      {
        path: 'leaves',
        component: LeavesComponent,
        canActivate: [permissionGuard],
        data: { permission: 'leave.read' },
      },
      {
        path: 'certificates',
        component: CertificatesComponent,
        canActivate: [permissionGuard],
        data: { permission: 'certificate.read' },
      },
      {
        path: '',
        pathMatch: 'full',
        canActivate: [requestsHomeGuard],
        children: [],
      },
    ],
  },
  { path: 'leaves', redirectTo: 'requests/leaves', pathMatch: 'full' },
  { path: 'certificates', redirectTo: 'requests/certificates', pathMatch: 'full' },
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
    path: 'users',
    loadComponent: () =>
      import('./features/users/users.component').then((module) => module.UsersComponent),
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'user.read' },
  },
  {
    path: 'roles',
    component: RolesComponent,
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'role.read' },
  },
  {
    path: '',
    component: DashboardComponent,
    canActivate: [authGuard],
  },
  { path: '**', redirectTo: '' },
];
