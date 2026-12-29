import {
  TOAST_DURATION_MS,
  TOAST_EXIT_MS,
  TOAST_MAX,
  TOAST_MESSAGES,
  ToastService,
} from './toast.service';

describe('ToastService', () => {
  let service: ToastService;

  beforeEach(() => {
    jasmine.clock().install();
    service = new ToastService();
  });
  afterEach(() => jasmine.clock().uninstall());

  it('affiche la notification 2 secondes, puis la fait sortir avant de la retirer', () => {
    service.show({ kind: 'create', title: 'Création réussie' });
    expect(service.toasts()).toEqual([
      jasmine.objectContaining({
        kind: 'create',
        title: 'Création réussie',
        message: TOAST_MESSAGES.create,
        leaving: false,
      }),
    ]);

    jasmine.clock().tick(TOAST_DURATION_MS - 1);
    expect(service.toasts()[0].leaving).toBeFalse();
    jasmine.clock().tick(1);
    expect(service.toasts()[0].leaving).toBeTrue();
    jasmine.clock().tick(TOAST_EXIT_MS);
    expect(service.toasts()).toEqual([]);
  });

  it('adapte le message à l’opération', () => {
    service.show({ kind: 'update' });
    service.show({ kind: 'create' });
    const [update] = service.toasts();
    expect(update.title).toBe('Modification réussie');
    expect(update.message).toBe(TOAST_MESSAGES.update);
  });

  it('fusionne les enregistrements d’un même formulaire et relance les 2 secondes', () => {
    service.show({ kind: 'create', title: 'Création réussie' });
    const first = service.toasts()[0];
    jasmine.clock().tick(TOAST_DURATION_MS - 500);
    service.show({ kind: 'update', title: 'Photo enregistrée' });

    expect(service.toasts().length).toBe(1);
    expect(service.toasts()[0].title).toBe('Création réussie');
    expect(service.toasts()[0].version).not.toBe(first.version);
    jasmine.clock().tick(TOAST_DURATION_MS - 1);
    expect(service.toasts()[0].leaving).toBeFalse();
    jasmine.clock().tick(1);
    expect(service.toasts()[0].leaving).toBeTrue();
  });

  it('empile les opérations distinctes et en garde au plus quatre visibles', () => {
    service.show({ kind: 'delete' });
    service.show({ kind: 'delete' });
    expect(service.toasts().length).toBe(2);

    for (let index = 0; index < TOAST_MAX; index++) service.show({ kind: 'action' });
    expect(service.toasts().filter((toast) => !toast.leaving).length).toBe(TOAST_MAX);
    jasmine.clock().tick(TOAST_EXIT_MS);
    expect(service.toasts().length).toBe(TOAST_MAX);
  });

  it('ferme une notification sur demande, avec l’animation de sortie', () => {
    service.show({ kind: 'delete' });
    const id = service.toasts()[0].id;
    service.dismiss(id);
    expect(service.toasts()[0].leaving).toBeTrue();
    jasmine.clock().tick(TOAST_EXIT_MS);
    expect(service.toasts()).toEqual([]);
  });
});
