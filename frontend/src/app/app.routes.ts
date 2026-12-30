import { Routes } from '@angular/router';
import { authGuard, permissionGuard, sessionGuard } from './core/auth/auth.guards';
import { guestGuard } from './core/auth/guest.guard';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { LoginComponent } from './features/auth/login.component';
import { RolesComponent } from './features/roles/roles.component';
import { EmployeesComponent } from './features/employees/employees.component';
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
      loadComponent: () =>
        import('./features/leaves/leaves.component').then((module) => module.LeavesComponent),
    },
    {
      label: "Demandes d'attestation",
      path: 'certificates',
      permission: 'certificate.request',
      loadComponent: () =>
        import('./features/certificates/certificate-requests.component').then(
          (module) => module.CertificateRequestsComponent,
        ),
    },
    {
      label: "Demandes d'absence",
      path: 'absences',
      permission: 'leave.read',
      loadComponent: () =>
        import('./features/absences/absence-requests.component').then(
          (module) => module.AbsenceRequestsComponent,
        ),
    },
    {
      label: 'Démissions',
      path: 'resignations',
      permission: 'resignation.request',
      loadComponent: () =>
        import('./features/resignations/resignations.component').then(
          (module) => module.ResignationsComponent,
        ),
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
    {
      label: 'Mes projets et tâches',
      path: 'my-work',
      permission: 'project.self',
      loadComponent: () =>
        import('./features/projects/my-work/my-project-work.component').then(
          (module) => module.MyProjectWorkComponent,
        ),
    },
  ]),
  // Formulaire de cours en pleine page (création, consultation, modification) : RH / admin.
  {
    path: 'training/course/new',
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'training.manage', mode: 'create' },
    loadComponent: () =>
      import('./features/training/course-form/course-form-page.component').then(
        (module) => module.CourseFormPageComponent,
      ),
  },
  {
    path: 'training/course/:id/edit',
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'training.manage', mode: 'edit' },
    loadComponent: () =>
      import('./features/training/course-form/course-form-page.component').then(
        (module) => module.CourseFormPageComponent,
      ),
  },
  {
    path: 'training/course/:id',
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'training.all.read', mode: 'view' },
    loadComponent: () =>
      import('./features/training/course-form/course-form-page.component').then(
        (module) => module.CourseFormPageComponent,
      ),
  },
  // Formation : onglets RH (training.manage), puis onglets employé (masqués pour les RH).
  // « Inscriptions » et « Demandes » gardent le même chemin pour tous (liens des notifications).
  sectionRoute('training', [
    {
      label: "Vue d'ensemble",
      path: 'overview',
      permission: 'training.all.read',
      loadComponent: () =>
        import('./features/training/overview/training-overview.component').then(
          (module) => module.TrainingOverviewComponent,
        ),
    },
    {
      label: 'Cours',
      path: 'courses',
      permission: 'training.all.read',
      loadComponent: () =>
        import('./features/training/courses/training-courses.component').then(
          (module) => module.TrainingCoursesComponent,
        ),
    },
    {
      label: 'Catalogue',
      path: 'catalog',
      permission: 'training.read',
      hideWhen: 'training.manage',
      loadComponent: () =>
        import('./features/training/catalog/training-catalog.component').then(
          (module) => module.TrainingCatalogComponent,
        ),
    },
    {
      label: 'Inscriptions',
      path: 'enrollments',
      permission: 'training.read',
      altLabel: { unless: 'training.all.read', label: 'Mes inscriptions' },
      loadComponent: () =>
        import('./features/training/enrollments/training-enrollments.component').then(
          (module) => module.TrainingEnrollmentsComponent,
        ),
    },
    {
      label: 'Demandes',
      path: 'requests',
      permission: 'training.read',
      altLabel: { unless: 'training.all.read', label: 'Mes demandes' },
      loadComponent: () =>
        import('./features/training/requests/training-requests.component').then(
          (module) => module.TrainingRequestsComponent,
        ),
    },
    {
      label: 'Hors catalogue',
      path: 'external',
      permission: 'training.all.read',
      loadComponent: () =>
        import('./features/training/external/training-external.component').then(
          (module) => module.TrainingExternalComponent,
        ),
    },
    {
      label: 'Historique',
      path: 'history',
      permission: 'training.all.read',
      loadComponent: () =>
        import('./features/training/history/training-history.component').then(
          (module) => module.TrainingHistoryComponent,
        ),
    },
  ]),
  // Configuration : réservée à l'administrateur (permission config.manage).
  sectionRoute('configuration', [
    {
      label: 'Données de référence',
      path: 'reference',
      permission: 'config.manage',
      loadComponent: () =>
        import('./features/configuration/reference/reference-data.component').then(
          (module) => module.ReferenceDataComponent,
        ),
    },
    {
      label: 'Congés',
      path: 'leaves',
      permission: 'config.manage',
      loadComponent: () =>
        import('./features/configuration/leaves/leave-config.component').then(
          (module) => module.LeaveConfigComponent,
        ),
    },
    {
      label: 'Plan d’horaire',
      path: 'work-schedules',
      permission: 'config.manage',
      loadComponent: () =>
        import('./features/configuration/schedules/work-schedules.component').then(
          (module) => module.WorkSchedulesComponent,
        ),
    },
    {
      label: 'Projets',
      path: 'projects',
      permission: 'config.manage',
      loadComponent: () =>
        import('./features/configuration/projects/project-rules.component').then(
          (module) => module.ProjectRulesComponent,
        ),
    },
    {
      label: 'Démissions',
      path: 'resignations',
      permission: 'config.manage',
      loadComponent: () =>
        import('./features/configuration/resignations/resignation-rules.component').then(
          (module) => module.ResignationRulesComponent,
        ),
    },
    {
      label: 'Workflows de validation',
      path: 'workflows',
      permission: 'config.manage',
      loadComponent: () =>
        import('./features/configuration/workflows/workflows.component').then(
          (module) => module.WorkflowsComponent,
        ),
    },
    {
      label: 'Fiches fonctionnelles',
      path: 'job-sheets',
      permission: 'jobsheet.read',
      loadComponent: () =>
        import('./features/configuration/job-sheets/job-sheets-config.component').then(
          (module) => module.JobSheetsConfigComponent,
        ),
    },
  ]),
  {
    path: 'job-sheets',
    canActivate: [authGuard, permissionGuard],
    data: { permission: 'jobsheet.self' },
    loadComponent: () =>
      import('./features/job-sheets/my-job-sheets.component').then((module) => module.MyJobSheetsComponent),
  },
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
