import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_URL } from '../../../core/api';
import { AuthService } from '../../../core/auth/auth.service';
import {
  ManagedRole,
  PermissionSummary,
  PositionAccess,
} from '../../../core/users/users-api.service';
import { PositionResponsibilitiesComponent } from './position-responsibilities.component';

const URL = `${API_URL}/roles/positions`;

const PERMISSIONS: PermissionSummary[] = [
  { id: 'perm-leave-request', code: 'leave.request', description: 'Demander un congé' },
  { id: 'perm-leave-manage', code: 'leave.manage', description: 'Valider les congés' },
  { id: 'perm-employee-read', code: 'employee.read', description: null },
];

const ROLES: ManagedRole[] = [
  { id: 'role-employee', code: 'EMPLOYEE', name: 'Employé', permissions: [PERMISSIONS[0]] },
];

function position(overrides: Partial<PositionAccess>): PositionAccess {
  return {
    id: 'pos-dev',
    title: 'Développeur',
    company: { id: 'co', name: 'Kusa' },
    branch: null,
    department: { id: 'dep-tech', name: 'Technique' },
    team: { id: 'team-web', name: 'Web' },
    responsibilities: ['Développer les fonctionnalités'],
    permissions: [],
    employees: [
      { id: 'emp-1', firstName: 'Ali', lastName: 'Ben', roles: [{ code: 'EMPLOYEE', name: 'Employé' }] },
    ],
    ...overrides,
  };
}

const DIRECTOR = position({
  id: 'pos-dt',
  title: 'Directeur technique',
  team: null,
  responsibilities: ['Piloter la stratégie technique'],
  permissions: [PERMISSIONS[1]],
  employees: [
    { id: 'emp-2', firstName: 'Sara', lastName: 'Kefi', roles: [{ code: 'EMPLOYEE', name: 'Employé' }] },
  ],
});

describe('PositionResponsibilitiesComponent', () => {
  let fixture: ComponentFixture<PositionResponsibilitiesComponent>;
  let component: PositionResponsibilitiesComponent;
  let http: HttpTestingController;
  let canManage = true;

  async function setup(initialPositionId = ''): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [PositionResponsibilitiesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: { hasPermission: () => canManage } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PositionResponsibilitiesComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    fixture.componentRef.setInput('roles', ROLES);
    fixture.componentRef.setInput('permissions', PERMISSIONS);
    fixture.componentRef.setInput('initialPositionId', initialPositionId);
    fixture.detectChanges();
    http.expectOne(URL).flush([position({}), DIRECTOR]);
    await fixture.whenStable();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  beforeEach(() => {
    canManage = true;
  });

  afterEach(() => http.verify());

  it('affiche les postes avec des responsabilités séparées', async () => {
    await setup();

    expect(component.selected()?.title).toBe('Développeur');
    expect(text()).toContain('Développer les fonctionnalités');
    expect(text()).not.toContain('Piloter la stratégie technique');

    component.select('pos-dt');
    await fixture.whenStable();

    expect(text()).toContain('Piloter la stratégie technique');
    expect(component.draftPermissionIds()).toEqual(['perm-leave-manage']);
  });

  it('ouvre le poste demandé dans l’URL (?poste=)', async () => {
    await setup('pos-dt');

    expect(component.selectedId()).toBe('pos-dt');
  });

  it('marque les droits du rôle Employé comme hérités', async () => {
    await setup();

    expect(component.inheritedPermissions().get('perm-leave-request')).toBe('Employé');
    const inherited = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      'label.right.inherited input',
    );
    expect(inherited?.checked).toBeTrue();
    expect(inherited?.disabled).toBeTrue();
  });

  it('ajoute une mission et un droit puis enregistre le poste', async () => {
    await setup();

    component.newResponsibility.setValue('  Revoir   le code  ');
    component.addResponsibility();
    component.togglePermission('perm-employee-read', { target: { checked: true } } as unknown as Event);
    expect(component.hasChanges()).toBeTrue();

    component.save();
    const request = http.expectOne(`${URL}/pos-dev`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      responsibilities: ['Développer les fonctionnalités', 'Revoir le code'],
      permissionIds: ['perm-employee-read'],
    });
    request.flush(
      position({
        responsibilities: ['Développer les fonctionnalités', 'Revoir le code'],
        permissions: [PERMISSIONS[2]],
      }),
    );
    await fixture.whenStable();

    expect(component.hasChanges()).toBeFalse();
    expect(component.success()).toContain('Développeur');
  });

  it('refuse une mission en double et permet d’en retirer une', async () => {
    await setup();

    component.newResponsibility.setValue('développer les fonctionnalités');
    component.addResponsibility();
    expect(component.error()).toContain('existe déjà');
    expect(component.draftResponsibilities().length).toBe(1);

    component.removeResponsibility(0);
    expect(component.draftResponsibilities()).toEqual([]);
    expect(component.hasChanges()).toBeTrue();
  });

  it('affiche le message de l’API en cas d’erreur', async () => {
    await setup();

    component.removeResponsibility(0);
    component.save();
    http
      .expectOne(`${URL}/pos-dev`)
      .flush({ message: 'Poste introuvable.' }, { status: 404, statusText: 'Not Found' });

    expect(component.error()).toBe('Poste introuvable.');
    expect(component.saving()).toBeFalse();
  });

  it('reste en lecture seule sans role.manage', async () => {
    canManage = false;
    await setup();

    expect(text()).toContain('Lecture seule');
    expect((fixture.nativeElement as HTMLElement).querySelector('.add-mission')).toBeNull();
    component.removeResponsibility(0);
    component.save();
    http.expectNone(`${URL}/pos-dev`);
  });
});
