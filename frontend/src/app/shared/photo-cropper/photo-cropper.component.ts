import { Component, computed, ElementRef, output, signal, viewChild } from '@angular/core';
import {
  clamp,
  clampOffset,
  cropRect,
  CropState,
  displayScale,
  MAX_ZOOM,
  MIN_FRAME_RATIO,
  MIN_ZOOM,
  rotatedSize,
} from './crop-geometry';

/** Côté de la photo enregistrée. */
const OUTPUT_SIZE = 512;
/** Côté de l'aperçu. */
const PREVIEW_SIZE = 112;

type Drag =
  | {
      mode: 'move';
      pointerId: number;
      startX: number;
      startY: number;
      fromX: number;
      fromY: number;
    }
  | { mode: 'resize'; pointerId: number };

/**
 * Recadrage d'une photo avant son enregistrement : déplacer (glisser), zoomer (curseur,
 * molette, + / −), redimensionner le cadre (coins), pivoter. Valider produit une image
 * carrée JPEG de 512 px.
 */
@Component({
  selector: 'app-photo-cropper',
  templateUrl: './photo-cropper.component.html',
  styleUrl: './photo-cropper.component.scss',
})
export class PhotoCropperComponent {
  /** Photo recadrée, prête à être enregistrée. */
  readonly confirmed = output<File>();

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  private readonly stageRef = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly imageRef = viewChild<ElementRef<HTMLImageElement>>('image');

  readonly minZoom = MIN_ZOOM;
  readonly maxZoom = MAX_ZOOM;
  readonly previewSize = PREVIEW_SIZE;
  readonly corners = ['nw', 'ne', 'sw', 'se'] as const;

  readonly src = signal('');
  readonly ready = signal(false);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly state = signal<CropState>(this.initialState(320, 0, 0));
  private drag: Drag | null = null;

  readonly scale = computed(() => displayScale(this.state()));
  readonly zoomPercent = computed(() => Math.round(this.state().zoom * 100));

  /** Position de l'image dans la zone de travail. */
  readonly transform = computed(() => {
    const { x, y, rotation } = this.state();
    return `translate(-50%, -50%) translate(${x}px, ${y}px) rotate(${rotation}deg) scale(${this.scale()})`;
  });

  /** Même image, ramenée à la taille de l'aperçu. */
  readonly previewTransform = computed(() => {
    const { x, y, rotation, frame } = this.state();
    const ratio = PREVIEW_SIZE / frame;
    return `translate(-50%, -50%) translate(${x * ratio}px, ${y * ratio}px) rotate(${rotation}deg) scale(${this.scale() * ratio})`;
  });

  /** Ouvre la fenêtre sur une image (fichier choisi ou photo actuelle). */
  open(source: Blob): void {
    this.release();
    this.error.set('');
    this.saving.set(false);
    this.ready.set(false);
    this.src.set(URL.createObjectURL(source));
    const element = this.dialog()?.nativeElement;
    if (element && !element.open) element.showModal();
  }

  /** Image chargée : taille réelle, cadre à 80 % de la zone de travail, image centrée. */
  onImageLoad(): void {
    const image = this.imageRef()?.nativeElement;
    if (!image?.naturalWidth) return;
    const stage = this.stageRef()?.nativeElement.clientWidth || 320;
    this.state.set(this.initialState(stage, image.naturalWidth, image.naturalHeight));
    this.ready.set(true);
  }

  onImageError(): void {
    this.error.set('Cette image ne peut pas être lue. Choisissez un autre fichier.');
  }

