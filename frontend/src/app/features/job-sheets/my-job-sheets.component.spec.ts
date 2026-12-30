import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { JobSheetsApiService, MyJobSheet } from '../../core/job-sheets/job-sheets-api.service';
import { MyJobSheetsComponent } from './my-job-sheets.component';

function mine(overrides: Partial<MyJobSheet>): MyJobSheet {
  return {
    id: 'id',
    code: 'FCH-001',
    title: 'Fiche',
    status: 'ACTIVE',
    version: 1,
    allowDownload: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    assignedAt: '2026-12-02T00:00:00.000Z',
    category: { id: 'cat', name: 'Fiche de poste' },
    contentHtml: '<p>Texte</p>',
    ...overrides,
  };
}

describe('MyJobSheetsComponent', () => {
  let fixture: ComponentFixture<MyJobSheetsComponent>;
  const sheets = [
    mine({
      id: 'poste',
      title: 'Fiche de poste — Comptable',
      contentHtml: '<h2>Missions</h2><p>Tenir la comptabilité.</p>',
    }),
    mine({
      id: 'proc',
      code: 'FCH-002',
      title: 'Procédure de clôture',
      allowDownload: false,
      category: { id: 'p', name: 'Procédures' },
      contentHtml: '<ol><li>Vérifier les écritures</li><li>Clôturer la période</li></ol>',
    }),
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyJobSheetsComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: JobSheetsApiService, useValue: { mine: () => of(sheets) } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(MyJobSheetsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('liste mes fiches par catégorie et lit la fiche choisie', async () => {
    expect(text()).toContain('Fiche de poste — Comptable');
    expect(text()).toContain('Procédures');
    fixture.componentInstance.select('poste');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(text()).toContain('Tenir la comptabilité.');
    expect(text()).toContain('Imprimer / PDF');
  });

  it('cherche dans le contenu (sans accents) et surligne les résultats', async () => {
    fixture.componentInstance.setQuery('ecritures');
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.selected()?.id).toBe('proc');
    expect(element.querySelectorAll('.index-item').length).toBe(1);
    expect(element.querySelector('mark.search-hit')?.textContent).toBe('écritures');
  });

  it('n’offre pas l’impression quand la fiche ne l’autorise pas', async () => {
    fixture.componentInstance.select('proc');
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.sheet-reader')?.classList).toContain('is-protected');
    expect(element.querySelector('.reader-heading .button-primary')).toBeNull();
  });
});
