import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_URL } from '../../../core/api';
import { ExpiryOverview } from '../../../core/leaves/leaves-api.service';
import { LeaveExpiryDialogComponent } from './leave-expiry-dialog.component';

// Données fictives.
const overview: ExpiryOverview = {
  year: new Date().getFullYear(),
  types: [
    {
      id: 'type-id',
      code: 'CA',
      name: 'Congé annuel',
      deadline: '2026-12-31',
      daysLeft: 7,
      reminderDaysBefore: 30,
      reminderFrom: '2026-12-01',
      status: 'REMINDER',
      hrAlertSent: true,
      employeesRemindedAt: null,
      totalRemainingDays: 13,
      employees: [
        { employeeId: 'a', employeeNumber: 'E-1', name: 'Sara Demo', team: 'Équipe web', userId: 'u1', remainingDays: 8, pendingDays: 3, unplannedDays: 5 },
        { employeeId: 'b', employeeNumber: 'E-2', name: 'Karim Demo', team: null, userId: null, remainingDays: 5, pendingDays: 0, unplannedDays: 5 },
      ],
    },
  ],
};

describe('LeaveExpiryDialogComponent', () => {
  async function render() {
    await TestBed.configureTestingModule({
      imports: [LeaveExpiryDialogComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    const fixture = TestBed.createComponent(LeaveExpiryDialogComponent);
    await fixture.whenStable();
    const http = TestBed.inject(HttpTestingController);
    fixture.componentInstance.open();
    http.expectOne((request) => request.url === `${API_URL}/leaves/expiry`).flush(overview);
    await fixture.whenStable();
    return { fixture, http, text: () => (fixture.nativeElement as HTMLElement).textContent ?? '' };
  }

  it('affiche l’échéance et les jours restants des employés', async () => {
    const { fixture, text } = await render();
    expect(text()).toContain('Période de rappel');
    expect(text()).toContain('Sara Demo');
    expect(text()).toContain('sans compte');
    expect(text()).toContain('Envoyer un rappel (2)');
    fixture.componentInstance.close();
  });

  it('envoie le rappel aux employés sélectionnés avec le message des RH', async () => {
    const { fixture, http } = await render();
    const component = fixture.componentInstance;
    component.toggle('a');
    component.message = ' Merci de planifier. ';
    expect(component.recipients()).toBe(1);

    component.send();
    const call = http.expectOne(`${API_URL}/leaves/types/type-id/expiry-reminders`);
    expect(call.request.body).toEqual({ employeeIds: ['a'], message: 'Merci de planifier.' });
    call.flush({ notified: 1, withoutAccount: [] });
    http.expectOne((request) => request.url === `${API_URL}/leaves/expiry`).flush(overview);

    expect(component.success()).toContain('1 employé(s) prévenu(s)');
    component.close();
    http.verify();
  });
});
