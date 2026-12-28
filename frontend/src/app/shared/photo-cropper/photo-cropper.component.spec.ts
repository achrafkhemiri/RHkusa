import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PhotoCropperComponent } from './photo-cropper.component';

/** Image de test (400 × 200) : moitié gauche rouge, moitié droite bleue. */
function sampleImage(): Blob {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">' +
    '<rect width="200" height="200" fill="#ff0000"/><rect x="200" width="200" height="200" fill="#0000ff"/></svg>';
  return new Blob([svg], { type: 'image/svg+xml' });
}

/** Attend qu'une condition devienne vraie (chargement de l'image, export). */
async function waitFor(condition: () => boolean, timeout = 4000): Promise<void> {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeout) throw new Error('Délai dépassé');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe('PhotoCropperComponent', () => {
  beforeEach(() =>
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] }),
  );

  async function openWith(blob: Blob) {
    const fixture = TestBed.createComponent(PhotoCropperComponent);
    const component = fixture.componentInstance;
    await fixture.whenStable();
    component.open(blob);
    await fixture.whenStable();
    await waitFor(() => component.ready());
    await fixture.whenStable();
    return { fixture, component };
  }

  afterEach(() =>
    document
      .querySelectorAll('dialog[open]')
      .forEach((dialog) => (dialog as HTMLDialogElement).close()),
  );

  it('ouvre la fenêtre et lit la taille réelle de l’image', async () => {
    const { fixture, component } = await openWith(sampleImage());
    expect((fixture.nativeElement.querySelector('dialog') as HTMLDialogElement).open).toBeTrue();
    expect(component.ready()).toBeTrue();
    expect(component.state().width).toBe(400);
    expect(component.state().height).toBe(200);
    expect(component.state().frame).toBe(Math.round(component.state().stage * 0.8));
  });

  it('borne le zoom, le déplacement et la taille du cadre', async () => {
    const { component } = await openWith(sampleImage());
    component.setZoom(10);
    expect(component.state().zoom).toBe(component.maxZoom);
    component.setZoom(0.2);
    expect(component.state().zoom).toBe(component.minZoom);

    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true }));
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true }));
    // Zoom 1 : l'image couvre juste la zone en hauteur, elle peut seulement bouger de la marge du cadre.
    const { stage, frame } = component.state();
    expect(component.state().y).toBeCloseTo((stage - frame) / 2);

    component.rotate();
    expect(component.state().rotation).toBe(90);
    component.reset();
    expect(component.state()).toEqual(
      jasmine.objectContaining({ rotation: 0, zoom: 1, x: 0, y: 0 }),
    );
  });

  it('valide une photo carrée en JPEG correspondant au cadre', async () => {
    const { fixture, component } = await openWith(sampleImage());
    // Image décalée au maximum vers la droite : le cadre montre le côté gauche, rouge.
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));
    component.onKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }));

    const file = await new Promise<File>((resolve) => {
      component.confirmed.subscribe(resolve);
      component.confirm();
    });
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toBe('photo.jpg');

    const bitmap = await createImageBitmap(file);
    expect(bitmap.width).toBe(bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    const [red, , blue] = context.getImageData(4, bitmap.height / 2, 1, 1).data;
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(60);

    await fixture.whenStable();
    expect((fixture.nativeElement.querySelector('dialog') as HTMLDialogElement).open).toBeFalse();
    expect(component.src()).toBe('');
  });
});
