import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

/**
 * Signale qu'une photo d'employé ou un logo d'entreprise a changé : l'en-tête recharge
 * l'identité de l'utilisateur connecté (sans dépendance, utilisable partout).
 */
@Injectable({ providedIn: 'root' })
export class AccountEventsService {
  private readonly changes = new Subject<void>();
  readonly changed$ = this.changes.asObservable();

  identityChanged(): void {
    this.changes.next();
  }
}
