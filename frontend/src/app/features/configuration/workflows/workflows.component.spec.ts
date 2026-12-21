import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { CertificatesApiService } from '../../../core/certificates/certificates-api.service';
import { ConfigurationApiService, WorkflowGroup } from '../../../core/configuration/configuration-api.service';
import { LeavesApiService } from '../../../core/leaves/leaves-api.service';
import { WorkflowsComponent } from './workflows.component';

const groups: WorkflowGroup[] = [
  {
    requestType: 'LEAVE',
    global: { requestType: 'LEAVE', subTypeCode: null, roles: ['HR'], isDefault: true },
    specific: [],
  },
  {
    requestType: 'TRAINING',
    global: { requestType: 'TRAINING', subTypeCode: null, roles: ['HR'], isDefault: true },
    specific: [],
  },
  {
    requestType: 'CERTIFICATE',
    global: { requestType: 'CERTIFICATE', subTypeCode: null, roles: ['HR'], isDefault: true },
    specific: [],
  },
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
          useValue: { listWorkflows: () => of(groups), saveWorkflow, resetWorkflow: () => of({}) },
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

  it('active l’étape Manager du workflow global et enregistre Manager → RH', () => {
    const { fixture, element } = render();
    const switches = element.querySelectorAll<HTMLButtonElement>('.wf-card .switch');
    expect(switches.length).toBe(4);
    switches[1].click(); // Manager
    fixture.detectChanges();

    const nodes = Array.from(element.querySelectorAll('.flow .node')).map((node) => node.textContent?.trim());
    expect(nodes).toEqual(['Initiateur', 'Manager', 'RH']);

    const save = Array.from(element.querySelectorAll<HTMLButtonElement>('.wf-foot button')).find((button) =>
      button.textContent?.includes('Enregistrer'),
    )!;
    expect(save.disabled).toBeFalse();
    save.click();
    expect(saveWorkflow).toHaveBeenCalledWith({ requestType: 'LEAVE', subTypeCode: undefined, roles: ['MANAGER', 'HR'] });
  });

  it('une pastille de type crée une surcharge à enregistrer, copiée du workflow global', () => {
    const { fixture, element, component } = render();
    element.querySelector<HTMLButtonElement>('.chip')!.click();
    fixture.detectChanges();

    expect(component.overrides().map((chain) => chain.subTypeCode)).toEqual(['SICK']);
    expect(element.querySelector('.badge-new')?.textContent).toContain('Non enregistré');
    expect(component.expanded()).toBe('SICK');
  });

  it('empêche d’enregistrer un workflow sans étape', () => {
    const { fixture, element } = render();
    element.querySelectorAll<HTMLButtonElement>('.wf-card .switch')[2].click(); // RH off
    fixture.detectChanges();
    expect(element.querySelector('.warn')?.textContent).toContain('au moins une étape');
    const save = Array.from(element.querySelectorAll<HTMLButtonElement>('.wf-foot button')).find((button) =>
      button.textContent?.includes('Enregistrer'),
    )!;
    expect(save.disabled).toBeTrue();
  });
});
