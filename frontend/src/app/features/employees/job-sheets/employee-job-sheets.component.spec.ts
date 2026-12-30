import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import {
  JobSheetAssignment,
  JobSheetsApiService,
  JobSheetSummary,
} from '../../../core/job-sheets/job-sheets-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { EmployeeJobSheetsComponent, jobSheetHistory } from './employee-job-sheets.component';

const summary = (id: string, title: string): JobSheetSummary => ({
  id,
  code: `FCH-${id}`,
  title,
  status: 'ACTIVE',
  version: 1,
  allowDownload: true,
  updatedAt: '2026-12-01T00:00:00.000Z',
  category: { id: 'cat', name: 'Fiche de poste' },
});

const assignments: JobSheetAssignment[] = [
  {
    id: 'a1',
    sheet: summary('1', 'Poste'),
    assignedAt: '2026-12-10T09:00:00.000Z',
    assignedBy: 'Rim RH',
    removedAt: null,
    removedBy: null,
  },
  {
    id: 'a2',
    sheet: summary('2', 'Ancienne procédure'),
    assignedAt: '2026-11-01T09:00:00.000Z',
    assignedBy: 'Rim RH',
    removedAt: '2026-12-05T09:00:00.000Z',
    removedBy: 'Sami RH',
  },
];

describe('jobSheetHistory', () => {
  it('liste attributions et retraits, du plus récent au plus ancien', () => {
    expect(
      jobSheetHistory(assignments).map((event) => `${event.kind} ${event.title} ${event.by}`),
    ).toEqual([
      'assigned Poste Rim RH',
      'removed Ancienne procédure Sami RH',
      'assigned Ancienne procédure Rim RH',
    ]);
  });
});

describe('EmployeeJobSheetsComponent', () => {
  let fixture: ComponentFixture<EmployeeJobSheetsComponent>;
  const api = {
    employeeSheets: jasmine.createSpy('employeeSheets').and.returnValue(of(assignments)),
    setEmployeeSheets: jasmine.createSpy('setEmployeeSheets').and.returnValue(of([assignments[1]])),
    list: jasmine.createSpy('list').and.returnValue(of([])),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EmployeeJobSheetsComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: JobSheetsApiService, useValue: api },
        { provide: ConfirmDialogService, useValue: { confirm: () => Promise.resolve(true) } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(EmployeeJobSheetsComponent);
    fixture.componentRef.setInput('employeeId', 'emp');
    fixture.componentRef.setInput('canManage', true);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('montre les fiches en cours et l’historique', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(api.employeeSheets).toHaveBeenCalledWith('emp');
    expect(fixture.componentInstance.active().map((item) => item.id)).toEqual(['a1']);
    expect(text).toContain('Attribuée le');
    expect(text).toContain('Historique des attributions');
    expect(text).toContain('Retirée : Ancienne procédure');
  });

  it('retire une fiche en envoyant la liste restante', async () => {
    await fixture.componentInstance.removeSheet(assignments[0]);
    expect(api.setEmployeeSheets).toHaveBeenCalledWith('emp', []);
    expect(fixture.componentInstance.active()).toEqual([]);
  });
});
