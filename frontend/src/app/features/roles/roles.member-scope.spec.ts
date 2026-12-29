import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_URL } from '../../core/api';
import { ManagedRole, PermissionSummary, RoleMember } from '../../core/roles/roles-api.service';
import { RolesComponent } from './roles.component';

const role: ManagedRole = {
  id: 'r1',
  code: 'HR_MANAGER',
  name: 'Responsable RH',
  dataScope: 'BRANCH',
  permissions: [],
};
const members: RoleMember[] = [
  {
    userId: 'u1',
    email: 'rh1@exemple.test',
    active: true,
    name: 'Ali Demo',
    employeeNumber: 'E-1',
    dataScope: null,
    extraPermissions: [],
  },
  {
    userId: 'u2',
    email: 'rh2@exemple.test',
    active: true,
    name: 'Bea Demo',
    employeeNumber: 'E-2',
    dataScope: 'TEAM',
    extraPermissions: [],
  },
];

/** Liste déroulante telle que dans la fenêtre, avec la valeur choisie. */
function select(value: string): HTMLSelectElement {
  const element = document.createElement('select');
  ['', 'TEAM', 'DEPARTMENT'].forEach((option) => element.add(new Option(option, option)));
  element.value = value;
  return element;
}

describe('RolesComponent — périmètre par personne', () => {
  let component: RolesComponent;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RolesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    component = TestBed.createComponent(RolesComponent).componentInstance;
    http = TestBed.inject(HttpTestingController);
    component.roles.set([role]);
    component.openRole('r1', 'edit');
    http.expectOne(`${API_URL}/roles/r1/members`).flush(members);
  });

  it('charge les personnes du rôle et compte les exceptions, partie repliée au départ', () => {
    expect(component.membersOpen()).toBeFalse();
    expect(component.members()?.length).toBe(2);
    expect(component.memberExceptions().map((member) => member.name)).toEqual(['Bea Demo']);
  });

  it('donne à une personne son propre périmètre, puis le lui retire', () => {
    component.setMemberScope(members[0], select('DEPARTMENT'));
    const request = http.expectOne(`${API_URL}/roles/r1/members/u1/scope`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ dataScope: 'DEPARTMENT' });
    request.flush({ userId: 'u1', dataScope: 'DEPARTMENT' });
    expect(component.members()![0].dataScope).toBe('DEPARTMENT');

    component.setMemberScope(component.members()![1], select(''));
    http.expectOne(`${API_URL}/roles/r1/members/u2/scope`).flush({ userId: 'u2', dataScope: null });
    expect(component.members()![1].dataScope).toBeNull();
  });

  it('remet le choix affiché si l’enregistrement échoue', () => {
    const element = select('DEPARTMENT');
    component.setMemberScope(members[1], element);
    http
      .expectOne(`${API_URL}/roles/r1/members/u2/scope`)
      .flush({ message: 'Refusé' }, { status: 400, statusText: 'Bad Request' });
    expect(element.value).toBe('TEAM');
    expect(component.error()).toBeTruthy();
  });
});

