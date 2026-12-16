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
    companies: [{ id: 'co-kusa', name: 'Kusa', address: 'Tunis', phone: null }],
    branches: [
      { id: 'br-sfax', name: 'Sfax', companyId: 'co-kusa', company: { id: 'co-kusa', name: 'Kusa' } },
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
    teams: [{ id: 'team-paie', name: 'Paie', departmentId: 'dep-rh', department: { id: 'dep-rh', name: 'Ressources humaines' } }],
    positions: [
      {
        id: 'pos-gestionnaire',
        title: 'Gestionnaire paie',
        departmentId: 'dep-rh',
        teamId: 'team-paie',
        department: { id: 'dep-rh', name: 'Ressources humaines' },
        team: { id: 'team-paie', name: 'Paie' },
        employees: [{ id: 'emp-1', firstName: 'Amel', lastName: 'Trabelsi' }],
      },
      {
        id: 'pos-drh',
        title: 'Directeur RH',
        departmentId: 'dep-rh',
        teamId: null,
        department: { id: 'dep-rh', name: 'Ressources humaines' },
        team: null,
        employees: [],
      },
    ],
    employees: [
      {
        id: 'emp-1',
        employeeNumber: 'EMP-0001',
        firstName: 'Amel',
        lastName: 'Trabelsi',
        status: 'ACTIVE',
        branchId: null,
        positionId: 'pos-gestionnaire',
        position: {
          id: 'pos-gestionnaire',
          title: 'Gestionnaire paie',
          departmentId: 'dep-rh',
          teamId: 'team-paie',
          department: { id: 'dep-rh', name: 'Ressources humaines' },
          team: { id: 'team-paie', name: 'Paie' },
        },
        departments: [{ isPrimary: true, department: { id: 'dep-rh', name: 'Ressources humaines' } }],
      },
      {
        id: 'emp-2',
        employeeNumber: 'EMP-0002',
        firstName: 'Sami',
        lastName: 'Gharbi',
        status: 'ACTIVE',
        branchId: null,
        positionId: null,
        position: null,
        departments: [],
      },
    ],
  };
}

describe('OrganizationComponent', () => {
  let fixture: ComponentFixture<OrganizationComponent>;
  let component: OrganizationComponent;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OrganizationComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { hasPermission: () => true } },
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
  });

  afterEach(() => http.match(() => true));

  function text(selector: string): string[] {
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(selector)).map(
      (element) => (element.textContent ?? '').trim(),
    );
  }

  it('affiche la hiérarchie : entreprise, branche facultative, département, équipe, poste', () => {
    expect(text('.node-company strong')).toEqual(['Kusa']);
    expect(text('.node-branch strong')).toEqual(['Sfax']);
    // « Opérations » est dans la branche, « Ressources humaines » directement sous l'entreprise.
    expect(text('.node-department strong')).toEqual(['Opérations', 'Ressources humaines']);
    expect(text('.node-team strong')).toEqual(['Paie']);
    expect(text('.node-position strong')).toEqual(['Gestionnaire paie', 'Directeur RH']);
    expect(text('.node-position .occupied')).toEqual(['Amel Trabelsi']);
    expect(text('.node-position .vacant')).toEqual(['Poste vacant']);
  });

  it('n’affiche plus aucun code ni la carte « Fiche employé »', () => {
    const page = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(page).not.toContain('Fiche employé');
    expect(page).not.toContain('Code');
    expect((fixture.nativeElement as HTMLElement).querySelector('.code-chip')).toBeNull();
  });

  it('crée une entreprise avec son nom (sans code)', () => {
    component.openCreate('company');
    component.entityForm.patchValue({ name: '  Kusa Group ', phone: '+216 70 000 000' });
    component.saveEntity();

    const request = http.expectOne(`${BASE}/companies`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ name: 'Kusa Group', address: null, phone: '+216 70 000 000' });
  });

  it('crée un département directement sous l’entreprise (sans branche)', () => {
    component.openCreate('department', { companyId: 'co-kusa', branchId: null });
    component.entityForm.controls.name.setValue('Finance');
    component.saveEntity();

    expect(http.expectOne(`${BASE}/departments`).request.body).toEqual({
      companyId: 'co-kusa',
      branchId: null,
      name: 'Finance',
    });
  });

  it('crée un département dans la branche d’où l’on a cliqué', () => {
    component.openCreate('department', { companyId: 'co-kusa', branchId: 'br-sfax' });
    expect(component.parentPath(component.entityDialogState()!)).toBe('Kusa › Sfax');
    component.entityForm.controls.name.setValue('Logistique');
    component.saveEntity();

    expect(http.expectOne(`${BASE}/departments`).request.body.branchId).toBe('br-sfax');
  });

  it('crée une équipe puis un poste dans cette équipe', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('Recrutement');
    component.saveEntity();
    const team = http.expectOne(`${BASE}/teams`);
    expect(team.request.body).toEqual({ departmentId: 'dep-rh', name: 'Recrutement' });
    team.flush({ id: 'team-recrutement', name: 'Recrutement' });
    http.expectOne(`${BASE}/org-chart`).flush(chart());

    component.openCreate('position', { departmentId: 'dep-rh', teamId: 'team-paie' });
    expect(component.parentPath(component.entityDialogState()!)).toBe('Kusa › Ressources humaines › Paie');
    component.entityForm.controls.name.setValue('Assistant paie');
    component.saveEntity();
    expect(http.expectOne(`${BASE}/positions`).request.body).toEqual({
      departmentId: 'dep-rh',
      teamId: 'team-paie',
      parentPositionId: null,
      title: 'Assistant paie',
    });
  });

  it('refuse un nom vide sans appeler l’API', () => {
    component.openCreate('branch', { companyId: 'co-kusa' });
    component.saveEntity();
    expect(component.dialogError()).toContain('Saisissez le nom');
    http.expectNone(`${BASE}/branches`);
  });

  it('affiche le message de l’API en cas de doublon', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('paie');
    component.saveEntity();
    http
      .expectOne(`${BASE}/teams`)
      .flush(
        { message: 'Une équipe porte déjà ce nom dans ce département.' },
        { status: 409, statusText: 'Conflict' },
      );
    expect(component.dialogError()).toBe('Une équipe porte déjà ce nom dans ce département.');
  });

  it('affecte un poste existant à un employé', () => {
    component.openAssign({ employee: component.employees()[1] });
    component.assignForm.controls.positionId.setValue('pos-drh');
    expect(component.assignmentPreview()).toContain('Ressources humaines');
    component.saveAssignment();

    const request = http.expectOne(`${BASE}/employees/emp-2/position`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ positionId: 'pos-drh' });
  });

  it('crée un nouveau poste puis l’affecte', () => {
    component.openAssign({ employee: component.employees()[1] });
    component.setAssignMode('new');
    component.assignForm.patchValue({ departmentId: 'dep-ops', title: 'Chef de quai' });
    component.saveAssignment();

    const create = http.expectOne(`${BASE}/positions`);
    expect(create.request.body).toEqual({ departmentId: 'dep-ops', teamId: null, title: 'Chef de quai' });
    create.flush({ id: 'pos-new', title: 'Chef de quai' });

    const assign = http.expectOne(`${BASE}/employees/emp-2/position`);
    expect(assign.request.body).toEqual({ positionId: 'pos-new' });
  });

  it('depuis un poste de l’arbre, le poste est déjà choisi', () => {
    component.openAssign({ position: component.positions()[1] });
    expect(component.assignForm.controls.positionId.value).toBe('pos-drh');
    component.saveAssignment();
    expect(component.dialogError()).toBe('Choisissez l’employé.');
  });
});
