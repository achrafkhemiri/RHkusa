import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { Resignation, ResignationsApiService, ruleSummary } from '../../core/resignations/resignations-api.service';
import { ConfirmDialogService } from '../../shared/confirm-dialog/confirm-dialog.service';
import { ResignationsComponent, explainProcedure } from './resignations.component';

const notice: Resignation = {
  id: 'res-1',
  status: 'NOTICE',
  initiatedBy: 'EMPLOYEE',
  contractTypeLabel: 'CDI',
  noticeDays: 30,
  handoverDays: 15,
  reason: 'Nouvelle opportunité',
  noticeStartDate: '2027-01-01T00:00:00.000Z',
  lastWorkingDay: '2027-01-31T00:00:00.000Z',
  handoverStartDate: '2027-01-16T00:00:00.000Z',
  handoverEndDate: '2027-01-31T00:00:00.000Z',
  handoverTasks: [
    { id: 't1', label: 'Transmettre les dossiers en cours', done: true, doneAt: '2027-01-17T00:00:00.000Z' },
    { id: 't2', label: 'Former le remplaçant', done: false },
  ],
  reviewedAt: '2027-01-02T00:00:00.000Z',
  createdAt: '2027-01-01T08:00:00.000Z',
  canManage: true,
  readyToClose: false,
  employee: { id: 'emp-1', employeeNumber: 'EMP-0004', firstName: 'Islem', lastName: 'Test', status: 'ACTIVE' },
};

