import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { AccessGrant, RolesApiService } from '../../../core/roles/roles-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { AccessGrantsComponent } from './access-grants.component';

/** Données fictives. */
const grant: AccessGrant = {
  id: 'grant-1',
  userId: 'user-manager',
  userName: 'Nour Ben Ali',
  userEmail: 'manager@example.test',
  unitType: 'DEPARTMENT',
  unitId: 'dep-sales',
  unitName: 'Ventes',
  unitPath: 'Entreprise Démo › Sfax › Ventes',
  level: 'READ',
  expiresAt: null,
  expired: false,
  note: 'Intérim',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const options = {
  users: [
    {
      id: 'admin',
      name: 'Admin Démo',
      email: 'admin@example.test',
      roleNames: ['Super administrateur'],
    },
    {
      id: 'user-manager',
      name: 'Nour Ben Ali',
      email: 'manager@example.test',
      roleNames: ['Manager'],
    },
  ],
  units: [
    { type: 'BRANCH' as const, id: 'branch-sfax', name: 'Sfax', path: 'Entreprise Démo › Sfax' },
    {
      type: 'DEPARTMENT' as const,
      id: 'dep-sales',
      name: 'Ventes',
      path: 'Entreprise Démo › Sfax › Ventes',
    },
  ],
};

describe('AccessGrantsComponent', () => {
  let createAccessGrant: jasmine.Spy;

  beforeEach(() => {
    createAccessGrant = jasmine
      .createSpy('createAccessGrant')
      .and.returnValue(of({ id: 'grant-2' }));
    TestBed.configureTestingModule({
      imports: [AccessGrantsComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: RolesApiService,
          useValue: {
            listAccessGrants: () => of([grant]),
            accessGrantOptions: () => of(options),
            createAccessGrant,
            updateAccessGrant: () => of({ id: 'grant-1' }),
            deleteAccessGrant: () => of({ id: 'grant-1' }),
          },
        },
        {
          provide: AuthService,
          useValue: { user: signal({ id: 'admin' }), hasPermission: () => true },
        },
        { provide: ConfirmDialogService, useValue: { confirm: () => Promise.resolve(true) } },
      ],
    });
  });

  function render() {
    const fixture = TestBed.createComponent(AccessGrantsComponent);
    fixture.detectChanges();
    return {
      fixture,
      component: fixture.componentInstance,
      host: fixture.nativeElement as HTMLElement,
    };
  }

  it('liste les accès avec l’unité, le niveau et la durée', () => {
    const { host } = render();
    const row = host.querySelector('tbody tr')!;
    expect(row.textContent).toContain('Nour Ben Ali');
    expect(row.textContent).toContain('Entreprise Démo › Sfax › Ventes');
    expect(row.textContent).toContain('Lecture seule');
    expect(row.textContent).toContain('Sans limite');
  });

  it('accorde un accès à un département précis, sans proposer de s’accorder un accès à soi-même', () => {
    const { component, fixture } = render();
    component.openCreate();
    fixture.detectChanges();

    expect(component.userOptions().map((user) => user.id)).toEqual(['user-manager']);
    expect(component.unitOptions().map((unit) => unit.id)).toEqual(['dep-sales']);

    component.form.patchValue({
      userId: 'user-manager',
      unitId: 'dep-sales',
      level: 'MANAGE',
      expiresAt: '2099-12-31',
      note: ' Intérim ',
    });
    component.save();

    expect(createAccessGrant).toHaveBeenCalledWith({
      userId: 'user-manager',
      unitType: 'DEPARTMENT',
      unitId: 'dep-sales',
      level: 'MANAGE',
      expiresAt: '2099-12-31',
      note: 'Intérim',
    });
  });

  it('change la liste des unités selon le type choisi', () => {
    const { component } = render();
    component.openCreate();
    component.form.controls.unitType.setValue('BRANCH');
    component.onUnitTypeChange();
    expect(component.unitOptions().map((unit) => unit.id)).toEqual(['branch-sfax']);
    expect(component.form.controls.unitId.value).toBe('');
  });
});
