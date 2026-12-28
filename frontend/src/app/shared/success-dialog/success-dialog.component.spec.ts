import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SuccessDialogComponent } from './success-dialog.component';
import { SuccessDialogService } from './success-dialog.service';

describe('SuccessDialogComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SuccessDialogComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  it('affiche le logo seul et le titre, puis se ferme avec le bouton', async () => {
    const fixture = TestBed.createComponent(SuccessDialogComponent);
    const service = TestBed.inject(SuccessDialogService);
    await fixture.whenStable();

    service.show({ kind: 'create', title: 'Création réussie' });
    await fixture.whenStable();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBeTrue();
    expect(dialog.querySelector('app-logo .logo-mark')).not.toBeNull();
    expect(dialog.textContent).not.toContain('Gestion RH');
    expect(dialog.textContent).toContain('Création réussie');
    expect(dialog.textContent).not.toContain('L’opération a été effectuée');
    expect(dialog.textContent).not.toContain('Fermeture automatique');

    (dialog.querySelector('.success-close') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(dialog.open).toBeFalse();
    expect(service.current()).toBeNull();
  });
});
