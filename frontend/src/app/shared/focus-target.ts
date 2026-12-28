import {
  DestroyRef,
  Directive,
  ElementRef,
  Injectable,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/** Paramètre d'adresse qui désigne l'élément à montrer : `?focus=<id>`. */
export const FOCUS_PARAM = 'focus';
/** Durée de la surbrillance. */
export const FOCUS_HIGHLIGHT_MS = 2_000;
/** Classe posée pendant la surbrillance (styles globaux, styles.scss). */
export const FOCUS_HIGHLIGHT_CLASS = 'focus-highlight';

/**
 * Élément à montrer après un clic sur une notification. L'identifiant vient de l'adresse
 * (`?focus=`) ; la page choisit le bon onglet ou la bonne page de son tableau, puis la
 * directive `appFocusTarget` fait défiler jusqu'à l'élément et le met en surbrillance.
 */
@Injectable({ providedIn: 'root' })
export class FocusTargetService {
  private readonly router = inject(Router);
  private readonly idState = signal<string | null>(this.read());
  private scrolled = false;
  private clearTimer?: ReturnType<typeof setTimeout>;

  /** Identifiant visé, ou null. */
  readonly id = this.idState.asReadonly();

  constructor() {
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe(() => {
      const id = this.read();
      if (id !== this.idState()) {
        this.scrolled = false;
        this.idState.set(id);
      }
    });
  }

  /** Vrai si l'un des identifiants est celui visé. */
  matches(ids: readonly (string | null | undefined)[]): boolean {
    const id = this.idState();
    return !!id && ids.includes(id);
  }

  /** Défile jusqu'à l'élément (le premier trouvé) et le met en surbrillance 2 s. */
  highlight(element: HTMLElement): void {
    element.classList.remove(FOCUS_HIGHLIGHT_CLASS);
    // Relance l'animation si l'élément était déjà surligné.
    void element.offsetWidth;
    element.classList.add(FOCUS_HIGHLIGHT_CLASS);
    setTimeout(() => element.classList.remove(FOCUS_HIGHLIGHT_CLASS), FOCUS_HIGHLIGHT_MS);
    if (!this.scrolled) {
      this.scrolled = true;
      // Après l'affichage (changement de page du tableau, ouverture d'une fenêtre…).
      setTimeout(() => element.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    }
    // Une fois montré, l'identifiant est retiré de l'adresse : actualiser la page ne
    // surligne plus, et un nouveau clic sur la même notification refonctionne.
    clearTimeout(this.clearTimer);
    this.clearTimer = setTimeout(() => this.clear(), 300);
  }

  /** Oublie l'élément visé et retire `?focus=` de l'adresse. */
  clear(): void {
    clearTimeout(this.clearTimer);
    if (!this.idState()) return;
    this.idState.set(null);
    const tree = this.router.parseUrl(this.router.url);
    if (FOCUS_PARAM in tree.queryParams) {
      const { [FOCUS_PARAM]: _removed, ...rest } = tree.queryParams;
      tree.queryParams = rest;
      void this.router.navigateByUrl(tree, { replaceUrl: true });
    }
  }

  private read(): string | null {
    const value = this.router.parseUrl(this.router.url).queryParams[FOCUS_PARAM];
    return typeof value === 'string' && value ? value : null;
  }
}

/**
 * Marque l'élément d'une liste : `<tr [appFocusTarget]="request.id">` ou plusieurs
 * identifiants (`[appFocusTarget]="[enrollment.id, enrollment.course.id]"`).
 */
@Directive({ selector: '[appFocusTarget]' })
export class FocusTargetDirective {
  readonly appFocusTarget = input.required<string | readonly (string | null | undefined)[]>();
  private readonly focus = inject(FocusTargetService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly ids = computed(() => {
    const value = this.appFocusTarget();
    return typeof value === 'string' ? [value] : value;
  });

  /** Identifiant déjà montré par cet élément : une seule surbrillance par clic. */
  private shown: string | null = null;

  constructor() {
    const ref = effect(() => {
      const id = this.focus.id();
      // Identifiant retiré : un nouveau clic sur la même notification surligne à nouveau.
      if (!id) this.shown = null;
      if (!id || id === this.shown || !this.focus.matches(this.ids())) return;
      this.shown = id;
      untracked(() => this.focus.highlight(this.element.nativeElement));
    });
    inject(DestroyRef).onDestroy(() => ref.destroy());
  }
}

/**
 * Pour une page : appelle `reveal(id)` chaque fois que l'identifiant visé ou les données
 * changent, tant que l'élément n'a pas été montré. `reveal` choisit l'onglet, le filtre ou la
 * page du tableau qui contient l'élément.
 */
export function revealFocus(reveal: (id: string) => void): void {
  const focus = inject(FocusTargetService);
  effect(() => {
    const id = focus.id();
    if (id) reveal(id);
  });
}
