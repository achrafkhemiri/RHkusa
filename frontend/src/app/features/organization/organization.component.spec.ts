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

  it('affiche la hiérarchie : entreprise, branche facultative, département, équipe', () => {
    expect(text('.node-company strong')).toEqual(['Kusa']);
    expect(text('.node-branch strong')).toEqual(['Sfax']);
    // « Opérations » est dans la branche, « Ressources humaines » directement sous l'entreprise.
    expect(text('.node-department strong')).toEqual(['Opérations', 'Ressources humaines']);
    expect(text('.node-team strong')).toEqual(['Paie']);
  });

  it('remplit automatiquement l’organigramme avec les employés de leur fiche', () => {
    // Lina est dans Opérations (branche Sfax), Amel dans l'équipe Paie, Sami directement dans le département RH.
    expect(text('.node-position strong')).toEqual(['Lina Ben Ali', 'Amel Trabelsi', 'Sami Gharbi']);
    expect(text('.node-position small')).toEqual([
      'Sans poste · EMP-0003',
      'Gestionnaire paie · EMP-0001',
      'Directeur RH · EMP-0002',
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

  it('crée une équipe dans un département', () => {
    component.openCreate('team', { departmentId: 'dep-rh' });
    component.entityForm.controls.name.setValue('Recrutement');
    component.saveEntity();
    const team = http.expectOne(`${BASE}/teams`);
    expect(team.request.body).toEqual({ departmentId: 'dep-rh', name: 'Recrutement' });
    team.flush({ id: 'team-recrutement', name: 'Recrutement' });
    http.expectOne(`${BASE}/org-chart`).flush(chart());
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

});
