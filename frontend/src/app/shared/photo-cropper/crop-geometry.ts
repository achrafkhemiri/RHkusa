/** Réglages du recadrage, en pixels d'écran de la zone de travail (carrée). */
export interface CropState {
  /** Côté de la zone de travail. */
  stage: number;
  /** Côté du cadre de recadrage (carré, centré). */
  frame: number;
  /** Taille réelle de l'image. */
  width: number;
  height: number;
  /** Rotation : 0, 90, 180 ou 270 degrés. */
  rotation: number;
  /** Zoom : 1 = l'image couvre juste la zone de travail. */
  zoom: number;
  /** Décalage du centre de l'image par rapport au centre de la zone. */
  x: number;
  y: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** Le cadre ne descend pas sous 35 % de la zone de travail. */
export const MIN_FRAME_RATIO = 0.35;

/** Dimensions de l'image une fois pivotée. */
export function rotatedSize(state: Pick<CropState, 'width' | 'height' | 'rotation'>): {
  width: number;
  height: number;
} {
  return state.rotation % 180 === 0
    ? { width: state.width, height: state.height }
    : { width: state.height, height: state.width };
}

/** Échelle d'affichage : l'image couvre toujours la zone de travail, multipliée par le zoom. */
export function displayScale(state: CropState): number {
  const { width, height } = rotatedSize(state);
  if (!width || !height) return 1;
  return Math.max(state.stage / width, state.stage / height) * state.zoom;
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/** Ramène le décalage pour que l'image recouvre toujours tout le cadre. */
export function clampOffset(state: CropState): CropState {
  const { width, height } = rotatedSize(state);
  const scale = displayScale(state);
  const maxX = Math.max(0, (width * scale - state.frame) / 2);
  const maxY = Math.max(0, (height * scale - state.frame) / 2);
  return { ...state, x: clamp(state.x, -maxX, maxX), y: clamp(state.y, -maxY, maxY) };
}

/**
 * Zone de l'image (pivotée, en pixels réels) qui se trouve dans le cadre : c'est elle qui
 * devient la photo.
 */
export function cropRect(state: CropState): { x: number; y: number; size: number } {
  const { width, height } = rotatedSize(state);
  const scale = displayScale(state);
  const imageLeft = state.stage / 2 + state.x - (width * scale) / 2;
  const imageTop = state.stage / 2 + state.y - (height * scale) / 2;
  const frameStart = state.stage / 2 - state.frame / 2;
  return {
    x: (frameStart - imageLeft) / scale,
    y: (frameStart - imageTop) / scale,
    size: state.frame / scale,
  };
}
