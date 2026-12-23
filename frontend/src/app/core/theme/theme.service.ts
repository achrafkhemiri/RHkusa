import { Injectable, computed, signal } from '@angular/core';

export type ThemePreference = 'light' | 'dark' | 'system';

const THEME_KEY = 'rh.theme';

function readPreference(): ThemePreference {
  try {
    const saved = globalThis.localStorage?.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Thème de l'interface : clair, sombre ou celui du système.
 * Le choix est gardé d'une visite à l'autre ; index.html l'applique avant le premier affichage.
 */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly media = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.media?.matches ?? false);

  readonly preference = signal<ThemePreference>(readPreference());
  readonly isDark = computed(() =>
    this.preference() === 'system' ? this.systemDark() : this.preference() === 'dark',
  );

  constructor() {
    this.media?.addEventListener?.('change', (event) => {
      this.systemDark.set(event.matches);
      this.apply();
    });
    this.apply();
  }

  /** Bascule entre clair et sombre (le choix devient explicite). */
  toggle(): void {
    this.setPreference(this.isDark() ? 'light' : 'dark');
  }

  setPreference(preference: ThemePreference): void {
    this.preference.set(preference);
    try {
      if (preference === 'system') globalThis.localStorage?.removeItem(THEME_KEY);
      else globalThis.localStorage?.setItem(THEME_KEY, preference);
    } catch {
      // Stockage indisponible : le choix vaut pour cette page.
    }
    this.apply();
  }

  private apply(): void {
    globalThis.document?.documentElement.setAttribute('data-theme', this.isDark() ? 'dark' : 'light');
  }
}
