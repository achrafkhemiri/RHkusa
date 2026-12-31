import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { DomSanitizer, SafeUrl } from '@angular/platform-browser';
import { catchError, of } from 'rxjs';
import { API_URL } from '../api';
import { AccountEventsService } from './account-events.service';
import { AuthService } from './auth.service';

export interface AccountIdentity {
  employee: { firstName: string; lastName: string; hasPhoto: boolean; photoUpdatedAt?: string | null } | null;
  company: { id: string; name: string; hasLogo: boolean } | null;
  /** Compte sans fiche (super administrateur) : nom réglé dans « Mon profil ». */
  account?: { firstName: string | null; lastName: string | null } | null;
}

/**
 * Identité de l'utilisateur connecté pour l'en-tête : nom, photo, entreprise et logo.
 * Rechargée à chaque changement d'utilisateur ; les images sont lues avec une requête authentifiée.
 */
@Injectable({ providedIn: 'root' })
export class AccountIdentityService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly baseUrl = `${API_URL}/account`;
  private readonly objectUrls: string[] = [];

  readonly identity = signal<AccountIdentity | null>(null);
  readonly photoUrl = signal<SafeUrl | null>(null);
  readonly logoUrl = signal<SafeUrl | null>(null);

  constructor() {
    effect(() => {
      const userId = this.auth.user()?.id ?? null;
      untracked(() => this.load(userId));
    });
    inject(AccountEventsService).changed$.subscribe(() => this.refresh());
  }

  /** Après un changement de photo dans le profil, par exemple. */
  refresh(): void {
    this.load(this.auth.user()?.id ?? null);
  }

  private load(userId: string | null): void {
    this.clear();
    if (!userId) return;
    this.http
      .get<AccountIdentity>(`${this.baseUrl}/identity`)
      .pipe(catchError(() => of(null)))
      .subscribe((identity) => {
        if (this.auth.user()?.id !== userId) return;
        this.identity.set(identity);
        if (identity?.employee?.hasPhoto) this.image('photo', this.photoUrl, userId);
        if (identity?.company?.hasLogo) this.image('company-logo', this.logoUrl, userId);
      });
  }

  private image(path: string, target: typeof this.photoUrl, userId: string): void {
    this.http
      // Version dans l'URL : une image remplacée n'est jamais relue depuis le cache.
      .get(`${this.baseUrl}/${path}`, { responseType: 'blob', params: { v: Date.now() } })
      .pipe(catchError(() => of(null)))
      .subscribe((blob) => {
        if (!blob || this.auth.user()?.id !== userId) return;
        const url = URL.createObjectURL(blob);
        this.objectUrls.push(url);
        target.set(this.sanitizer.bypassSecurityTrustUrl(url));
      });
  }

  private clear(): void {
    this.identity.set(null);
    this.photoUrl.set(null);
    this.logoUrl.set(null);
    for (const url of this.objectUrls.splice(0)) URL.revokeObjectURL(url);
  }
}
