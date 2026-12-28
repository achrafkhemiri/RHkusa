import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CertificatesApiService } from '../../../core/certificates/certificates-api.service';
import {
  AvailableWorkflowStep,
  ConfigurationApiService,
  WorkflowChainStep,
  WorkflowGroup,
} from '../../../core/configuration/configuration-api.service';
import { LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { WorkflowsComponent } from './workflows.component';

const HR_STEP: WorkflowChainStep = { code: 'HR', name: 'Ressources humaines (gestion des demandes)', kind: 'HR' };

const groups: WorkflowGroup[] = (['LEAVE', 'TRAINING', 'CERTIFICATE'] as const).map((requestType) => ({
  requestType,
  global: { requestType, subTypeCode: null, steps: [HR_STEP], isDefault: true },
  specific: [],
}));

/** Rôles de « Rôles et permissions », tels que le serveur les propose. */
const ALL = ['LEAVE', 'TRAINING', 'CERTIFICATE'] as const;
const role = (code: string, name: string, kind: AvailableWorkflowStep['kind'], eligibleFor: AvailableWorkflowStep['eligibleFor'] = [...ALL], present = true): AvailableWorkflowStep => ({ code, name, kind, eligibleFor, present });
const roles: AvailableWorkflowStep[] = [
  role('BRANCH_DIRECTOR', 'Directeur de branche', 'LEADER'),
  role('DEPARTMENT_HEAD', 'Chef de département', 'LEADER'),
  role('TEAM_LEAD', 'Chef d’équipe', 'LEADER'),
  role('ROLE-002', 'Manager', 'ROLE'),
  role('HR_MANAGER', 'Responsable RH', 'ROLE'),
  role('ADMIN', 'Super administrateur', 'ADMIN'),
  // Sans permission de traiter les congés : jamais proposé pour un congé.
  role('DEVELOPER', 'Développeur', 'ROLE', ['TRAINING']),
  // Absent de l'entreprise : jamais proposé.
  role('PROJECT_LEAD', 'Chef de projet', 'ROLE', [], false),
];

describe('WorkflowsComponent', () => {
  let saveWorkflow: jasmine.Spy;

  beforeEach(() => {
    saveWorkflow = jasmine.createSpy('saveWorkflow').and.returnValue(of({}));
    TestBed.configureTestingModule({
      imports: [WorkflowsComponent],
      providers: [
        provideZonelessChangeDetection(),
        {
          provide: ConfigurationApiService,
          useValue: {
            listWorkflows: () => of(groups),
            listWorkflowRoles: () => of(roles),
            listCompanies: () => of([]),
            saveWorkflow,
            resetWorkflow: () => of({}),
          },
        },
        {
          provide: LeavesApiService,
          useValue: { listTypes: () => of([{ id: '1', code: 'SICK', name: 'Congé maladie', isActive: true }]) },
        },
        { provide: CertificatesApiService, useValue: { requestTypes: () => of([]) } },
      ],
    });
  });

  function render() {
    const fixture = TestBed.createComponent(WorkflowsComponent);
    fixture.detectChanges();
    return { fixture, element: fixture.nativeElement as HTMLElement, component: fixture.componentInstance };
  }

  function chooseRole(element: HTMLElement, code: string): void {
    const select = element.querySelector<HTMLSelectElement>('.wf-card .add-step select')!;
    select.value = code;
    select.dispatchEvent(new Event('change'));
  }

  function saveButton(element: HTMLElement): HTMLButtonElement {
    return Array.from(element.querySelectorAll<HTMLButtonElement>('.wf-foot button')).find((button) =>
      button.textContent?.includes('Enregistrer'),
    )!;
  }

  it('propose vos rôles comme étapes, regroupés, sans ceux déjà dans le circuit', () => {
    const { element } = render();
    const groupsShown = Array.from(element.querySelectorAll('.wf-card .add-step optgroup')).map((group) => [
      group.getAttribute('label'),
      Array.from(group.querySelectorAll('option')).map((option) => option.textContent?.trim()),
    ]);
    expect(groupsShown).toEqual([
      ['Responsables (organigramme du demandeur)', ['Directeur de branche', 'Chef de département', 'Chef d’équipe']],
      ['Vos rôles', ['Manager', 'Responsable RH']],
      ['Administration', ['Super administrateur']],
    ]);
  });

  it('n’affiche que les rôles autorisés et présents, avec un message en bas de la liste', () => {
    const { element } = render();
    const options = Array.from(element.querySelectorAll('.wf-card .add-step option')).map((option) => option.textContent?.trim());
    expect(options).not.toContain('Développeur');
    expect(options).not.toContain('Chef de projet');
    expect(element.querySelector('.wf-card .add-step .role-hint')?.textContent).toContain(
      'Si vous ne trouvez pas un rôle, cela signifie qu’il ne dispose pas des permissions nécessaires pour gérer cette étape.',
    );
  });

  it('ajoute le rôle Manager, le remonte en premier et enregistre cet ordre', () => {
    const { fixture, element } = render();
    chooseRole(element, 'ROLE-002');
    fixture.detectChanges();
    expect(Array.from(element.querySelectorAll('.wf-card .step-text strong')).map((item) => item.textContent?.trim())).toEqual([
      'Ressources humaines (gestion des demandes)',
      'Manager',
    ]);
    // Manager n'est plus proposé à l'ajout.
    expect(element.querySelector('.wf-card .add-step option[value="ROLE-002"]')).toBeNull();

    element.querySelectorAll<HTMLButtonElement>('.wf-card .step')[1].querySelector<HTMLButtonElement>('[title="Monter"]')!.click();
    fixture.detectChanges();
    const nodes = Array.from(element.querySelectorAll('.flow .node')).map((node) => node.textContent?.trim());
    expect(nodes).toEqual(['Initiateur', 'Manager', 'Ressources humaines (gestion des demandes)']);

    expect(saveButton(element).disabled).toBeFalse();
    saveButton(element).click();
    expect(saveWorkflow).toHaveBeenCalledWith({ requestType: 'LEAVE', subTypeCode: undefined, steps: ['ROLE-002', 'HR'], companyId: null });
  });

  it('réordonne les étapes par glisser-déposer', () => {
    const { fixture, element, component } = render();
    chooseRole(element, 'TEAM_LEAD');
    chooseRole(element, 'ADMIN');
    fixture.detectChanges();
    const chain = component.activeGroup()!.global;
    expect(component.draft(chain)).toEqual(['HR', 'TEAM_LEAD', 'ADMIN']);

    component.onDragStart(chain, 2, new DragEvent('dragstart'));
    component.onDragOver(chain, 0, new DragEvent('dragover', { cancelable: true }));
    fixture.detectChanges();
    expect(element.querySelectorAll('.wf-card .step')[0].classList).toContain('is-drop-target');
    component.onDrop(chain, 0, new DragEvent('drop', { cancelable: true }));
    fixture.detectChanges();

    expect(component.draft(chain)).toEqual(['ADMIN', 'HR', 'TEAM_LEAD']);
    expect(element.querySelector('.is-drop-target')).toBeNull();
  });

  it('une pastille de type crée une surcharge à enregistrer, copiée du workflow global', () => {
    const { fixture, element, component } = render();
    element.querySelector<HTMLButtonElement>('.chip')!.click();
    fixture.detectChanges();

    expect(component.overrides().map((chain) => chain.subTypeCode)).toEqual(['SICK']);
    expect(component.overrides()[0].steps.map((step) => step.code)).toEqual(['HR']);
    expect(element.querySelector('.badge-new')?.textContent).toContain('Non enregistré');
    expect(component.expanded()).toBe('SICK');
  });

  it('empêche d’enregistrer un workflow sans étape', () => {
    const { fixture, element } = render();
    element.querySelector<HTMLButtonElement>('.wf-card .step [title="Retirer l’étape"]')!.click();
    fixture.detectChanges();
    expect(element.querySelector('.warn')?.textContent).toContain('au moins une étape');
    expect(saveButton(element).disabled).toBeTrue();
  });
});
