import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ProjectRules, ProjectsApiService, ProjectType } from '../../../core/projects/projects-api.service';
import { ConfirmDialogService } from '../../../shared/confirm-dialog/confirm-dialog.service';
import { ProjectRulesComponent } from './project-rules.component';

const scrum: ProjectType = {
  key: 'SCRUM',
  name: 'Agile / Scrum',
  description: null,
  isActive: true,
  frames: [
    { key: 'SCRUM_MASTER', label: 'Scrum Master', min: 0, max: 1, canEditProject: true },
    { key: 'PRODUCT_OWNER', label: 'Product Owner', min: 0, max: 1, canEditProject: true },
  ],
  objectiveMode: 'OPTIONAL',
  objectiveLabel: 'Objectif produit',
  objectiveKind: 'TEXT',
  objectiveTemplates: [],
  taskAssignerRoles: ['SCRUM_MASTER', 'PRODUCT_OWNER'],
};
const audit: ProjectType = {
  ...scrum,
  key: 'AUDIT',
  name: 'Audit',
  frames: [{ key: 'AUDIT_LEAD', label: 'Responsable d’audit', min: 1, max: 1, canEditProject: true }],
  objectiveMode: 'REQUIRED',
  taskAssignerRoles: ['AUDIT_LEAD'],
};

describe('ProjectRulesComponent', () => {
  let fixture: ComponentFixture<ProjectRulesComponent>;
  const general: ProjectRules = { allowMultipleRoles: false, projectTypes: [scrum] };
  const api = {
    rulesOverview: jasmine.createSpy('rulesOverview').and.returnValue(
      of({
        general,
        companies: [
          { id: 'big', name: 'Grande SA', rules: { allowMultipleRoles: false, projectTypes: [scrum, audit] } },
          { id: 'start', name: 'Start-up', rules: null },
        ],
      }),
    ),
    saveRules: jasmine.createSpy('saveRules').and.callFake((rules: object) => of(rules)),
    resetCompanyRules: jasmine.createSpy('resetCompanyRules').and.returnValue(of({})),
  };
  const confirm = { confirm: jasmine.createSpy('confirm').and.resolveTo(true) };

  beforeEach(async () => {
    api.saveRules.calls.reset();
    await TestBed.configureTestingModule({
      imports: [ProjectRulesComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectsApiService, useValue: api },
        { provide: ConfirmDialogService, useValue: confirm },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProjectRulesComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('montre les entreprises qui ont leur règle et leurs types de projets', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Grande SA');
    expect(text).toContain('2 type(s) de projet');
    expect(text).toContain('Audit');
    expect(text).toContain('Règle propre');
    expect(text).toContain('Suit la règle générale');
    expect(fixture.componentInstance.generalCount()).toBe(1);
  });

  it('affiche un onglet par entreprise et ouvre sa règle', async () => {
    const element = fixture.nativeElement as HTMLElement;
    const tabs = [...element.querySelectorAll<HTMLButtonElement>('.scope-bar [role="tab"]')];
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual([
      'Général (toutes les entreprises)',
      'Grande SA ★',
      'Start-up',
    ]);
    tabs[2].click();
    await fixture.whenStable();
    expect(element.textContent).toContain('Règle de Start-up');
    expect(element.textContent).toContain('Personnaliser pour Start-up');
  });

  it('édite les cadres d’un type : bornes, obligatoire, illimité', async () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Dénominations des cadres');
    const component = fixture.componentInstance;
    const type = component.general.projectTypes[0];
    component.addFrame(type, 'Référent technique');
    const added = type.frames[2];
    component.toggleRequired(added, { target: { checked: true } } as unknown as Event);
    expect(added.min).toBe(1);
    component.toggleUnlimited(added, { target: { checked: true } } as unknown as Event);
    expect(added.max).toBeNull();
    component.setMin(type.frames[0], 3);
    expect(type.frames[0].max).toBe(3);
    // Retirer un cadre le retire aussi de « Qui assigne les tâches ».
    component.removeFrame(type, type.frames[0]);
    expect(type.taskAssignerRoles).toEqual(['PRODUCT_OWNER']);
  });

  it('ajoute un type et enregistre une règle propre avec cumul des rôles', () => {
    const component = fixture.componentInstance;
    component.customize('start');
    const draft = component.drafts()['start']!;
    draft.allowMultipleRoles = true;
    component.addType(draft);
    expect(draft.projectTypes.length).toBe(2);
    expect(draft.projectTypes[1].frames[0].label).toBe('Chef de projet');
    component.save('start', 'Start-up');
    const [payload] = api.saveRules.calls.mostRecent().args as [ProjectRules & { companyId: string }];
    expect(payload.companyId).toBe('start');
    expect(payload.allowMultipleRoles).toBeTrue();
    expect(payload.projectTypes.map((type) => type.name)).toEqual(['Agile / Scrum', 'Nouveau type']);
    // La règle générale n'est pas modifiée par la copie.
    expect(component.general.projectTypes.length).toBe(1);
  });

  it('refuse de supprimer le dernier type actif', async () => {
    const component = fixture.componentInstance;
    await component.removeType(component.general, component.general.projectTypes[0]);
    expect(component.general.projectTypes.length).toBe(1);
    expect(component.error()).toContain('au moins un type');
  });
});
