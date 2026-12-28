import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ProjectsApiService } from '../../../core/projects/projects-api.service';
import { ProjectRulesComponent } from './project-rules.component';

describe('ProjectRulesComponent', () => {
  let fixture: ComponentFixture<ProjectRulesComponent>;
  const api = {
    rulesOverview: jasmine.createSpy('rulesOverview').and.returnValue(
      of({
        general: { maxScrumMasters: 1, maxProductOwners: 1, allowMultipleRoles: false },
        companies: [
          { id: 'big', name: 'Grande SA', rules: { maxScrumMasters: 3, maxProductOwners: 2, allowMultipleRoles: false } },
          { id: 'start', name: 'Start-up', rules: null },
        ],
      }),
    ),
    saveRules: jasmine.createSpy('saveRules').and.callFake((rules: object) => of(rules)),
    resetCompanyRules: jasmine.createSpy('resetCompanyRules').and.returnValue(of({})),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectRulesComponent],
      providers: [provideZonelessChangeDetection(), { provide: ProjectsApiService, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(ProjectRulesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('shows which companies have their own rule', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Grande SA');
    expect(text).toContain('3 SM');
    expect(text).toContain('2 PO');
    expect(text).toContain('Règle propre');
    expect(text).toContain('Suit la règle générale');
    expect(fixture.componentInstance.generalCount()).toBe(1);
  });

  it('shows one tab per company and opens its own rule', async () => {
    const element = fixture.nativeElement as HTMLElement;
    const tabs = [...element.querySelectorAll<HTMLButtonElement>('.scope-bar [role="tab"]')];
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Général (toutes les entreprises)',
      'Grande SA ★',
      'Start-up',
    ]);
    tabs[2].click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.textContent).toContain('Règle de Start-up');
    expect(element.textContent).toContain('Personnaliser pour Start-up');
  });

  it('saves a custom rule allowing role cumulation for a start-up', () => {
    const component = fixture.componentInstance;
    component.customize('start');
    component.drafts()['start']!.allowMultipleRoles = true;
    component.save('start', 'Start-up');
    expect(api.saveRules).toHaveBeenCalledWith({
      maxScrumMasters: 1,
      maxProductOwners: 1,
      allowMultipleRoles: true,
      taskAssignerRoles: ['SCRUM_MASTER', 'PRODUCT_OWNER'],
      companyId: 'start',
    });
  });
});
