import { Component, ElementRef, inject, OnInit, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import {
  catalogState,
  Course,
  COURSE_TYPE_LABELS,
  CourseRequest,
  ENROLLMENT_STATUS_LABELS,
  FOLLOW_UP_LABELS,
  followUpOf,
  hasVideo,
  personName,
  REQUEST_STATUS_LABELS,
  requestCost,
  TeamTraining,
  tndLabel,
  TrainingApiService,
  trainingError,
} from '../../../core/training/training-api.service';

type RequestsView = 'pending' | 'mine' | 'team';

/**
 * « Demandes » (RH : à traiter / mes demandes) et « Mes demandes » (employé : mes demandes,
 * puis « À valider » et « Mon équipe » pour un chef d'équipe ou un manager de département).
 */
import { PaginatorComponent, pager } from '../../../shared/pagination';
import { FocusTargetDirective, revealFocus } from '../../../shared/focus-target';
import { RequestDetailsDialogComponent } from '../request-details/request-details-dialog.component';

@Component({
  selector: 'app-training-requests',
  imports: [PaginatorComponent, FocusTargetDirective, DatePipe, FormsModule, RequestDetailsDialogComponent],
  templateUrl: './training-requests.component.html',
  styleUrls: ['../../../shared/page.scss', '../training.scss', './training-requests.component.scss'],
})
export class TrainingRequestsComponent implements OnInit {
  /** Pagination du tableau (demandes). */
  readonly requestsPager = pager(() => this.requests());
  private readonly api = inject(TrainingApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly newDialog = viewChild<ElementRef<HTMLDialogElement>>('newDialog');
  private readonly decisionDialog = viewChild<ElementRef<HTMLDialogElement>>('decisionDialog');

  readonly statusLabels = REQUEST_STATUS_LABELS;
  readonly enrollmentLabels = ENROLLMENT_STATUS_LABELS;
  readonly typeLabels = COURSE_TYPE_LABELS;
  readonly hasVideo = hasVideo;
  readonly personName = personName;
  /** Vue RH : toutes les demandes en attente (lecture seule ou gestion) ; décider reste réservé à l'étape du circuit. */
  readonly canManage = () => this.auth.hasPermission('training.all.read');

  readonly scope = signal<RequestsView>(this.auth.hasPermission('training.all.read') ? 'pending' : 'mine');
  /** Données « Mon équipe » ; null tant qu'elles ne sont pas chargées (employé seulement). */
  readonly team = signal<TeamTraining | null>(null);
  readonly openMember = signal<string | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly dialogError = signal('');
  readonly success = signal('');
  readonly requests = signal<CourseRequest[]>([]);
  readonly catalog = signal<Course[]>([]);

  readonly deciding = signal<{ request: CourseRequest; action: 'APPROVE' | 'REJECT' } | null>(null);
  decisionComment = '';
  /** Approbation finale hors catalogue : formation payante ou gratuite, montant payé. */
  purchase = { paid: null as boolean | null, amount: null as number | null };
  draft = this.emptyDraft();

  private emptyDraft() {
    return {
      kind: 'catalog' as 'catalog' | 'custom',
      courseId: '',
      title: '',
      description: '',
      provider: '',
      providerUrl: '',
      amount: null as number | null,
      /** Date et heure souhaitées (facultatives) ; lieu ou lien de réunion. */
      date: '',
      time: '',
      place: '',
      justification: '',
    };
  }

  /** Onglets déjà parcourus pour trouver la demande d'une notification. */
  private focusSearch = { id: '', tried: new Set<RequestsView>() };

  constructor() {
    // Clic sur une notification : la demande, sur la bonne page ; si l'onglet affiché ne la
    // contient pas, l'autre onglet (« À traiter » / « Mes demandes ») est essayé.
    revealFocus((id) => {
      if (this.loading() || this.scope() === 'team') return;
      if (this.requestsPager.reveal((request) => request.id === id)) return;
      const pendingAvailable = this.showPendingTab();
      untracked(() => {
        if (this.focusSearch.id !== id) this.focusSearch = { id, tried: new Set() };
        this.focusSearch.tried.add(this.scope());
        const next = (['pending', 'mine'] as const).find(
          (scope) => !this.focusSearch.tried.has(scope) && (scope === 'mine' || pendingAvailable),
        );
        if (next) this.setScope(next);
      });
    });
  }

  /** Demande affichée dans la fenêtre de détail. */
  readonly details = signal<CourseRequest | null>(null);

  openDetails(request: CourseRequest): void {
    this.details.set(request);
  }

  /** Approuver / Refuser depuis la fenêtre de détail ouvre la fenêtre de décision. */
  decideFromDetails(action: 'APPROVE' | 'REJECT'): void {
    const request = this.details();
    this.details.set(null);
    if (request) {
      this.openDecision(request, action);
    }
  }

  /** Hors catalogue approuvé avec un motif : informations d'accès. */
  hasAccess(request: CourseRequest): boolean {
    return request.isCustomRequest && request.status === 'APPROVED' && !!request.reviewComment;
  }

  readonly money = tndLabel;
  readonly cost = requestCost;
  readonly followUpOf = followUpOf;
  readonly followUpLabels = FOLLOW_UP_LABELS;

  /** L'approbation en cours clôt une demande hors catalogue : le RH saisit l'achat et les accès. */
  isPurchaseDecision(current: { request: CourseRequest; action: 'APPROVE' | 'REJECT' }): boolean {
    return current.action === 'APPROVE' && current.request.isCustomRequest && !!current.request.isFinalStep;
  }

  ngOnInit(): void {
    this.load();
    if (!this.canManage()) {
      this.loadTeam();
    }
    if (this.route.snapshot.queryParamMap.get('new')) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
      this.openNew();
    }
  }

  /** « À valider » apparaît pour un encadrant ou dès qu'une demande attend l'utilisateur. */
  showPendingTab(): boolean {
    const team = this.team();
    return this.canManage() || !!team?.isLead || (team?.pendingToValidate ?? 0) > 0;
  }

  showTeamTab(): boolean {
    return !this.canManage() && !!this.team()?.isLead;
  }

  setScope(scope: RequestsView): void {
    this.scope.set(scope);
    this.load();
  }

  titles(items: { title: string }[]): string {
    return items.map((item) => item.title).join(' · ');
  }

  toggleMember(id: string): void {
    this.openMember.update((current) => (current === id ? null : id));
  }

  private loadTeam(): void {
    this.api.team().subscribe({
      next: (team) => this.team.set(team),
      error: () => this.team.set(null),
    });
  }

  load(): void {
    if (this.scope() === 'team') {
      this.loading.set(true);
      this.error.set('');
      this.api.team().subscribe({
        next: (team) => {
          this.team.set(team);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(trainingError(error, 'Impossible de charger votre équipe.'));
          this.loading.set(false);
        },
      });
      return;
    }
    const scope = this.scope() === 'pending' ? 'pending' : 'mine';
    this.loading.set(true);
    this.error.set('');
    this.api.requests(scope).subscribe({
      next: (requests) => {
        this.requests.set(requests);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(trainingError(error, 'Impossible de charger les demandes.'));
        this.loading.set(false);
      },
    });
  }

  title(request: CourseRequest): string {
    return request.course?.title ?? request.customCourseTitle ?? '—';
  }

  // ── New request ──

  /** Catalog courses that need a request (the open ones are joined with « S'inscrire »). */
  requestable(): Course[] {
    return this.catalog().filter((course) => catalogState(course) === 'request');
  }

  openNew(): void {
    this.draft = this.emptyDraft();
    this.dialogError.set('');
    this.success.set('');
    this.api.courses().subscribe({
      next: (courses) => {
        this.catalog.set(courses);
        if (this.requestable().length === 0) {
          this.draft.kind = 'custom';
        }
        this.newDialog()?.nativeElement.showModal();
      },
      error: (error: unknown) => this.error.set(trainingError(error, 'Impossible de charger le catalogue.')),
    });
  }

  closeNew(): void {
    this.newDialog()?.nativeElement.close();
  }

  submitNew(): void {
    const draft = this.draft;
    if (draft.kind === 'catalog' && !draft.courseId) {
      this.dialogError.set('Choisissez une formation du catalogue.');
      return;
    }
    if (draft.kind === 'custom' && draft.title.trim().length < 3) {
      this.dialogError.set('Donnez un titre à la formation souhaitée (3 caractères minimum).');
      return;
    }
    if (draft.kind === 'custom' && draft.amount !== null && draft.amount < 0) {
      this.dialogError.set('Le montant ne peut pas être négatif.');
      return;
    }
    if (draft.kind === 'custom' && draft.time && !draft.date) {
      this.dialogError.set('Renseignez la date souhaitée avec son heure.');
      return;
    }
    const justification = draft.justification.trim() || undefined;
    const payload =
      draft.kind === 'catalog'
        ? { courseId: draft.courseId, justification }
        : {
            customCourseTitle: draft.title.trim(),
            customCourseDescription: draft.description.trim() || undefined,
            provider: draft.provider.trim() || undefined,
            providerUrl: draft.providerUrl.trim() || undefined,
            requestedAmount: draft.amount || undefined,
            preferredDate: draft.date || undefined,
            preferredTime: (draft.date && draft.time) || undefined,
            preferredPlace: draft.place.trim() || undefined,
            justification,
          };
    this.saving.set(true);
    this.dialogError.set('');
    this.api.createRequest(payload).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeNew();
        this.success.set('Votre demande est envoyée : elle suit le circuit de validation Formation.');
        this.setScope('mine');
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.dialogError.set(trainingError(error, "La demande n'a pas pu être envoyée."));
      },
    });
  }

  cancel(request: CourseRequest): void {
    this.api.cancelRequest(request.id).subscribe({
      next: () => {
        this.success.set(`Demande « ${this.title(request)} » annulée.`);
        this.load();
      },
      error: (error: unknown) => this.error.set(trainingError(error, "La demande n'a pas pu être annulée.")),
    });
  }

  // ── Decision ──

  openDecision(request: CourseRequest, action: 'APPROVE' | 'REJECT'): void {
    this.deciding.set({ request, action });
    this.decisionComment = '';
    this.purchase = { paid: null, amount: request.requestedAmount ?? null };
    this.dialogError.set('');
    this.success.set('');
    this.decisionDialog()?.nativeElement.showModal();
  }

  closeDecision(): void {
    this.decisionDialog()?.nativeElement.close();
  }

  confirmDecision(): void {
    const current = this.deciding();
    if (!current) {
      return;
    }
    if (current.action === 'REJECT' && this.decisionComment.trim().length < 3) {
      this.dialogError.set('Expliquez le refus en quelques mots (3 caractères minimum).');
      return;
    }
    const purchase = this.isPurchaseDecision(current);
    if (purchase) {
      if (this.purchase.paid === null) {
        this.dialogError.set('Indiquez si la formation est payante ou gratuite.');
        return;
      }
      if (this.purchase.paid && !(this.purchase.amount && this.purchase.amount > 0)) {
        this.dialogError.set('Indiquez le montant payé pour la formation.');
        return;
      }
      if (this.decisionComment.trim().length < 3) {
        this.dialogError.set('Renseignez le motif : les informations d’accès que l’employé recevra.');
        return;
      }
    }
    this.saving.set(true);
    this.api
      .decideRequest(current.request.id, {
        action: current.action,
        comment: this.decisionComment.trim() || undefined,
        ...(purchase
          ? {
              isPaid: !!this.purchase.paid,
              paidAmount: this.purchase.paid ? (this.purchase.amount ?? undefined) : undefined,
            }
          : {}),
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.closeDecision();
          const who = personName(current.request.requester);
          this.success.set(
            current.action === 'APPROVE'
              ? purchase
                ? `Demande de ${who} approuvée : le motif et les informations d’accès lui ont été envoyés.`
                : current.request.isFinalStep === false
                  ? `Étape validée : la demande de ${who} passe à l’étape suivante.`
                  : `Demande de ${who} approuvée${current.request.course ? ' : inscription créée' : ''}.`
              : `Demande de ${who} refusée.`,
          );
          this.load();
          if (!this.canManage()) {
            this.loadTeam();
          }
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.dialogError.set(trainingError(error, "La décision n'a pas pu être enregistrée."));
        },
      });
  }
}
