import { clampOffset, cropRect, displayScale, rotatedSize, type CropState } from './crop-geometry';

describe('crop-geometry', () => {
  const base: CropState = {
    stage: 300,
    frame: 240,
    width: 1200,
    height: 800,
    rotation: 0,
    zoom: 1,
    x: 0,
    y: 0,
  };

  it('fait couvrir la zone de travail à l’image, puis applique le zoom', () => {
    expect(displayScale(base)).toBeCloseTo(300 / 800);
    expect(displayScale({ ...base, zoom: 2 })).toBeCloseTo((300 / 800) * 2);
  });

  it('échange largeur et hauteur quand l’image est pivotée d’un quart de tour', () => {
    expect(rotatedSize({ ...base, rotation: 90 })).toEqual({ width: 800, height: 1200 });
    expect(rotatedSize({ ...base, rotation: 180 })).toEqual({ width: 1200, height: 800 });
  });

  it('empêche de déplacer l’image au point de laisser du vide dans le cadre', () => {
    // Affichée : 450 × 300 ; le cadre de 240 laisse 105 px de marge à gauche/droite, 30 px en haut/bas.
    const clamped = clampOffset({ ...base, x: 500, y: -500 });
    expect(clamped.x).toBeCloseTo(105);
    expect(clamped.y).toBeCloseTo(-30);
  });

  it('calcule la zone de l’image réelle qui se trouve dans le cadre', () => {
    const scale = 300 / 800;
    const centered = cropRect(base);
    expect(centered.size).toBeCloseTo(240 / scale); // 640 px réels
    expect(centered.x).toBeCloseTo((1200 - 640) / 2);
    expect(centered.y).toBeCloseTo((800 - 640) / 2);

    // Image déplacée de 30 px vers la droite : le cadre montre une zone plus à gauche.
    const moved = cropRect({ ...base, x: 30 });
    expect(moved.x).toBeCloseTo(centered.x - 30 / scale);

    // Zoom × 2 : zone deux fois plus petite, toujours centrée.
    const zoomed = cropRect({ ...base, zoom: 2 });
    expect(zoomed.size).toBeCloseTo(320);
    expect(zoomed.x).toBeCloseTo((1200 - 320) / 2);
  });
});
