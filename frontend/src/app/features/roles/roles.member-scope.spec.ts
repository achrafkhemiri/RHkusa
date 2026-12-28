import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API_URL } from '../../core/api';
import { ManagedRole, RoleMember } from '../../core/roles/roles-api.service';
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
  },
  {
    userId: 'u2',
    email: 'rh2@exemple.test',
    active: true,
    name: 'Bea Demo',
    employeeNumber: 'E-2',
    dataScope: 'TEAM',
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
