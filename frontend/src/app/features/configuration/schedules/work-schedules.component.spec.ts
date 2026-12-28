import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpTestingController } from '@angular/common/http/testing';
import { scheduleTreeLists, WorkSchedulesComponent } from './work-schedules.component';
import {
  formatWeeklyHours,
  SchedulePeople,
  weeklyMinutes,
  WorkSchedulePayload,
} from '../../../core/configuration/configuration-api.service';
import { API_URL } from '../../../core/api';
import { buildAudienceTree, employeesUnder } from '../../leaves/calendar/audience-tree';

// Organisation fictive : deux entreprises, une équipe chez A.
const people: SchedulePeople = {
  companies: [
    { id: 'A', name: 'Société A' },
    { id: 'B', name: 'Société B' },
  ],
  branches: [{ id: 'b1', name: 'Agence', companyId: 'A' }],
  departments: [{ id: 'd1', name: 'Production', branchId: 'b1', companyId: 'A' }],
  teams: [{ id: 't1', name: 'Week-end', departmentId: 'd1' }],
  employees: [
    { id: 'e1', employeeNumber: 'E-1', name: 'Ali Demo', group: null, companyId: 'A', branchId: 'b1', departmentId: 'd1', teamId: 't1', workScheduleId: null },
    { id: 'e2', employeeNumber: 'E-2', name: 'Bea Demo', group: null, companyId: 'A', branchId: 'b1', departmentId: 'd1', teamId: 't1', workScheduleId: 'old' },
    { id: 'e3', employeeNumber: 'E-3', name: 'Cyl Demo', group: null, companyId: 'B', branchId: null, departmentId: null, teamId: null, workScheduleId: null },
  ],
};

describe('WorkSchedulesComponent — horaire spécifique', () => {
  it('ne montre que l’entreprise de l’horaire, avec l’horaire spécifique actuel de chacun', () => {
    const lists = scheduleTreeLists(people, 'A', new Map([['old', 'Repos le jeudi']]), null);
    expect(lists.companies!.map((item) => item.id)).toEqual(['A']);
    expect(lists.employees.map((item) => item.id)).toEqual(['e1', 'e2']);
    expect(lists.employees[1].employeeNumber).toBe('E-2 · Repos le jeudi');
    // En modifiant cet horaire, ses propres employés ne sont pas signalés.
    expect(scheduleTreeLists(people, 'A', new Map([['old', 'Repos le jeudi']]), 'old').employees[1].employeeNumber).toBe('E-2');
  });

  it('affecte tous les employés actuels d’une équipe cochée', () => {
    const roots = buildAudienceTree(scheduleTreeLists(people, '', new Map(), null));
    expect(employeesUnder(roots, ['t1', 'e3', 'e1']).sort()).toEqual(['e1', 'e2', 'e3']);
  });

  it('envoie un horaire spécifique sans dates, avec ses employés', () => {
    TestBed.configureTestingModule({
      imports: [WorkSchedulesComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    const component = TestBed.createComponent(WorkSchedulesComponent).componentInstance;
    const http = TestBed.inject(HttpTestingController);
    component.openCreate('specific');
    http.expectOne(`${API_URL}/configuration/work-schedules/people`).flush(people);
    component.setCompany('A');
    component.form.name = 'Repos le jeudi';
    component.form.workingDays = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
    component.form.targetIds = ['t1'];
    expect(component.assignedCount()).toBe(2);
    expect(component.movingLabel()).toBe('Bea Demo (autre horaire)');

    component.save();
    const request = http.expectOne(`${API_URL}/configuration/work-schedules`);
    const body = request.request.body as WorkSchedulePayload;
    expect(body.isSpecific).toBeTrue();
    expect(body.isStandard).toBeFalse();
    expect(body.companyId).toBe('A');
    expect(body.startDate).toBeNull();
    expect(body.employeeIds!.sort()).toEqual(['e1', 'e2']);
  });
});

describe('WorkSchedulesComponent — régime horaire', () => {
  let component: WorkSchedulesComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [WorkSchedulesComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting()],
    });
    component = TestBed.createComponent(WorkSchedulesComponent).componentInstance;
  });

  it('préremplit les jours et heures du régime 48 h (6 jours × 8 h)', () => {
    component.applyRegime('REGIME_48H');
    expect(component.form.workingDays.length).toBe(6);
    expect(component.formWeeklyLabel()).toBe('48 h');
    expect(component.regimeProblem()).toBe('');
  });

  it('signale une semaine qui dépasse le plafond du régime 40 h', () => {
    component.applyRegime('REGIME_48H');
    component.form.regime = 'REGIME_40H';
    expect(component.regimeProblem()).toBe('Dépasse 40 h');
  });

  it('tient compte des horaires particuliers par jour', () => {
    const minutes = weeklyMinutes({
      workingDays: ['MONDAY', 'SATURDAY'],
      startTime: '08:00',
      endTime: '12:00',
      hasDoubleSession: true,
      afternoonStartTime: '13:00',
      afternoonEndTime: '17:30',
      dayOverrides: [{ day: 'SATURDAY', startTime: '08:00', endTime: '12:00', hasDoubleSession: false }],
    });
    expect(formatWeeklyHours(minutes)).toBe('12 h 30');
  });
});
