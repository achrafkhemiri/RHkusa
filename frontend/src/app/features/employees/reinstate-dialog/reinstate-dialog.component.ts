import { Component, ElementRef, afterNextRender, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { apiErrorMessage } from '../../../core/http-error';
import { ReinstatementInfo, ResignationsApiService } from '../../../core/resignations/resignations-api.service';

const todayIso = () => new Date().toISOString().slice(0, 10);
const frDay = (value: string | null | undefined) =>
  value ? new Date(value.length === 10 ? `${value}T00:00:00.000Z` : value).toLocaleDateString('fr-FR', { timeZone: 'UTC' }) : '—';

/**
 * Réactivation d'un employé parti : rappelle sa démission (date, dernier jour, clôture),
 * demande la date de retour et le motif ; tout est tracé dans l'historique du dossier.
 */
@Component({
  selector: 'app-reinstate-dialog',
  imports: [FormsModule],
  styles: `
    .reinstate-dialog { max-width: 34rem; width: calc(100% - 2rem); }
    .card { display: grid; gap: 1.1rem; padding: 1.4rem 1.5rem; }
    header { align-items: flex-start; border-bottom: 1px solid var(--accent-line); display: flex; gap: 0.9rem; padding-bottom: 1rem; }
    header > div { flex: 1; }
    header h2 { color: var(--text); font-size: 1.1rem; margin: 0; }
    header p { color: var(--text-3); font-size: 0.83rem; margin: 0.25rem 0 0; }
    .icon { align-items: center; background: var(--success-soft); border-radius: 0.75rem; color: var(--success-text); display: inline-flex; flex: none; height: 2.6rem; justify-content: center; width: 2.6rem; }
    svg { fill: none; height: 1.3rem; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.8; width: 1.3rem; }
    .close { background: transparent; border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text-2); cursor: pointer; display: inline-flex; padding: 0.4rem; }
    .recap { background: var(--surface-2); border: 1px solid var(--accent-line); border-radius: 0.65rem; display: grid; gap: 0.35rem; margin: 0; padding: 0.75rem 0.9rem; }
    .recap div { display: flex; font-size: 0.85rem; gap: 0.6rem; justify-content: space-between; }
    .recap dt { color: var(--text-3); }
    .recap dd { color: var(--text); font-weight: 650; margin: 0; text-align: right; }
    .recap-title { color: var(--text-2); font-size: 0.78rem; font-weight: 750; letter-spacing: 0.05em; margin: 0 0 0.2rem; text-transform: uppercase; }
    .field { display: grid; gap: 0.4rem; }
    .field span { color: var(--text-2); font-size: 0.84rem; font-weight: 650; }
    .field em { color: var(--warning-text); font-style: normal; }
    .field small { color: var(--text-4); font-weight: 500; }
    .field input, .field textarea { background: var(--surface); border: 1px solid var(--line); border-radius: 0.6rem; color: var(--text); font: inherit; font-size: 0.9rem; padding: 0.6rem 0.75rem; width: 100%; }
    .field textarea { min-height: 4.5rem; resize: vertical; }
    .hint { color: var(--text-3); font-size: 0.8rem; margin: 0; }
    footer { border-top: 1px solid var(--accent-line); display: flex; gap: 0.6rem; justify-content: flex-end; padding-top: 1rem; }
  `,
  template: `
    <dialog #dialog class="app-dialog reinstate-dialog" aria-labelledby="reinstate-title" (close)="closed.emit()">
      <form class="dialog-card card" (ngSubmit)="submit()">
        <header>
          <span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg></span>
          <div>
            <h2 id="reinstate-title">Réactiver {{ name() }}</h2>
            <p>La fiche et le compte de connexion sont réactivés ; le retour est tracé dans l’historique du dossier.</p>
          </div>
          <button class="close" type="button" (click)="close()" aria-label="Fermer la fenêtre" title="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </header>

        @if (error()) { <div class="notice notice-error" role="alert">{{ error() }}</div> }

        @if (info(); as data) {
          @if (data.resignation; as resignation) {
            <dl class="recap">
              <p class="recap-title">Départ précédent</p>
              <div><dt>Contrat</dt><dd>{{ resignation.contractTypeLabel || 'Non précisé' }}</dd></div>
              <div><dt>Démission</dt><dd>{{ day(resignation.noticeStartDate) }}</dd></div>
              <div><dt>Dernier jour travaillé</dt><dd>{{ day(resignation.lastWorkingDay) }}</dd></div>
              <div><dt>Procédure clôturée le</dt><dd>{{ day(resignation.closedAt) }}</dd></div>
              <div><dt>Motif du départ</dt><dd>{{ resignation.reason }}</dd></div>
            </dl>
          } @else {
            <p class="hint">Aucune démission clôturée : la fiche avait été désactivée manuellement.</p>
          }

          <label class="field" for="reinstate-date">
            <span>Date de retour <em>*</em></span>
            <input id="reinstate-date" name="returnDate" type="date" required [min]="minDate()" [ngModel]="returnDate()" (ngModelChange)="returnDate.set($event)" />
          </label>
          <label class="field" for="reinstate-reason">
            <span>Motif <small>(facultatif)</small></span>
            <textarea id="reinstate-reason" name="reason" rows="3" maxlength="500" [ngModel]="reason()" (ngModelChange)="reason.set($event)" placeholder="Ex. réembauche en CDI, retour après rétractation…"></textarea>
          </label>
        } @else if (!error()) {
          <div class="loading-card"><span class="loading-dot"></span>Chargement du dossier…</div>
        }

        <footer>
          <button class="button button-secondary" type="button" (click)="close()">Annuler</button>
          <button class="button button-primary" type="submit" [disabled]="saving() || !info() || !returnDate()">{{ saving() ? 'Réactivation…' : 'Réactiver' }}</button>
        </footer>
      </form>
    </dialog>
  `,
})
export class ReinstateDialogComponent {
  private readonly api = inject(ResignationsApiService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly employeeId = input.required<string>();
  readonly employeeName = input('');
  readonly reinstated = output<void>();
  readonly closed = output<void>();

  readonly info = signal<ReinstatementInfo | null>(null);
  readonly returnDate = signal(todayIso());
  readonly reason = signal('');
  readonly saving = signal(false);
  readonly error = signal('');
  readonly name = computed(() => {
    const employee = this.info()?.employee;
    return employee ? `${employee.firstName} ${employee.lastName}` : this.employeeName();
  });
  readonly minDate = computed(() => this.info()?.resignation?.lastWorkingDay.slice(0, 10) ?? '');

  constructor() {
    afterNextRender(() => {
      const element = this.dialog().nativeElement;
      if (!element.open) element.showModal();
      this.api.reinstatement(this.employeeId()).subscribe({
        next: (info) => {
          this.info.set(info);
          const min = this.minDate();
          if (min && this.returnDate() < min) this.returnDate.set(min);
        },
        error: (error: unknown) => this.error.set(apiErrorMessage(error, 'Impossible de charger le dossier de l’employé.')),
      });
    });
  }

  day(value: string | null | undefined): string {
    return frDay(value);
  }

  close(): void {
    this.dialog().nativeElement.close();
  }

  submit(): void {
    if (this.saving() || !this.returnDate()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.reinstate(this.employeeId(), { returnDate: this.returnDate(), reason: this.reason().trim() || undefined }).subscribe({
      next: () => {
        this.saving.set(false);
        this.reinstated.emit();
        this.close();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error, 'La fiche n’a pas pu être réactivée.'));
      },
    });
  }
}