describe('RolesComponent — permissions en plus par personne', () => {
  const entry = (
    id: string,
    resource: string,
    resourceLabel: string,
    level: 'read' | 'manage',
    superAdminOnly = false,
  ): PermissionSummary => ({
    id,
    code: id,
    description: id,
    module: 'rh',
    moduleLabel: 'RH',
    resource,
    resourceLabel,
    level,
    superAdminOnly,
  });
  const catalog: PermissionSummary[] = [
    entry('leave.all.read', 'leave', 'Congés', 'read'),
    entry('leave.manage', 'leave', 'Congés', 'manage'),
    entry('payroll.read', 'payroll', 'Paie', 'read'),
    entry('payroll.manage', 'payroll', 'Paie', 'manage'),
    entry('project.all.read', 'project', 'Projets', 'read'),
    entry('project.manage', 'project', 'Projets', 'manage'),
    entry('config.manage', 'config', 'Configuration', 'manage', true),
  ];
  // Le rôle donne la lecture des congés et la gestion des projets.
  const devRole: ManagedRole = {
    id: 'r2',
    code: 'DEV',
    name: 'Développeur',
    dataScope: 'DEPARTMENT',
    permissions: [catalog[0], catalog[4], catalog[5]],
  };
  const devMembers: RoleMember[] = [
    {
      userId: 'u1',
      email: 'a@exemple.test',
      active: true,
      name: 'Ali Demo',
      employeeNumber: 'E-1',
      dataScope: null,
      extraPermissions: [],
    },
  ];
  let component: RolesComponent;
  let http: HttpTestingController;
  const resource = (key: string) =>
    component
      .extrasModules()
      .flatMap((module) => module.resources)
      .find((item) => item.key === key)!;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RolesComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    component = TestBed.createComponent(RolesComponent).componentInstance;
    http = TestBed.inject(HttpTestingController);
    component.permissions.set(catalog);
    component.roles.set([devRole]);
    component.openRole('r2', 'edit');
    http.expectOne(`${API_URL}/roles/r2/members`).flush(devMembers);
  });

  it('propose seulement ce que le rôle ne donne pas déjà, sans la configuration', () => {
    expect(
      component.extrasModules().flatMap((module) => module.resources.map((item) => item.key)),
    ).toEqual(['leave', 'payroll']);
    // Jamais moins que le rôle : les congés partent de la lecture seule.
    expect(component.extrasLevels(resource('leave')).map((option) => option.level)).toEqual([
      'read',
      'manage',
    ]);
    expect(component.extrasLevels(resource('payroll')).map((option) => option.level)).toEqual([
      'none',
      'read',
      'manage',
    ]);
  });

  it('ajoute la gestion des congés à une seule personne et l’affiche', () => {
    const [ali] = component.members()!;
    component.toggleMemberExtras(ali);
    expect(component.extrasHasChanges()).toBeFalse();
    component.setExtrasLevel(resource('leave'), 'manage');
    expect(component.extrasHasChanges()).toBeTrue();
    component.saveMemberExtras(ali);
    const request = http.expectOne(`${API_URL}/roles/r2/members/u1/permissions`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ permissionCodes: ['leave.manage'] });
    request.flush({ userId: 'u1', extraPermissions: ['leave.manage'] });

    const updated = component.members()![0];
    expect(updated.extraPermissions).toEqual(['leave.manage']);
    expect(component.extrasCount(updated)).toBe(1);
    expect(component.extrasSummary(updated)).toBe('Congés : gestion');
    expect(component.memberExceptions().map((member) => member.name)).toEqual(['Ali Demo']);
    expect(component.extrasMemberId()).toBe('');
  });

  it('« Comme le rôle » revient au niveau du rôle, sans changement à enregistrer', () => {
    component.toggleMemberExtras(component.members()![0]);
    component.setExtrasLevel(resource('payroll'), 'read');
    expect(component.extrasHasChanges()).toBeTrue();
    component.setExtrasLevel(resource('payroll'), 'none');
    expect(component.extrasHasChanges()).toBeFalse();
  });

  it('garde la fenêtre ouverte et affiche l’erreur si l’enregistrement échoue', () => {
    const [ali] = component.members()!;
    component.toggleMemberExtras(ali);
    component.setExtrasLevel(resource('payroll'), 'manage');
    component.saveMemberExtras(ali);
    http
      .expectOne(`${API_URL}/roles/r2/members/u1/permissions`)
      .flush({ message: 'Refusé' }, { status: 400, statusText: 'Bad Request' });
    expect(component.extrasMemberId()).toBe('u1');
    expect(component.extrasError()).toBeTruthy();
    expect(component.members()![0].extraPermissions).toEqual([]);
  });
});
