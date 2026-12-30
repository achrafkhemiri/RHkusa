import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_URL } from '../../core/api';
import { AuthService } from '../../core/auth/auth.service';
import { OrganizationChart } from '../../core/organization/organization-api.service';
import { OrganizationComponent } from './organization.component';

const BASE = `${API_URL}/organization`;

function chart(): OrganizationChart {
  return {
    companies: [
      { id: 'co-kusa', name: 'Kusa', taxId: '1234567A/A/M/000', address: 'Tunis', phone: null },
    ],
    branches: [
      {
        id: 'br-sfax',
        name: 'Sfax',
        companyId: 'co-kusa',
        company: { id: 'co-kusa', name: 'Kusa' },
      },
    ],
    departments: [
      {
        id: 'dep-rh',
        name: 'Ressources humaines',
        companyId: 'co-kusa',
        branchId: null,
        company: { id: 'co-kusa', name: 'Kusa' },
        branch: null,
      },
      {
        id: 'dep-ops',
        name: 'Opérations',
        companyId: 'co-kusa',
        branchId: 'br-sfax',
        company: { id: 'co-kusa', name: 'Kusa' },
        branch: { id: 'br-sfax', name: 'Sfax' },
      },
    ],
    teams: [
      {
        id: 'team-paie',
        name: 'Paie',
        departmentId: 'dep-rh',
        department: { id: 'dep-rh', name: 'Ressources humaines' },
      },
    ],
    employees: [
      {
        id: 'emp-1',
        employeeNumber: 'EMP-0001',
        firstName: 'Amel',
        lastName: 'Trabelsi',
        status: 'ACTIVE',
        companyId: 'co-kusa',
        branchId: null,
        departmentId: 'dep-rh',
        teamId: 'team-paie',
        user: { roles: [{ role: { id: 'r-1', code: 'GESTIONNAIRE', name: 'Gestionnaire paie' } }] },
      },
      {
        id: 'emp-2',
        employeeNumber: 'EMP-0002',
        firstName: 'Sami',
        lastName: 'Gharbi',
        status: 'ACTIVE',
        companyId: 'co-kusa',
        branchId: null,
        departmentId: 'dep-rh',
        teamId: null,
        user: { roles: [{ role: { id: 'r-2', code: 'DRH', name: 'Directeur RH' } }] },
      },
      {
        id: 'emp-3',
        employeeNumber: 'EMP-0003',
        firstName: 'Lina',
        lastName: 'Ben Ali',
        status: 'ACTIVE',
        companyId: 'co-kusa',
        branchId: 'br-sfax',
        departmentId: 'dep-ops',
        teamId: null,
        user: null,
      },
    ],
  };
}

