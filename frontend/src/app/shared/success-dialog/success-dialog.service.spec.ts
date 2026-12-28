import {
  DEFAULT_SUCCESS_MESSAGE,
  SUCCESS_DIALOG_DURATION_MS,
  SuccessDialogService,
} from './success-dialog.service';

describe('SuccessDialogService', () => {
  let service: SuccessDialogService;

  beforeEach(() => {
    jasmine.clock().install();
    service = new SuccessDialogService();
  });
  afterEach(() => jasmine.clock().uninstall());

  it('affiche le message de succès puis se ferme seule au bout de 2 secondes', () => {
    service.show({ kind: 'create', title: 'Création réussie' });
    expect(service.current()?.title).toBe('Création réussie');
    expect(service.current()?.message).toBe(DEFAULT_SUCCESS_MESSAGE);

    jasmine.clock().tick(SUCCESS_DIALOG_DURATION_MS - 1);
    expect(service.current()).not.toBeNull();
    jasmine.clock().tick(1);
    expect(service.current()).toBeNull();
  });

  it('relance les 2 secondes et garde le titre de la création pour les enregistrements qui suivent', () => {
    service.show({ kind: 'create', title: 'Création réussie' });
    const first = service.current()!.id;
    jasmine.clock().tick(SUCCESS_DIALOG_DURATION_MS - 500);
    service.show({ kind: 'update', title: 'Photo enregistrée' });
    expect(service.current()?.title).toBe('Création réussie');
    expect(service.current()!.id).not.toBe(first);

    jasmine.clock().tick(SUCCESS_DIALOG_DURATION_MS - 1);
    expect(service.current()).not.toBeNull();
    jasmine.clock().tick(1);
    expect(service.current()).toBeNull();
  });

  it('garde le titre de la modification quand une suppression l’accompagne', () => {
    service.show({ kind: 'update', title: 'Modification réussie' });
    service.show({ kind: 'delete', title: 'Photo retirée' });
    expect(service.current()?.title).toBe('Modification réussie');

    service.close();
    service.show({ kind: 'delete', title: 'Suppression réussie' });
    expect(service.current()).toEqual(
      jasmine.objectContaining({ kind: 'delete', title: 'Suppression réussie' }),
    );
  });

  it('se ferme tout de suite sur demande', () => {
    service.show();
    service.close();
    expect(service.current()).toBeNull();
  });
});
