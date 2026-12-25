import { Injectable, PLATFORM_ID, effect, inject, signal, untracked } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Subject } from 'rxjs';
import type { Socket } from 'socket.io-client';
import { API_URL } from '../api';
import { AuthService } from '../auth/auth.service';
import { AppNotification } from './notifications-api.service';

/**
 * Notifications en temps réel (WebSocket, Socket.IO). La connexion suit le jeton d'accès :
 * ouverte à la connexion, renouvelée avec le jeton rafraîchi, fermée à la déconnexion.
 * La bibliothèque est chargée à la demande, dans le navigateur seulement (hors rendu serveur).
 */
@Injectable({ providedIn: 'root' })
export class NotificationsRealtimeService {
  private readonly auth = inject(AuthService);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  /** Numéro de la dernière demande de connexion : une demande dépassée est abandonnée. */
  private generation = 0;
  private socket: Socket | null = null;
  private readonly connectedState = signal(false);
  private readonly createdSubject = new Subject<AppNotification>();
  private readonly changedSubject = new Subject<void>();

  /** Vrai tant que le serveur peut pousser les notifications. */
  readonly connected = this.connectedState.asReadonly();
  /** Une nouvelle notification pour ce compte. */
  readonly created$ = this.createdSubject.asObservable();
  /** Des notifications ont changé (lues depuis un autre onglet ou appareil). */
  readonly changed$ = this.changedSubject.asObservable();

  constructor() {
    effect((onCleanup) => {
      const token = this.auth.accessToken();
      untracked(() => this.connect(token));
      onCleanup(() => this.disconnect());
    });
  }

  private connect(token: string | null): void {
    this.disconnect();
    if (!token || !this.isBrowser) return;
    const generation = this.generation;
    import('socket.io-client')
      .then(({ io }) => {
        if (generation === this.generation) this.open(io, token);
      })
      .catch(() => this.connectedState.set(false));
  }

  private open(io: typeof import('socket.io-client').io, token: string): void {
    const socket = io(`${API_URL}/notifications`, {
      auth: { token },
      transports: ['websocket'],
      withCredentials: true,
      reconnectionDelayMax: 30_000,
    });
    socket.on('connect', () => this.connectedState.set(true));
    socket.on('disconnect', () => this.connectedState.set(false));
    socket.on('connect_error', () => this.connectedState.set(false));
    socket.on('notification', (notification: AppNotification) =>
      this.createdSubject.next(notification),
    );
    socket.on('notifications:changed', () => this.changedSubject.next());
    this.socket = socket;
  }

  private disconnect(): void {
    this.generation++;
    if (!this.socket) return;
    this.socket.removeAllListeners();
    this.socket.disconnect();
    this.socket = null;
    this.connectedState.set(false);
  }
}
