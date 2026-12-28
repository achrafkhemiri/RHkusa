import { Component, input } from '@angular/core';

/** Logo de l'application « Gestion RH » : pictogramme et, au besoin, son nom. */
@Component({
  selector: 'app-logo',
  template: `
    <span class="app-logo" [class.with-name]="withName()">
      <span class="logo-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <circle cx="12" cy="11" r="4" />
          <path d="M5 25c0-4.2 3.1-7 7-7s7 2.8 7 7" />
          <circle cx="22.5" cy="12.5" r="3.2" />
          <path d="M19.8 18.4c.8-.3 1.7-.4 2.7-.4 3.2 0 5.5 2.4 5.5 6" />
        </svg>
      </span>
      @if (withName()) {
        <span class="logo-name">Gestion RH<small>Ressources humaines</small></span>
      }
    </span>
  `,
  styles: `
    .app-logo {
      align-items: center;
      display: inline-flex;
      gap: 0.7rem;
    }
    .logo-mark {
      align-items: center;
      background: var(--accent-gradient);
      border-radius: 14px;
      box-shadow:
        0 10px 24px -8px color-mix(in srgb, var(--accent) 70%, transparent),
        inset 0 1px 0 rgb(255 255 255 / 25%);
      color: #fff;
      display: flex;
      height: 3rem;
      justify-content: center;
      width: 3rem;
    }
    .logo-mark svg {
      fill: none;
      height: 1.9rem;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 2.2;
      width: 1.9rem;
    }
    .logo-name {
      color: var(--text);
      display: grid;
      font-family: var(--font-display);
      font-size: 1.05rem;
      font-weight: 760;
      letter-spacing: -0.01em;
      line-height: 1.15;
      text-align: left;
    }
    .logo-name small {
      color: var(--text-3, var(--text-2));
      font-family: inherit;
      font-size: 0.74rem;
      font-weight: 600;
      letter-spacing: 0;
    }
  `,
})
export class AppLogoComponent {
  /** Affiche le nom de l'application à côté du pictogramme. */
  readonly withName = input(true);
}
