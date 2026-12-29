import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import {
  AppliedProjectRules,
  ProjectPayload,
  ProjectsApiService,
  ProjectType,
} from '../../../core/projects/projects-api.service';
import { ProjectListComponent } from './project-list.component';

const audit: ProjectType = {
  key: 'AUDIT',
  name: 'Audit',
  description: 'Mission d’audit',
  isActive: true,
  frames: [
    { key: 'AUDIT_LEAD', label: 'Responsable d’audit', min: 1, max: 1, canEditProject: true },
    { key: 'AUDITOR', label: 'Auditeur', min: 0, max: null, canEditProject: false },
  ],
  objectiveMode: 'REQUIRED',
  objectiveLabel: 'Périmètre de l’audit',
  objectiveKind: 'TEXT',
  objectiveTemplates: ['Contrôle des achats'],
  taskAssignerRoles: ['AUDIT_LEAD'],
};
const scrum: ProjectType = {
  ...audit,
  key: 'SCRUM',
  name: 'Agile / Scrum',
  frames: [
    { key: 'SCRUM_MASTER', label: 'Scrum Master', min: 0, max: 1, canEditProject: true },
    { key: 'PRODUCT_OWNER', label: 'Product Owner', min: 0, max: 1, canEditProject: true },
  ],
  objectiveMode: 'OPTIONAL',
  objectiveTemplates: [],
  taskAssignerRoles: ['SCRUM_MASTER', 'PRODUCT_OWNER'],
};

describe('ProjectListComponent — formulaire de projet', () => {
  const rules = (allowMultipleRoles: boolean): AppliedProjectRules => ({
    allowMultipleRoles,
    projectTypes: [scrum, audit],
    source: 'company',
  });
  const employee = (id: string, firstName: string) => ({
    id,
    firstName,
    lastName: 'Test',
    employeeNumber: id.toUpperCase(),
    companyId: 'co',
  });
  const api = {
    list: jasmine.createSpy('list').and.returnValue(of([])),
    options: jasmine.createSpy('options').and.returnValue(
      of({
        companies: [{ id: 'co', name: 'Kusa' }],
        employees: [employee('a', 'Amel'), employee('b', 'Badr'), employee('c', 'Chiraz')],
        branches: [],
        departments: [],
        teams: [],
        qualifications: [],
      }),
    ),
    rules: jasmine.createSpy('rules').and.returnValue(of(rules(false))),
    create: jasmine.createSpy('create').and.callFake((payload: ProjectPayload) => of(payload)),
    nameAvailability: jasmine.createSpy('nameAvailability').and.returnValue(of({ name: '', available: true })),
  };

  async function render() {
    await TestBed.configureTestingModule({
      imports: [ProjectListComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ProjectsApiService, useValue: api },
        { provide: AuthService, useValue: { hasPermission: () => true } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ProjectListComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  beforeEach(() => {
    api.create.calls.reset();
    api.rules.and.returnValue(of(rules(false)));
  });

  it('affiche les cadres du type choisi et contrôle obligation, objectif et cumul', async () => {
    const fixture = await render();
    const component = fixture.componentInstance;
    component.openCreate();
    component.form.name = 'Audit achats';
    component.form.companyId = 'co';
    component.onCompanyChange();
    // Premier type actif proposé par défaut.
    expect(component.form.projectTypeKey).toBe('SCRUM');

    component.selectType('AUDIT');
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Cadres du projet « Audit »');
    expect(element.textContent).toContain('Périmètre de l’audit');
    expect(component.form.taskAssignerRoles).toEqual(['AUDIT_LEAD']);
    expect(component.frameSlots(audit.frames[0]).length).toBe(1);

    // Cadre obligatoire manquant.
    component.save();
    expect(component.dialogError()).toContain('Responsable d’audit');

    component.setSlot(audit.frames[0], 0, 'a');
    // Cumul désactivé : Amel n'est plus proposée pour le cadre Auditeur.
    expect(component.availableEmployees('', 'AUDITOR').map((item) => item.id)).toEqual(['b', 'c']);
    component.setSlot(audit.frames[1], 0, 'b');
    component.addSlot(audit.frames[1]);
    component.setSlot(audit.frames[1], 1, 'c');

    // Objectif obligatoire.
    component.save();
    expect(component.dialogError()).toContain('Périmètre de l’audit');
    component.useTemplate('Contrôle des achats');
    component.save();

    const [payload] = api.create.calls.mostRecent().args as [ProjectPayload];
    expect(payload.projectTypeKey).toBe('AUDIT');
    expect(payload.objective).toBe('Contrôle des achats');
    expect(payload.members).toEqual([
      { employeeId: 'a', role: 'FRAME', frameKey: 'AUDIT_LEAD' },
      { employeeId: 'b', role: 'FRAME', frameKey: 'AUDITOR' },
      { employeeId: 'c', role: 'FRAME', frameKey: 'AUDITOR' },
    ]);
    expect(payload.taskAssignerRoles).toEqual(['AUDIT_LEAD']);
  });

  it('cumul autorisé : la même personne peut tenir deux cadres différents', async () => {
    api.rules.and.returnValue(of(rules(true)));
    const fixture = await render();
    const component = fixture.componentInstance;
    component.openCreate();
    component.form.companyId = 'co';
    component.onCompanyChange();
    component.selectType('SCRUM');
    component.setSlot(scrum.frames[0], 0, 'a');
    expect(component.availableEmployees('', 'PRODUCT_OWNER').map((item) => item.id)).toContain('a');
    component.setSlot(scrum.frames[1], 0, 'a');
    expect(component.cumulConflicts()).toEqual([]);
  });

  it('changer de type garde les cadres communs et signale ceux qui sont retirés', async () => {
    const fixture = await render();
    const component = fixture.componentInstance;
    component.openCreate();
    component.form.companyId = 'co';
    component.onCompanyChange();
    component.selectType('SCRUM');
    component.setSlot(scrum.frames[0], 0, 'a');
    component.selectType('AUDIT');
    expect(component.typeNotice()).toContain('1 personne retirée');
    expect(component.form.frames['SCRUM_MASTER']).toBeUndefined();
  });
});
