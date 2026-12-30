import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ResignationsApiService } from '../../../core/resignations/resignations-api.service';
import { ReinstateDialogComponent } from './reinstate-dialog.component';

describe('ReinstateDialogComponent', () => {
  it('rappelle la démission, impose une date de retour après le dernier jour puis réactive', async () => {
    const api = jasmine.createSpyObj<ResignationsApiService>('ResignationsApiService', ['reinstatement', 'reinstate']);
    api.reinstatement.and.returnValue(of({
      employee: { id: 'emp-3', firstName: 'Ala', lastName: 'Mesfar', employeeNumber: 'EMP-0003' },
      resignation: {
        id: 'res-9',
        contractTypeLabel: 'SIVP',
        reason: 'Nouvelle opportunité',
        noticeStartDate: '2026-12-30T00:00:00.000Z',
        lastWorkingDay: '2099-01-10T00:00:00.000Z',
        closedAt: '2026-12-30T10:00:00.000Z',
      },
    }));
    api.reinstate.and.returnValue(of({ id: 'emp-3', returnDate: '2099-01-10' }));
    await TestBed.configureTestingModule({
      imports: [ReinstateDialogComponent],
      providers: [provideZonelessChangeDetection(), { provide: ResignationsApiService, useValue: api }],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReinstateDialogComponent);
    fixture.componentRef.setInput('employeeId', 'emp-3');
    let reinstated = false;
    fixture.componentInstance.reinstated.subscribe(() => (reinstated = true));
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(api.reinstatement).toHaveBeenCalledWith('emp-3');
    expect(element.textContent).toContain('Réactiver Ala Mesfar');
    expect(element.textContent).toContain('30/12/2026');
    expect(element.textContent).toContain('Nouvelle opportunité');
    // La date de retour ne peut pas précéder le dernier jour travaillé.
    expect(fixture.componentInstance.returnDate()).toBe('2099-01-10');

    fixture.componentInstance.reason.set('Réembauche en CDI');
    fixture.componentInstance.submit();
    expect(api.reinstate).toHaveBeenCalledWith('emp-3', { returnDate: '2099-01-10', reason: 'Réembauche en CDI' });
    expect(reinstated).toBeTrue();
  });
});