describe('ResignationsComponent', () => {
  async function render() {
    const api = jasmine.createSpyObj<ResignationsApiService>('ResignationsApiService', [
      'mine', 'all', 'toApprove', 'candidates', 'preview', 'create', 'start', 'decide', 'update', 'close', 'cancel',
    ]);
    api.mine.and.returnValue(of([]));
    api.all.and.returnValue(of([notice]));
    api.toApprove.and.returnValue(of([]));
    api.candidates.and.returnValue(of([
      { id: 'emp-1', employeeNumber: 'EMP-0004', firstName: 'Islem', lastName: 'Test', contractType: 'CDI', noticeDays: 30, handoverDays: 15, configured: false, hasOpenProcedure: true },
      { id: 'emp-2', employeeNumber: 'EMP-0007', firstName: 'Ala', lastName: 'Mesfar', contractType: 'SIVP', noticeDays: 0, handoverDays: 0, configured: false, hasOpenProcedure: false },
    ]));
    api.update.and.callFake((_id, payload) => of({ ...notice, handoverTasks: payload.handoverTasks ?? notice.handoverTasks }));
    api.start.and.returnValue(of(notice));
    api.close.and.returnValue(of({ ...notice, status: 'CLOSED' }));
    const confirm = jasmine.createSpyObj<ConfirmDialogService>('ConfirmDialogService', ['confirm', 'ask']);
    confirm.ask.and.resolveTo('Solde remis');
    await TestBed.configureTestingModule({
      imports: [ResignationsComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: ResignationsApiService, useValue: api },
        { provide: ConfirmDialogService, useValue: confirm },
        { provide: AuthService, useValue: { hasPermission: () => true } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ResignationsComponent);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...element.querySelectorAll('button')].find((item) => item.textContent?.trim() === text) as HTMLButtonElement;
    return { fixture, api, confirm, element, button, component: fixture.componentInstance };
  }

  it('résume la règle du contrat', () => {
    expect(ruleSummary({ noticeDays: 0, handoverDays: 0 })).toBe('Sans préavis : départ possible le jour même');
    expect(ruleSummary({ noticeDays: 30, handoverDays: 15 })).toBe('Préavis de 30 jours, dont 15 jours de passation');
  });

  it('explique la procédure selon le contrat', () => {
    const sivp = explainProcedure('SIVP', { noticeDays: 0, handoverDays: 0 }, '2026-12-30', undefined, 'employee');
    expect(sivp.title).toBe('Contrat SIVP — sans préavis');
    expect(sivp.steps[0]).toContain('quitter l’entreprise le jour même');
    expect(sivp.steps[1]).toContain('reste de salaire');
    expect(sivp.steps).toHaveSize(2);

    const cdi = explainProcedure('CDI', { noticeDays: 30, handoverDays: 20, configured: true }, '2027-01-01', undefined, 'hr');
    expect(cdi.title).toBe('Contrat CDI — préavis d’un mois (30 jours)');
    expect(cdi.steps[1]).toContain('du 01/01/2027 au 31/01/2027');
    expect(cdi.steps[2]).toContain('20 jours de fin de préavis : du 11/01/2027 au 31/01/2027');
    expect(cdi.note).toContain('fixées par l’entreprise');
  });

  it('liste les procédures en préavis avec l’avancement de la passation', async () => {
    const { element } = await render();
    expect(element.textContent).toContain('Procédures de démission');
    expect(element.textContent).toContain('Islem Test');
    expect(element.textContent).toContain('1 / 2 tâches');
    expect(element.textContent).toContain('31/01/2027');
  });

  it('montre les étapes : dépôt, validation, préavis, passation, clôture', async () => {
    const { component } = await render();
    const steps = component.timeline(notice);
    expect(steps.map((step) => step.title)).toEqual([
      'Démission déposée',
      'Validation',
      'Préavis',
      'Passation des responsabilités',
      'Clôture',
    ]);
    expect(steps[1].detail).toContain('Acceptée le 02/01/2027');
    expect(steps[3].detail).toContain('1 / 2 tâches');
  });

  it('contrat sans passation : ni étape, ni dates, ni remplaçant de passation', async () => {
    const { fixture, element, component } = await render();
    const noHandover: Resignation = {
      ...notice,
      contractTypeLabel: 'SIVP',
      noticeDays: 0,
      handoverDays: 0,
      handoverStartDate: null,
      handoverEndDate: null,
      handoverTasks: [{ id: 't1', label: 'Restituer le matériel, les badges et les clés', done: false }],
    };
    expect(component.timeline(noHandover).map((step) => step.title)).not.toContain('Passation des responsabilités');
    component.openFollow(noHandover);
    await fixture.whenStable();
    expect(element.querySelector('#follow-last')).not.toBeNull();
    expect(element.querySelector('#follow-handover-start')).toBeNull();
    expect(element.querySelector('#follow-successor')).toBeNull();
    expect(element.textContent).toContain('Tâches de départ · 0 / 1');
  });

  it('les RH lancent une procédure : seuls les employés sans procédure en cours sont proposés', async () => {
    const { fixture, api, element, button, component } = await render();
    button('Lancer une procédure').click();
    await fixture.whenStable();
    const options = [...element.querySelectorAll<HTMLOptionElement>('#resignation-employee option')];
    expect(options.find((option) => option.value === 'emp-1')?.disabled).toBeTrue();

    component.startEmployeeId.set('emp-2');
    component.startDate.set('2027-01-10');
    component.startReason.set('Lettre remise ce jour');
    await fixture.whenStable();
    // SIVP : départ le jour même.
    expect(component.startPlan()?.last).toBe('2027-01-10');
    expect(element.textContent).toContain('Contrat SIVP — sans préavis');
    button('Lancer la procédure').click();
    expect(api.start).toHaveBeenCalledWith({
      employeeId: 'emp-2',
      reason: 'Lettre remise ce jour',
      noticeStartDate: '2027-01-10',
      desiredLastDay: undefined,
    });
  });

  it('suivi : coche une tâche, désigne un remplaçant, puis clôture', async () => {
    const { fixture, api, confirm, element, button, component } = await render();
    component.openFollow(notice);
    await fixture.whenStable();
    expect(element.textContent).toContain('Passation des responsabilités · 1 / 2');

    component.toggleTask(1);
    component.editSuccessor.set('emp-2');
    button('Enregistrer').click();
    expect(api.update).toHaveBeenCalledWith('res-1', jasmine.objectContaining({
      lastWorkingDay: '2027-01-31',
      successorEmployeeId: 'emp-2',
      handoverTasks: [
        { id: 't1', label: 'Transmettre les dossiers en cours', done: true },
        { id: 't2', label: 'Former le remplaçant', done: true },
      ],
    }));

    await fixture.whenStable();
    button('Clôturer la procédure').click();
    await fixture.whenStable();
    expect(confirm.ask).toHaveBeenCalledWith(jasmine.objectContaining({ title: 'Clôturer définitivement la procédure ?' }));
    expect(api.close).toHaveBeenCalledWith('res-1', 'Solde remis');
  });
});
