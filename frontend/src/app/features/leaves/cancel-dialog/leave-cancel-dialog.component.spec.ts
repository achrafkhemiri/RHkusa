import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API_URL } from '../../../core/api';
import { LeaveRequest } from '../../../core/leaves/leaves-api.service';
import { LeaveCancelDialogComponent } from './leave-cancel-dialog.component';

// Données fictives.
const request: LeaveRequest = {
  id: 'request-id',
  employeeId: 'employee-id',
  leaveTypeId: 'type-id',
  startDate: '2026-12-18T00:00:00.000Z',
  endDate: '2026-12-25T00:00:00.000Z',
  requestedDays: 6,
  reason: 'Vacances',
  status: 'APPROVED',
  employee: { id: 'employee-id', employeeNumber: 'E-1', firstName: 'Sara', lastName: 'Demo' },
  leaveType: { id: 'type-id', code: 'CA', name: 'Congé annuel', isPaid: true, tracksBalance: true, isActive: true },
};

describe('LeaveCancelDialogComponent', () => {
  async function render() {
    await TestBed.configureTestingModule({
      imports: [LeaveCancelDialogComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
    const fixture = TestBed.createComponent(LeaveCancelDialogComponent);
    fixture.componentRef.setInput('request', request);
    await fixture.whenStable();
    return { fixture, http: TestBed.inject(HttpTestingController) };
  }

  it('ouvre une fenêtre de confirmation avec le rappel de la demande', async () => {
    const { fixture } = await render();
    const dialog: HTMLDialogElement = fixture.nativeElement.querySelector('dialog');
    expect(dialog.open).toBeTrue();
    expect(dialog.textContent).toContain('Congé annuel');
    expect(dialog.textContent).toContain('du 18 décembre 2026 au 25 décembre 2026');
    expect(dialog.textContent).toContain('ses jours seront rendus à votre solde');
    expect(dialog.textContent).toContain('Vos responsables');
    fixture.componentInstance.close();
  });

  it('envoie le motif et prévient la page une fois annulée', async () => {
    const { fixture, http } = await render();
    let cancelled = false;
    fixture.componentInstance.cancelled.subscribe(() => (cancelled = true));
    fixture.componentInstance.reason = '  Projet urgent ';

    fixture.componentInstance.confirm();
    const call = http.expectOne(`${API_URL}/leaves/requests/request-id/cancel`);
    expect(call.request.method).toBe('PATCH');
    expect(call.request.body).toEqual({ reason: 'Projet urgent' });
    call.flush({ ...request, status: 'CANCELLED' });

    expect(cancelled).toBeTrue();
    expect(fixture.nativeElement.querySelector('dialog').open).toBeFalse();
    http.verify();
  });
});
