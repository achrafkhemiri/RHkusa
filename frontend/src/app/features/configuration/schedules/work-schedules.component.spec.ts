import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { WorkSchedulesComponent } from './work-schedules.component';
import { formatWeeklyHours, weeklyMinutes } from '../../../core/configuration/configuration-api.service';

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