  setZoom(zoom: number): void {
    this.update({ zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) });
  }

  zoomBy(step: number): void {
    this.setZoom(Math.round((this.state().zoom + step) * 100) / 100);
  }

  rotate(): void {
    this.update({ rotation: (this.state().rotation + 90) % 360, x: 0, y: 0 });
  }

  reset(): void {
    const { stage, width, height } = this.state();
    this.state.set(this.initialState(stage, width, height));
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.setZoom(this.state().zoom * (1 - event.deltaY * 0.0015));
  }

  /** Flèches : déplacer ; + / − : zoomer. */
  onKeydown(event: KeyboardEvent): void {
    const step = event.shiftKey ? 30 : 8;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      const { x, y } = this.state();
      this.update({ x: x + move[0], y: y + move[1] });
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      this.zoomBy(0.1);
    } else if (event.key === '-') {
      event.preventDefault();
      this.zoomBy(-0.1);
    }
  }

  startMove(event: PointerEvent): void {
    if (!this.ready() || event.button !== 0) return;
    const { x, y } = this.state();
    this.capture(event);
    this.drag = {
      mode: 'move',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      fromX: x,
      fromY: y,
    };
  }

  startResize(event: PointerEvent): void {
    if (!this.ready() || event.button !== 0) return;
    event.stopPropagation();
    this.capture(event);
    this.drag = { mode: 'resize', pointerId: event.pointerId };
  }

  onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.mode === 'move') {
      this.update({
        x: drag.fromX + event.clientX - drag.startX,
        y: drag.fromY + event.clientY - drag.startY,
      });
      return;
    }
    // Coin tiré : le cadre reste centré, sa taille suit la distance au centre.
    const box = this.stageRef()?.nativeElement.getBoundingClientRect();
    if (!box) return;
    const half = Math.max(
      Math.abs(event.clientX - (box.left + box.width / 2)),
      Math.abs(event.clientY - (box.top + box.height / 2)),
    );
    const stage = this.state().stage;
    this.update({ frame: clamp(half * 2, stage * MIN_FRAME_RATIO, stage) });
  }

  endDrag(event: PointerEvent): void {
    if (this.drag?.pointerId === event.pointerId) this.drag = null;
  }

  /** Valider : découpe la zone du cadre et la renvoie en JPEG carré. */
  confirm(): void {
    const image = this.imageRef()?.nativeElement;
    if (!image || !this.ready() || this.saving()) return;
    this.saving.set(true);
    const state = this.state();
    const { width, height } = rotatedSize(state);

    // Image pivotée à sa taille réelle, puis la zone du cadre.
    const rotated = document.createElement('canvas');
    rotated.width = width;
    rotated.height = height;
    const rotatedContext = rotated.getContext('2d');
    const canvas = document.createElement('canvas');
    const area = cropRect(state);
    const size = Math.max(1, Math.min(OUTPUT_SIZE, Math.round(area.size)));
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!rotatedContext || !context) {
      this.fail();
      return;
    }
    rotatedContext.translate(width / 2, height / 2);
    rotatedContext.rotate((state.rotation * Math.PI) / 180);
    rotatedContext.drawImage(image, -state.width / 2, -state.height / 2);
    // Fond blanc : une image PNG transparente ne devient pas noire en JPEG.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size, size);
    context.imageSmoothingQuality = 'high';
    context.drawImage(rotated, area.x, area.y, area.size, area.size, 0, 0, size, size);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          this.fail();
          return;
        }
        this.confirmed.emit(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
        this.close();
        this.onClosed();
      },
      'image/jpeg',
      0.9,
    );
  }

  close(): void {
    this.dialog()?.nativeElement.close();
  }

  /** Fermeture (Annuler, Échap, Valider) : libère l'image. */
  onClosed(): void {
    this.drag = null;
    this.saving.set(false);
    this.release();
  }

  private fail(): void {
    this.saving.set(false);
    this.error.set('La photo n’a pas pu être préparée. Réessayez avec une autre image.');
  }

  private update(patch: Partial<CropState>): void {
    this.state.set(clampOffset({ ...this.state(), ...patch }));
  }

  private initialState(stage: number, width: number, height: number): CropState {
    return {
      stage,
      frame: Math.round(stage * 0.8),
      width,
      height,
      rotation: 0,
      zoom: 1,
      x: 0,
      y: 0,
    };
  }

  private capture(event: PointerEvent): void {
    event.preventDefault();
    (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
  }

  private release(): void {
    const url = this.src();
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    this.src.set('');
    this.ready.set(false);
  }
}