describe('OrganizationComponent', () => {
  let fixture: ComponentFixture<OrganizationComponent>;
  let component: OrganizationComponent;
  let http: HttpTestingController;

  beforeEach(async () => {
    localStorage.removeItem('rhkusa.org-chart.expanded');
    await TestBed.configureTestingModule({
      imports: [OrganizationComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { hasPermission: () => true, hasFullScope: () => true } },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OrganizationComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(`${BASE}/org-chart`).flush(chart());
    fixture.detectChanges();
    await fixture.whenStable();
    // Les tests suivants lisent tout l'arbre : on l'ouvre entièrement (fermé par défaut).
    component.expandAll('co-kusa');
    fixture.detectChanges();
  });

  afterEach(() => http.match(() => true));

  function text(selector: string): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(selector)).map(
      (element) => (element.textContent ?? '').trim(),
    );
  }

  it('affiche la hiérarchie : entreprise, branche facultative, département, équipe', () => {
    expect(text('.node-company strong')).toEqual(['Kusa']);
    expect(text('.node-branch strong')).toEqual(['Sfax']);
    // « Opérations » est dans la branche, « Ressources humaines » directement sous l'entreprise.
    expect(text('.node-department strong')).toEqual(['Opérations', 'Ressources humaines']);
    expect(text('.node-team strong')).toEqual(['Paie']);
  });

  it('ouvre l’arbre niveau par niveau, chaque nœud gardant son propre état', () => {
    const click = (selector: string) => {
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(`${selector} .node-toggle`)!.click();
      fixture.detectChanges();
    };
    // Au départ, tout est fermé : seule l'entreprise est visible.
    component.collapseAll();
    fixture.detectChanges();
    expect(text('.node-company strong')).toEqual(['Kusa']);
    expect(text('.node-branch strong')).toEqual([]);

    // Entreprise ouverte : branche et départements visibles, eux-mêmes fermés.
    click('.node-company');
    expect(text('.node-branch strong')).toEqual(['Sfax']);
    expect(text('.node-department strong')).toEqual(['Ressources humaines']);
    expect(text('.node-team strong')).toEqual([]);

    // Département RH ouvert : groupe « Employés sans équipe » et équipe Paie, tous deux fermés.
    click('.node-department');
    expect(text('.node-group strong')).toEqual(['Employés sans équipe 1']);
    expect(text('.node-team strong')).toEqual(['Paie']);
    expect(text('.node-position strong')).toEqual([]);

    click('.node-group');
    expect(text('.node-position strong')).toEqual(['Sami Gharbi']);
    click('.node-team');
    expect(text('.node-position strong')).toEqual(['Sami Gharbi', 'Amel Trabelsi']);

    // Fermer puis rouvrir l'entreprise : le département, son groupe et l'équipe restent ouverts.
    click('.node-company');
    click('.node-company');
    expect(text('.node-position strong')).toEqual(['Sami Gharbi', 'Amel Trabelsi']);
    expect(component.isCollapsed('branch', 'br-sfax')).toBeTrue();
  });

  it('remplit automatiquement l’organigramme avec les employés de leur fiche', () => {
    // Lina est dans Opérations (branche Sfax), Sami directement dans le département RH
    // (affiché avant les équipes), Amel dans l'équipe Paie.
    expect(text('.node-position strong')).toEqual(['Lina Ben Ali', 'Sami Gharbi', 'Amel Trabelsi']);
    expect(text('.node-position small')).toEqual([
      'Sans poste · EMP-0003',
      'Directeur RH · EMP-0002',
      'Gestionnaire paie · EMP-0001',
    ]);
    expect(component.employeesOfTeam('team-paie').map((e) => e.id)).toEqual(['emp-1']);
    expect(component.directEmployeesOf('dep-rh').map((e) => e.id)).toEqual(['emp-2']);
  });

  it('ne propose plus ni création de poste ni affectation', () => {
    const page = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(page).not.toContain('+ Poste');
    expect(page).not.toContain('Affecter');
  });

  it('n’affiche plus aucun code ni la carte « Fiche employé »', () => {
    const page = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(page).not.toContain('Fiche employé');
    expect(page).not.toContain('Code');
    expect((fixture.nativeElement as HTMLElement).querySelector('.code-chip')).toBeNull();
  });

  it('crée une entreprise avec son nom et son matricule fiscal', () => {
    component.openCreate('company');
    component.entityForm.patchValue({
      name: '  Kusa Group ',
      taxId: ' 7654321B/A/M/000 ',
      phone: '+216 70 000 000',
    });
    component.saveEntity();

    const request = http.expectOne(`${BASE}/companies`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      name: 'Kusa Group',
      taxId: '7654321B/A/M/000',
      address: null,
      phone: '+216 70 000 000',
    });
  });

  it('exige un matricule fiscal valide à la création, sans appeler l’API', () => {
    component.openCreate('company');
    component.entityForm.patchValue({ name: 'Kusa Group' });
    component.saveEntity();
    expect(component.dialogError()).toContain('matricule fiscal');

    component.entityForm.patchValue({ taxId: '12345' });
    component.saveEntity();
    expect(component.dialogError()).toContain('invalide');
    http.expectNone(`${BASE}/companies`);
  });

  it('affiche chaque entreprise sous forme de carte avec son matricule et sa taille', () => {
    expect(text('.company-card h3')).toEqual(['Kusa']);
    expect(text('.company-card .tax-chip')).toEqual(['MF 1234567A/A/M/000']);
    expect(text('.company-stats strong')).toEqual(['1', '2', '1', '3', '0']);
  });

  it('filtre les entreprises par nom ou matricule (sans accents ni casse)', () => {
    component.companySearch.set('1234567a');
    expect(component.filteredCompanyCards().length).toBe(1);
    component.companySearch.set('inconnue');
    expect(component.filteredCompanyCards().length).toBe(0);
  });

  it('crée un département directement sous l’entreprise (sans branche)', () => {
    component.openCreate('department', { companyId: 'co-kusa', branchId: null });
    component.entityForm.controls.name.setValue('Finance');
    component.saveEntity();

    expect(http.expectOne(`${BASE}/departments`).request.body).toEqual({
      companyId: 'co-kusa',
      branchId: null,
      name: 'Finance',
      managerEmployeeId: null,
    });
  });

  it('crée un département dans la branche d’où l’on a cliqué', () => {
    component.openCreate('department', { companyId: 'co-kusa', branchId: 'br-sfax' });
    expect(component.parentPath(component.entityDialogState()!)).toBe('Kusa › Sfax');
    component.entityForm.controls.name.setValue('Logistique');
    component.saveEntity();

    expect(http.expectOne(`${BASE}/departments`).request.body.branchId).toBe('br-sfax');
  });

  it('nomme à la création un chef rattaché à l’entreprise seulement', async () => {
    component.employees.update((employees) => [
      ...employees,
      {
        id: 'emp-4',
        employeeNumber: 'EMP-0004',
        firstName: 'Anis',
        lastName: 'Mejri',
        status: 'ACTIVE',
        companyId: 'co-kusa',
        branchId: null,
        departmentId: null,
        teamId: null,
      },
    ]);
    // Visible dans l'organigramme, directement sous l'entreprise.
    expect(component.directEmployeesOfCompany('co-kusa').map((e) => e.id)).toEqual(['emp-4']);

    component.openCreate('department', { companyId: 'co-kusa', branchId: null });
    const state = component.entityDialogState()!;
    const groups = component.departmentManagerGroups(state);
    expect(groups.map((group) => group.label)).toEqual([
      'Rattachés à l’entreprise seulement',
      'Dans un autre département (sera déplacé)',
    ]);
    expect(groups[0].employees.map((e) => e.id)).toEqual(['emp-4']);

    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('#entity-responsible'),
    ).not.toBeNull();

    component.entityForm.patchValue({ name: 'Achats', responsibleId: 'emp-4' });
    expect(component.managerNotice(state)).toBe(
      'Anis Mejri sera automatiquement rattaché à ce département.',
    );
    component.entityForm.controls.responsibleId.setValue('emp-2');
    expect(component.managerNotice(state)).toContain('quittera le département');

    component.entityForm.controls.responsibleId.setValue('emp-4');
    component.saveEntity();
    expect(http.expectOne(`${BASE}/departments`).request.body).toEqual({
      companyId: 'co-kusa',
      branchId: null,
      name: 'Achats',
      managerEmployeeId: 'emp-4',
      // Chef nommé : permissions fusionnées par défaut.
      leadershipPermissionMode: 'MERGE',
    });
  });

  it('ajoute un employé existant à une équipe depuis l’organigramme', () => {
    const team = component.teams().find((item) => item.id === 'team-paie')!;
    component.openAssign('team', team);
    const state = component.assignState()!;
    const proposed = component.assignGroups(state).flatMap((group) => group.employees);
    expect(proposed.some((employee) => employee.teamId === 'team-paie')).toBeFalse();
    expect(proposed.length).toBeGreaterThan(0);
    component.assignEmployeeId.set(proposed[0].id);
    component.saveAssign();
    const request = http.expectOne(`${BASE}/teams/team-paie/employees`);
    expect(request.request.body).toEqual({ employeeId: proposed[0].id });
    request.flush({});
    http.expectOne(`${BASE}/org-chart`).flush(chart());
  });

  it('nomme le chef en mode « Remplacer » : le mode choisi est envoyé', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    const state = component.entityDialogState()!;
    const proposed = component.teamLeadGroups(state).flatMap((group) => group.employees);
    component.entityForm.controls.name.setValue('Recrutement');
    component.entityForm.controls.responsibleId.setValue(proposed[0].id);
    component.onResponsibleChange();
    expect(component.entityForm.controls.leadershipMode.value).toBe('MERGE');
    component.entityForm.controls.leadershipMode.setValue('REPLACE');
    component.saveEntity();
    expect(http.expectOne(`${BASE}/teams`).request.body).toEqual(
      jasmine.objectContaining({ leadEmployeeId: proposed[0].id, leadershipPermissionMode: 'REPLACE' }),
    );
  });

  it('« Créer et ajouter un employé (chef) » : crée l’équipe sans chef puis ouvre la popup préremplie', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('Recrutement');
    component.saveEntity(true);
    const request = http.expectOne(`${BASE}/teams`);
    expect(request.request.body).toEqual({ departmentId: 'dep-rh', name: 'Recrutement', leadEmployeeId: null });
    request.flush({ id: 'team-recrutement', name: 'Recrutement', departmentId: 'dep-rh' });
    http.expectOne(`${BASE}/org-chart`).flush(chart());

    const department = component.departments().find((item) => item.id === 'dep-rh')!;
    expect(component.employeePreset()).toEqual({
      companyId: department.companyId,
      branchId: department.branchId ?? null,
      departmentId: 'dep-rh',
      teamId: 'team-recrutement',
      leadership: 'TEAM_LEAD',
    });

    component.onHeadCreated({
      id: 'emp-new',
      employeeNumber: 'EMP-0042',
      firstName: 'Lina',
      lastName: 'Gharbi',
      status: 'ACTIVE',
      account: { username: 'gharbi.lina', temporaryPassword: 'Kusa@2026' },
    });
    expect(component.createdHead()).toEqual(
      jasmine.objectContaining({
        fullName: 'Lina Gharbi',
        username: 'gharbi.lina',
        outcome: 'nommé chef de l’équipe « Recrutement »',
      }),
    );
    http.expectOne(`${BASE}/org-chart`).flush(chart());
  });

  it('fenêtre « Ajouter un employé » : crée directement un nouveau collaborateur, déjà affecté', () => {
    const team = component.teams().find((item) => item.id === 'team-paie')!;
    component.openAssign('team', team);
    component.createNewMember();
    expect(component.assignState()).toBeNull();
    expect(component.employeePreset()).toEqual({
      companyId: 'co-kusa',
      branchId: null,
      departmentId: 'dep-rh',
      teamId: 'team-paie',
    });
  });

  it('« Ajouter un employé » à l’entreprise ou à la branche : popup de création déjà rattachée', () => {
    component.addMember('company', component.companies()[0]);
    expect(component.employeePreset()).toEqual({ companyId: 'co-kusa' });
    const branch = component.branches().find((item) => item.id === 'br-sfax')!;
    component.addMember('branch', branch);
    expect(component.employeePreset()).toEqual({ companyId: 'co-kusa', branchId: 'br-sfax' });
  });

  it('bouton « Ajouter un employé (directeur) » d’une branche et d’une entreprise', () => {
    const branch = component.branches().find((item) => item.id === 'br-sfax')!;
    component.openNewHead('branch', branch);
    expect(component.employeePreset()).toEqual({
      companyId: 'co-kusa',
      branchId: 'br-sfax',
      leadership: 'BRANCH_DIRECTOR',
    });
    const company = component.companies()[0];
    component.openNewHead('company', company);
    expect(component.employeePreset()).toEqual({ companyId: 'co-kusa', leadership: 'COMPANY_DIRECTOR' });
  });

  it('nomme le directeur d’entreprise depuis la fenêtre de modification', () => {
    component.editCompany(component.companies()[0]);
    component.entityForm.controls.responsibleId.setValue('emp-2');
    component.saveEntity();
    expect(http.expectOne(`${BASE}/companies/co-kusa`).request.body).toEqual(
      jasmine.objectContaining({ directorEmployeeId: 'emp-2', leadershipPermissionMode: 'MERGE' }),
    );
  });

  it('alerte si le chef remplacé n’a pas de rôle d’origine, avec un lien vers sa fiche', () => {
    const data = chart();
    data.departments[0].managerEmployeeId = 'emp-2';
    data.employees[1].user = { roles: [] };
    component.departments.set(data.departments);
    component.employees.set(data.employees);

    component.editDepartment(data.departments[0]);
    component.entityForm.controls.responsibleId.setValue('emp-1');
    component.saveEntity();
    http.expectNone(`${BASE}/departments/dep-rh`);
    expect(component.originAlert()).toEqual({
      id: 'emp-2',
      name: 'Sami Gharbi',
      title: 'chef du département « Ressources humaines »',
    });

    // Un chef désactivé n'a plus de droits : il peut être remplacé.
    component.originAlert.set(null);
    component.employees.set(data.employees.map((item) => (item.id === 'emp-2' ? { ...item, status: 'INACTIVE' as const } : item)));
    component.saveEntity();
    expect(component.originAlert()).toBeNull();
    http.expectOne(`${BASE}/departments/dep-rh`);
    component.employees.set(data.employees);
    component.editDepartment(data.departments[0]);

    // Même contrôle avant de créer un nouveau chef depuis l'organigramme.
    component.originAlert.set(null);
    component.openNewHead('department', data.departments[0]);
    expect(component.employeePreset()).toBeNull();
    expect(component.originAlert()?.id).toBe('emp-2');
  });

  it('bouton « Ajouter un employé (chef) » d’un département : poste Chef de département', () => {
    const department = component.departments().find((item) => item.id === 'dep-rh')!;
    component.openNewHead('department', department);
    expect(component.employeePreset()).toEqual(
      jasmine.objectContaining({ departmentId: 'dep-rh', teamId: null, leadership: 'DEPARTMENT_HEAD' }),
    );
  });

  it('crée une équipe dans un département', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('Recrutement');
    component.saveEntity();
    const team = http.expectOne(`${BASE}/teams`);
    expect(team.request.body).toEqual({ departmentId: 'dep-rh', name: 'Recrutement', leadEmployeeId: null });
    team.flush({ id: 'team-recrutement', name: 'Recrutement' });
    http.expectOne(`${BASE}/org-chart`).flush(chart());
  });

  it('crée une équipe avec son chef choisi parmi les employés de l’entreprise', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    const state = component.entityDialogState()!;
    const proposed = component.teamLeadGroups(state).flatMap((group) => group.employees);
    expect(proposed.length).toBeGreaterThan(0);
    component.entityForm.controls.name.setValue('Recrutement');
    component.entityForm.controls.responsibleId.setValue(proposed[0].id);
    component.saveEntity();
    expect(http.expectOne(`${BASE}/teams`).request.body).toEqual({
      departmentId: 'dep-rh',
      name: 'Recrutement',
      leadEmployeeId: proposed[0].id,
      leadershipPermissionMode: 'MERGE',
    });
  });

  it('refuse un nom vide sans appeler l’API', () => {
    component.openCreate('branch', { companyId: 'co-kusa' });
    component.saveEntity();
    expect(component.dialogError()).toContain('Saisissez le nom');
    http.expectNone(`${BASE}/branches`);
  });

  it('signale un nom déjà utilisé dès la saisie, sans appeler l’API', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('  PAIE ');
    expect(component.nameConflict()).toBe('Une équipe porte déjà ce nom dans ce département.');
    component.saveEntity();
    expect(component.dialogError()).toBe('Une équipe porte déjà ce nom dans ce département.');
    http.expectNone(`${BASE}/teams`);

    // Le même nom reste libre dans un autre département.
    component.openCreate('team', { departmentId: 'dep-it' });
    component.entityForm.controls.name.setValue('Paie');
    expect(component.nameConflict()).toBe('');
  });

  it('affiche le message de l’API si un doublon apparaît entre-temps', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('Recrutement');
    component.saveEntity();
    http
      .expectOne(`${BASE}/teams`)
      .flush(
        { message: 'Une équipe porte déjà ce nom dans ce département.' },
        { status: 409, statusText: 'Conflict' },
      );
    expect(component.dialogError()).toBe('Une équipe porte déjà ce nom dans ce département.');
  });
});
