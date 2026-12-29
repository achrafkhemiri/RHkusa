import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import {
  AbsenceDay,
  AbsenceRequest,
  AbsencesApiService,
  workedMinutes,
} from '../../core/absences/absences-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { AbsenceRequestsComponent } from './absence-requests.component';

const day: AbsenceDay = {
  date: '2027-01-12',
  working: true,
  holiday: false,
  sessions: [
    { start: '08:00', end: '12:00' },
    { start: '13:00', end: '17:00' },
  ],
  morning: { start: '08:00', end: '12:00' },
  afternoon: { start: '13:00', end: '17:00' },
};

const pending: AbsenceRequest = {
  id: 'abs-1',
  date: '2027-01-12T00:00:00.000Z',
  startTime: '11:00',
  endTime: '14:00',
  durationMinutes: 120,
  reason: 'Rendez-vous médical',
  status: 'PENDING',
  createdAt: '2027-01-05',
  canDecide: true,
  isFinalStep: true,
  employee: { id: 'emp-1', employeeNumber: 'EMP-0007', firstName: 'Ala', lastName: 'Test' },
};

describe('AbsenceRequestsComponent', () => {
  async function render(options: { manager?: boolean } = {}) {
    const api = jasmine.createSpyObj<AbsencesApiService>('AbsencesApiService', [
      'day',
      'mine',
      'all',
      'toApprove',
      'create',
      'decide',
      'cancel',
    ]);
    api.day.and.returnValue(of(day));
    api.mine.and.returnValue(of([]));
    api.all.and.returnValue(of([pending]));
    api.toApprove.and.returnValue(of([pending]));
    api.create.and.returnValue(of(pending));
    api.decide.and.returnValue(of({ ...pending, status: 'APPROVED', salaryDeduction: true }));
    await TestBed.configureTestingModule({
      imports: [AbsenceRequestsComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AbsencesApiService, useValue: api },
        { provide: AuthService, useValue: { hasPermission: () => !!options.manager } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AbsenceRequestsComponent);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...element.querySelectorAll('button')].find((item) => item.textContent?.trim() === text) as HTMLButtonElement;
    return { fixture, api, element, button, component: fixture.componentInstance };
  }

  it('ne compte pas la pause déjeuner dans la durée', () => {
    expect(workedMinutes(day.sessions, '11:00', '14:00')).toBe(120);
    expect(workedMinutes(day.sessions, '12:00', '13:00')).toBe(0);
  });

  it('remplit le créneau en un clic (1 h, 2 h, matinée) et envoie la demande', async () => {
    const { fixture, api, element, button, component } = await render();
    component.openDialog();
    await fixture.whenStable();

    // Par défaut : 1 heure depuis le début de la journée.
    expect(component.startTime()).toBe('08:00');
    expect(component.endTime()).toBe('09:00');

    // 2 heures depuis 11 h : la pause 12 h – 13 h est sautée.
    component.changeTime('start', '11:00');
    button('2 heures').click();
    await fixture.whenStable();
    expect(component.endTime()).toBe('14:00');
    expect(element.textContent).toContain('Absence de 2 h');
    expect(element.textContent).toContain('pause non comptée');

    button('Après-midi').click();
    await fixture.whenStable();
    expect([component.startTime(), component.endTime()]).toEqual(['13:00', '17:00']);

    // Motif obligatoire.
    expect(button('Envoyer la demande').disabled).toBeTrue();
    component.reason.set('Démarche administrative');
    await fixture.whenStable();
    button('Envoyer la demande').click();
    expect(api.create).toHaveBeenCalledWith({
      date: component.date(),
      startTime: '13:00',
      endTime: '17:00',
      reason: 'Démarche administrative',
    });
  });

  it('signale un créneau hors des heures de travail', async () => {
    const { fixture, element, button, component } = await render();
    component.openDialog();
    await fixture.whenStable();
    component.changeTime('start', '18:00');
    component.changeTime('end', '19:00');
    await fixture.whenStable();
    expect(element.textContent).toContain('en dehors de vos heures de travail');
    expect(button('Envoyer la demande').disabled).toBeTrue();
  });

  it('à l’accord final, le valideur choisit avec ou sans retenue sur salaire', async () => {
    const { fixture, api, element, button } = await render();
    expect(element.textContent).toContain('Absences à valider');
    (element.querySelector('button[title="Approuver"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(element.textContent).toContain('Rémunération de l’absence');
    expect(button('Approuver').disabled).toBeTrue();

    const deduct = element.querySelectorAll<HTMLInputElement>('input[name="salaryDeduction"]')[1];
    deduct.click();
    await fixture.whenStable();
    expect(button('Approuver').disabled).toBeFalse();
    button('Approuver').click();
    expect(api.decide).toHaveBeenCalledWith('abs-1', { decision: 'APPROVE', reviewerNote: undefined, salaryDeduction: true });
  });
});
