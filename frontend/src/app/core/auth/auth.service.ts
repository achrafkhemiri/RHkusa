import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, finalize, map, shareReplay, tap, throwError } from 'rxjs';
import { API_URL } from '../api';
import { AccountProfile, AccountUpdate, AuthResponse, AuthenticatedUser, LoginCredentials } from './auth.models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly userState = signal<AuthenticatedUser | null>(null);
  private readonly accessTokenState = signal<string | null>(null);
  private refreshRequest?: Observable<boolean>;

  readonly user = this.userState.asReadonly();
  readonly accessToken = this.accessTokenState.asReadonly();

  hasPermission(permission: string): boolean {
    return this.userState()?.permissions.includes(permission) ?? false;
  }

  /** La permission vaut-elle pour toute l'organisation (et pas seulement son périmètre) ? */
  hasFullScope(permission: string): boolean {
    const user = this.userState();
    if (!user?.permissions.includes(permission)) return false;
    return user.access?.byPermission[permission]?.all ?? true;
  }

  login(credentials: LoginCredentials): Observable<AuthenticatedUser> {
    return this.http
      .post<AuthResponse>(`${API_URL}/auth/login`, credentials, {
        withCredentials: true,
      })
      .pipe(
        tap((response) => this.setSession(response)),
        map((response) => response.user),
      );
  }

  refresh(): Observable<boolean> {
    if (!this.refreshRequest) {
      this.refreshRequest = this.http
        .post<AuthResponse>(`${API_URL}/auth/refresh`, {}, { withCredentials: true })
        .pipe(
          tap((response) => this.setSession(response)),
          map(() => true),
          catchError((error: unknown) => {
            this.clearSession();
            return throwError(() => error);
          }),
          finalize(() => {
            this.refreshRequest = undefined;
          }),
          shareReplay({ bufferSize: 1, refCount: false }),
        );
    }

    return this.refreshRequest;
  }

  /** Change le mot de passe ; la session est renouvelée avec le nouveau jeton. */
  changePassword(currentPassword: string, newPassword: string): Observable<AuthenticatedUser> {
    return this.http
      .post<AuthResponse>(
        `${API_URL}/auth/change-password`,
        { currentPassword, newPassword },
        { withCredentials: true },
      )
      .pipe(
        tap((response) => this.setSession(response)),
        map((response) => response.user),
      );
  }

  /** Identifiants de connexion et nom affiché du compte connecté. */
  account(): Observable<AccountProfile> {
    return this.http.get<AccountProfile>(`${API_URL}/auth/account`);
  }

  /** Super administrateur : nom d'utilisateur, e-mail et nom affiché ; la session est relue. */
  updateAccount(update: AccountUpdate): Observable<AccountProfile> {
    return this.http.patch<AccountProfile>(`${API_URL}/auth/account`, update).pipe(
      tap((profile) => {
        const user = this.userState();
        if (user && user.email !== profile.email) this.userState.set({ ...user, email: profile.email });
      }),
    );
  }

  logout(): Observable<void> {
    return this.http.post(`${API_URL}/auth/logout`, {}, { withCredentials: true }).pipe(
      map(() => undefined),
      tap(() => this.clearSession()),
    );
  }

  clearSession(): void {
    this.userState.set(null);
    this.accessTokenState.set(null);
  }

  private setSession(response: AuthResponse): void {
    this.accessTokenState.set(response.accessToken);
    this.userState.set(response.user);
  }
}
