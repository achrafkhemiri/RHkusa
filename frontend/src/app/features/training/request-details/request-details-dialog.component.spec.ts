import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { CourseRequest } from '../../../core/training/training-api.service';
import { RequestDetailsDialogComponent } from './request-details-dialog.component';

function request(overrides: Partial<CourseRequest> = {}): CourseRequest {
  return {
    id: 'request-id',
    status: 'APPROVED',
    isCustomRequest: true,
    customCourseTitle: 'Certification cloud',
    provider: 'Plateforme X',
    requestedAmount: 100,
    isPaid: true,
    paidAmount: 90,
    reviewComment: 'Identifiant : demo',
    createdAt: '2026-12-01T09:00:00Z',
    requester: { id: 'user-id', email: 'demo@example.test' },
    approvalSteps: [{ role: 'HR', status: 'APPROVED', decidedAt: '2026-12-02T09:00:00Z', note: 'Identifiant : demo' }],
    ...overrides,
  };
}

describe('RequestDetailsDialogComponent', () => {
  beforeAll(() => {
    // jsdom-like environments may lack showModal; Chrome has it, but keep the test independent.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
  });

  async function render(value: CourseRequest, audience: 'employee' | 'manager' = 'employee') {
    await TestBed.configureTestingModule({
      imports: [RequestDetailsDialogComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    const fixture = TestBed.createComponent(RequestDetailsDialogComponent);
    fixture.componentRef.setInput('request', value);
    fixture.componentRef.setInput('audience', audience);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows the access details of an approved off-catalogue request to the employee', async () => {
    const element = await render(request());
    expect(element.querySelector('.access-text')?.textContent).toContain('Identifiant : demo');
    expect(element.textContent).toContain('Vos informations d’accès');
    expect(element.textContent).toContain('Payante');
    expect(element.textContent).not.toContain('Traitée par');
  });

  it('shows the refusal reason, without an access card', async () => {
    const element = await render(
      request({ status: 'REJECTED', isPaid: null, reviewComment: 'Budget épuisé', approvalSteps: [] }),
      'manager',
    );
    expect(element.querySelector('.access-card')).toBeNull();
    expect(element.textContent).toContain('Motif du refus');
    expect(element.textContent).toContain('Budget épuisé');
    expect(element.textContent).toContain('Traitée par');
  });
});
