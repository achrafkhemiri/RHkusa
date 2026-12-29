import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_URL } from '../../../core/api';
import { EmployeeInterim, EmployeeRecord } from '../../../core/employees/employees-api.service';
import { InterimDialogComponent } from './interim-dialog.component';

const person = (
  id: string,
  firstName: string,
  extra: Partial<EmployeeRecord> = {},
): EmployeeRecord => ({
  id,
  employeeNumber: `EMP-${id}`,
  firstName,
  lastName: 'Test',
  status: 'ACTIVE',
  companyId: 'c1',
  ...extra,
});
const asInterim = ({
  id,
  employeeNumber,
  firstName,
  lastName,
  status,
}: EmployeeRecord): EmployeeInterim => ({
  id,
  employeeNumber,
  firstName,
  lastName,
  status,
});

describe('InterimDialogComponent', () => {
  let component: InterimDialogComponent;
  let http: HttpTestingController;
  const ada = person('1', 'Ada');
  const bilal = person('2', 'Bilal', { department: { id: 'd', name: 'Ventes' } });
  const chloe = person('3', 'Chloé');
  const colleagues = [
    ada,
    bilal,
    chloe,
    person('4', 'Driss', { status: 'INACTIVE' }),
    person('5', 'Emna', { companyId: 'c2' }),
  ];

  function create(employee: EmployeeRecord): void {
    TestBed.configureTestingModule({
      imports: [InterimDialogComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    const fixture = TestBed.createComponent(InterimDialogComponent);
    fixture.componentRef.setInput('employee', employee);
    fixture.componentRef.setInput('colleagues', colleagues);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  }

  it('propose les collègues actifs de la même entreprise, sans l’employé lui-même', () => {
    create(ada);
    expect(component.candidates().map((item) => item.firstName)).toEqual(['Bilal', 'Chloé']);
    component.search.set('ventes');
    expect(component.shownCandidates().map((item) => item.firstName)).toEqual(['Bilal']);
  });

  it('enregistre plusieurs binômes en une fois', () => {
    create(ada);
    const saved: EmployeeInterim[][] = [];
    component.saved.subscribe((interims) => saved.push(interims));
    expect(component.hasChanges()).toBeFalse();
    component.toggle('2');
    component.toggle('3');
    expect(component.hasChanges()).toBeTrue();
    component.save();
    const request = http.expectOne(`${API_URL}/employees/1/interims`);
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ interimEmployeeIds: ['2', '3'] });
    request.flush({ id: '1', interims: [asInterim(bilal), asInterim(chloe)] });
    expect(saved).toEqual([[asInterim(bilal), asInterim(chloe)]]);
  });

  it('part des binômes actuels, en premier, et permet de les retirer', () => {
    // Driss est désactivé mais reste binôme : il est proposé pour pouvoir être retiré.
    create({ ...ada, interims: [asInterim(chloe), asInterim(colleagues[3])] });
    expect(component.candidates().map((item) => item.firstName)).toEqual([
      'Chloé',
      'Driss',
      'Bilal',
    ]);
    expect([...component.selected()]).toEqual(['3', '4']);
    component.toggle('4');
    component.save();
    const request = http.expectOne(`${API_URL}/employees/1/interims`);
    expect(request.request.body).toEqual({ interimEmployeeIds: ['3'] });
    request.flush({ message: 'Refusé' }, { status: 400, statusText: 'Bad Request' });
    expect(component.error()).toBeTruthy();
    expect(component.saving()).toBeFalse();

    component.clear();
    expect(component.selected().size).toBe(0);
  });
});
