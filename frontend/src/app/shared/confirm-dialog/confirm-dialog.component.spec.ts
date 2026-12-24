import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ConfirmDialogComponent } from './confirm-dialog.component';
import { ConfirmDialogService } from './confirm-dialog.service';

describe('ConfirmDialogComponent', () => {
  async function render() {
    await TestBed.configureTestingModule({
      imports: [ConfirmDialogComponent],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
    const fixture = TestBed.createComponent(ConfirmDialogComponent);
    await fixture.whenStable();
    const service = TestBed.inject(ConfirmDialogService);
    const element = fixture.nativeElement as HTMLElement;
    const dialog = () => element.querySelector('dialog') as HTMLDialogElement;
    const button = (text: string) =>
      [...element.querySelectorAll('button')].find((item) => item.textContent?.trim() === text) as HTMLButtonElement;
    return { fixture, service, element, dialog, button };
  }

  it('ouvre une fenêtre modale et résout true à la confirmation', async () => {
    const { fixture, service, element, dialog, button } = await render();
    const answer = service.confirm({ title: 'Supprimer ce rôle ?', details: [{ label: 'Rôle', value: 'Rôle fictif' }] });
    await fixture.whenStable();

    expect(dialog().open).toBeTrue();
    expect(dialog().matches(':modal')).toBeTrue();
    expect(element.textContent).toContain('Supprimer ce rôle ?');
    expect(element.textContent).toContain('Rôle fictif');

    button('Supprimer').click();
    expect(await answer).toBeTrue();
    await fixture.whenStable();
    expect(dialog().open).toBeFalse();
  });

  it('résout false quand on annule', async () => {
    const { fixture, service, button } = await render();
    const answer = service.confirm({ title: 'Supprimer ?' });
    await fixture.whenStable();
    button('Annuler').click();
    expect(await answer).toBeFalse();
  });

  it('demande un motif et renvoie le texte saisi', async () => {
    const { fixture, service, element, button } = await render();
    const answer = service.ask({ title: 'Refuser cette demande ?', inputLabel: 'Motif du refus', confirmLabel: 'Refuser' });
    await fixture.whenStable();

    const field = element.querySelector('textarea') as HTMLTextAreaElement;
    field.value = '  Pièce manquante  ';
    field.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    button('Refuser').click();
    expect(await answer).toBe('Pièce manquante');
  });

  it('bloque la confirmation tant qu’un motif obligatoire est vide', async () => {
    const { fixture, service, button } = await render();
    const answer = service.ask({ title: 'Motif ?', inputLabel: 'Motif', required: true, confirmLabel: 'Envoyer' });
    await fixture.whenStable();
    expect(button('Envoyer').disabled).toBeTrue();
    button('Annuler').click();
    expect(await answer).toBeNull();
  });
});
