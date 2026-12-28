import {
  FIELD_ERROR_FOCUS_CLASS,
  fieldLabel,
  fieldMessage,
  guessField,
  invalidFields,
  revealField,
} from './form-fields';

describe('form-fields', () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement('form');
    root.innerHTML = `
      <div class="field">
        <label for="f-name">Nom *</label>
        <input id="f-name" class="ng-valid" />
      </div>
      <div class="field">
        <label for="f-cin">Numéro CIN</label>
        <input id="f-cin" class="ng-invalid ng-touched" />
        <small class="field-error">Déjà utilisé</small>
      </div>
      <label class="field">Code <input id="f-code" class="ng-invalid" /></label>
      <div class="field" style="display: none">
        <label for="f-hidden">Caché</label>
        <input id="f-hidden" class="ng-invalid" />
      </div>
      <label>E-mail <input id="f-mail" /></label>
    `;
    document.body.appendChild(root);
  });
  afterEach(() => root.remove());

  const byId = (id: string) => root.querySelector<HTMLElement>(`#${id}`)!;

  it('trouve les champs invalides visibles, dans l’ordre du formulaire', () => {
    expect(invalidFields(root).map((field) => field.id)).toEqual(['f-cin', 'f-code']);
  });

  it('lit le libellé et le message d’erreur du champ', () => {
    expect(fieldLabel(byId('f-cin'))).toBe('Numéro CIN');
    expect(fieldLabel(byId('f-name'))).toBe('Nom');
    expect(fieldLabel(byId('f-code'))).toBe('Code');
    expect(fieldMessage(byId('f-cin'))).toBe('Déjà utilisé');
  });

  it('rapproche le message du serveur du bon champ', () => {
    expect(guessField(root, 'A leave type with this code already exists')?.id).toBe('f-code');
    expect(guessField(root, 'A user with this email already exists')?.id).toBe('f-mail');
    expect(guessField(root, 'Ce numéro CIN est déjà utilisé.')?.id).toBe('f-cin');
    expect(guessField(root, 'Erreur inconnue')).toBeNull();
  });

  it('amène sur le champ : défilement, curseur, surbrillance', () => {
    const field = byId('f-cin');
    const scroll = spyOn(field, 'scrollIntoView');
    revealField(field);
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    expect(field.classList).toContain(FIELD_ERROR_FOCUS_CLASS);
  });
});
