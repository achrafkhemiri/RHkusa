import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { EmployeesApiService } from '../../../core/employees/employees-api.service';
import { JobSheet, JobSheetsApiService } from '../../../core/job-sheets/job-sheets-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { JobSheetsConfigComponent } from './job-sheets-config.component';

function sheet(overrides: Partial<JobSheet>): JobSheet {
  return {
    id: 'id',
    code: 'FCH-001',
    title: 'Fiche',
    status: 'ACTIVE',
    version: 1,
    allowDownload: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    category: { id: 'poste', name: 'Fiche de poste' },
    categoryId: 'poste',
    roleIds: [],
    departmentIds: [],
    qualificationIds: [],
    assignedCount: 0,
    ...overrides,
  };
}

describe('JobSheetsConfigComponent', () => {
  let fixture: ComponentFixture<JobSheetsConfigComponent>;
  const sheets = [
    sheet({ id: 'a', title: 'Comptable', assignedCount: 3 }),
    sheet({
      id: 'b',
      code: 'FCH-002',
      title: 'Clôture mensuelle',
      status: 'DRAFT',
      category: { id: 'proc', name: 'Procédures' },
      categoryId: 'proc',
    }),
    sheet({ id: 'c', code: 'FCH-003', title: 'Ancienne règle', status: 'ARCHIVED' }),
  ];
  const api = {
    list: jasmine.createSpy('list').and.returnValue(of(sheets)),
    categories: jasmine.createSpy('categories').and.returnValue(
      of([
        { id: 'poste', name: 'Fiche de poste', position: 0, sheetCount: 2 },
        { id: 'proc', name: 'Procédures', position: 1, sheetCount: 1 },
      ]),
    ),
    update: jasmine.createSpy('update').and.returnValue(of({})),
    create: jasmine.createSpy('create').and.returnValue(of({})),
  };
  const confirm = { confirm: jasmine.createSpy('confirm').and.resolveTo(true) };

  async function setup(permissions: string[]) {
    await TestBed.configureTestingModule({
      imports: [JobSheetsConfigComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: JobSheetsApiService, useValue: api },
        {
          provide: EmployeesApiService,
          useValue: { referenceData: () => of({ roles: [], departments: [], qualifications: [] }) },
        },
        { provide: AuthService, useValue: { user: signal({ permissions }) } },
        { provide: ConfirmDialogService, useValue: confirm },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(JobSheetsConfigComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('regroupe les fiches par catégorie et filtre par statut', async () => {
    await setup(['jobsheet.read', 'jobsheet.manage']);
    expect(text()).toContain('Comptable');
    expect(text()).toContain('3 employés');
    expect(fixture.componentInstance.groups().map((group) => group.category.name)).toEqual([
      'Fiche de poste',
      'Procédures',
    ]);
    fixture.componentInstance.status.set('DRAFT');
    expect(fixture.componentInstance.filtered().map((item) => item.id)).toEqual(['b']);
    fixture.componentInstance.status.set('ALL');
    fixture.componentInstance.query.set('cloture');
    expect(fixture.componentInstance.filtered().map((item) => item.id)).toEqual(['b']);
  });

  it('archive une fiche après confirmation', async () => {
    await setup(['jobsheet.read', 'jobsheet.manage']);
    await fixture.componentInstance.setStatus(sheets[0], 'ARCHIVED');
    expect(api.update).toHaveBeenCalledWith('a', { status: 'ARCHIVED' });
  });

  it('refuse d’enregistrer une fiche sans contenu', async () => {
    await setup(['jobsheet.read', 'jobsheet.manage']);
    fixture.componentInstance.patch({
      title: 'Nouvelle',
      categoryId: 'poste',
      contentHtml: '<p><br></p>',
    });
    fixture.componentInstance.save();
    expect(fixture.componentInstance.formError()).toBe('Rédigez le contenu de la fiche.');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('en lecture seule, aucune action de gestion', async () => {
    await setup(['jobsheet.read']);
    expect(text()).not.toContain('Nouvelle fiche');
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('[aria-label="Archiver"]'),
    ).toBeNull();
  });
});
