import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormErrorService } from './form-error.service';
import { FIELD_ERROR_FOCUS_CLASS } from './form-fields';

describe('FormErrorService', () => {
  let service: FormErrorService;
  let form: HTMLFormElement;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    service = TestBed.inject(FormErrorService);
    form = document.createElement('form');
    form.innerHTML = `
      <div class="field"><label for="t-first">Prénom</label><input id="t-first" class="ng-valid" /></div>
      <div class="field">
        <label for="t-cin">Numéro CIN</label>
        <input id="t-cin" class="ng-invalid" />
        <small class="field-error">Ce numéro CIN est déjà utilisé.</small>
      </div>
      <div class="field"><label for="t-code">Code</label><input id="t-code" class="ng-valid" /></div>
      <button type="submit">Enregistrer</button>
    `;
    form.addEventListener('submit', (event) => event.preventDefault());
    document.body.appendChild(form);
  });
  afterEach(() => {
    // Formulaire retiré d'abord : la fermeture ne programme aucun retour sur un champ.
    form.remove();
    service.close();
  });

  it('ouvre la fenêtre à l’envoi d’un formulaire invalide, puis amène sur le champ à sa fermeture', async () => {
    form.querySelector('button')!.click();
    await wait(120);
    expect(service.current()?.message).toBe('Ce numéro CIN est déjà utilisé.');
    expect(service.current()?.fieldLabel).toBe('Numéro CIN');

    const field = form.querySelector<HTMLElement>('#t-cin')!;
    spyOn(field, 'scrollIntoView');
    service.close();
    await wait(20);
    expect(service.current()).toBeNull();
    expect(document.activeElement).toBe(field);
    expect(field.classList).toContain(FIELD_ERROR_FOCUS_CLASS);
  });

  it('n’ouvre rien pour un formulaire valide', async () => {
    form.querySelector('#t-cin')!.className = 'ng-valid';
    form.querySelector('button')!.click();
    await wait(120);
    expect(service.current()).toBeNull();
  });

  it('assistant par étapes : ne signale pas les champs vides de l’étape affichée après l’envoi', async () => {
    form.querySelector('#t-cin')!.className = 'ng-valid';
    const nextStep = document.createElement('div');
    nextStep.className = 'field';
    nextStep.innerHTML = '<label for="t-company">Entreprise</label><select id="t-company" class="ng-invalid"></select>';
    // Comme « Suivant » : l'étape suivante, encore vide, s'affiche juste après l'envoi.
    form.addEventListener('submit', () => setTimeout(() => form.prepend(nextStep), 0));
    form.querySelector('button')!.click();
    await wait(120);
    expect(form.querySelector('#t-company')).not.toBeNull();
    expect(service.current()).toBeNull();
  });

  it('refus du serveur : reprend le message du formulaire et trouve le champ d’après ce message', async () => {
    form.querySelector('#t-cin')!.className = 'ng-valid';
    form.querySelector('.field-error')!.remove();
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.textContent = 'Ce code est déjà utilisé.';
    form.prepend(alert);
    form.querySelector<HTMLElement>('#t-code')!.click();

    service.reportServerError('A leave type with this code already exists');
    await wait(250);
    expect(service.current()?.title).toBe('Enregistrement impossible');
    expect(service.current()?.message).toBe('Ce code est déjà utilisé.');
    expect(service.current()?.fieldLabel).toBe('Code');
  });
});
