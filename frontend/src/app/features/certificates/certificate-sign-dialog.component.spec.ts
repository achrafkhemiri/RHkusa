import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CertificateRequest, CertificatesApiService } from '../../core/certificates/certificates-api.service';
import { CertificateSignDialogComponent } from './certificate-sign-dialog.component';

describe('CertificateSignDialogComponent', () => {
  const request = {
    id: 'req-1',
    status: 'PENDING',
    createdAt: '2026-12-01',
    employee: { id: 'emp-1', employeeNumber: 'EMP-0004', firstName: 'Islem', lastName: 'Test' },
    template: { id: 'tpl-1', code: 'WORK', name: 'Attestation de travail' },
    canDecide: true,
    isFinalStep: true,
  } as CertificateRequest;

  // Contenu texte : le navigateur de test n'ouvre pas de visionneuse PDF dans les cadres.
  async function render() {
    const api = jasmine.createSpyObj<CertificatesApiService>('CertificatesApiService', [
      'requestDraftPdf',
      'uploadSignedPdf',
      'decideRequest',
    ]);
    api.requestDraftPdf.and.returnValue(of(new Blob(['apercu'], { type: 'text/plain' })));
    api.uploadSignedPdf.and.returnValue(of({ ...request, hasSignedPdf: true }));
    api.decideRequest.and.returnValue(of({ ...request, status: 'APPROVED' }));
    await TestBed.configureTestingModule({
      imports: [CertificateSignDialogComponent],
      providers: [provideZonelessChangeDetection(), { provide: CertificatesApiService, useValue: api }],
    }).compileComponents();
    const fixture = TestBed.createComponent(CertificateSignDialogComponent);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...element.querySelectorAll('button')].find((item) => item.textContent?.trim() === text) as HTMLButtonElement;
    return { fixture, api, element, button };
  }

  it('affiche l’attestation à signer, exige le PDF signé puis le dépose avant d’approuver', async () => {
    const { fixture, api, element, button } = await render();
    let approved: CertificateRequest | null = null;
    fixture.componentInstance.approved.subscribe((value) => (approved = value));

    fixture.componentInstance.open(request);
    await fixture.whenStable();
    expect(api.requestDraftPdf).toHaveBeenCalledWith('req-1');
    expect(element.querySelector('dialog')!.open).toBeTrue();
    expect(element.textContent).toContain('Attestation sans signature');
    expect(element.textContent).toContain('Glissez-déposez l’attestation signée');
    expect(button('Approuver').disabled).toBeTrue();

    // Un fichier qui n'est pas un PDF est refusé.
    const drop = element.querySelector('.drop') as HTMLElement;
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'signature.png', { type: 'image/png' }));
    drop.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }));
    await fixture.whenStable();
    expect(element.textContent).toContain('format PDF');
    expect(button('Approuver').disabled).toBeTrue();

    const signed = new DataTransfer();
    signed.items.add(new File(['signee'], 'attestation-signee.pdf', { type: 'text/plain' }));
    drop.dispatchEvent(new DragEvent('drop', { dataTransfer: signed, cancelable: true }));
    await fixture.whenStable();
    expect(element.textContent).toContain('attestation-signee.pdf');
    expect(button('Approuver').disabled).toBeFalse();

    button('Approuver').click();
    await fixture.whenStable();
    expect(api.uploadSignedPdf).toHaveBeenCalledWith('req-1', jasmine.any(File));
    expect(api.decideRequest).toHaveBeenCalledWith('req-1', 'APPROVE');
    expect(approved!.status).toBe('APPROVED');
    expect(element.querySelector('dialog')!.open).toBeFalse();
  });
});
