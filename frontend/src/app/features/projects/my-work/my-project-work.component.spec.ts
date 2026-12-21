import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { MyProjectWork, ProjectsApiService } from '../../../core/projects/projects-api.service';
import { MyProjectWorkComponent } from './my-project-work.component';

const work: MyProjectWork = {
  hasEmployee: true,
  projects: [
    {
      id: 'p1',
      name: 'ERP RH',
      status: 'ACTIVE',
      startDate: '2026-01-01T00:00:00.000Z',
      endDate: '2026-12-31T00:00:00.000Z',
      company: { id: 'c1', name: 'Kusa' },
      role: 'DEVELOPER',
      canEditTasks: false,
      taskCount: 2,
      doneCount: 1,
      myOpenTasks: 1,
    },
  ],
  tasks: [
    {
      id: 't1',
      projectId: 'p1',
      title: 'Écran congés',
      status: 'TODO',
      priority: 'HIGH',
      dueDate: '2020-01-01T00:00:00.000Z',
      project: { id: 'p1', name: 'ERP RH', status: 'ACTIVE', company: { id: 'c1', name: 'Kusa' } },
      canChangeStatus: true,
    },
    {
      id: 't2',
      projectId: 'p1',
      title: 'Maquette',
      status: 'DONE',
      priority: 'LOW',
      project: { id: 'p1', name: 'ERP RH', status: 'ACTIVE', company: null },
      canChangeStatus: true,
    },
  ],
};

describe('MyProjectWorkComponent', () => {
  let fixture: ComponentFixture<MyProjectWorkComponent>;
  const api = {
    myWork: jasmine.createSpy('myWork').and.returnValue(of(work)),
    updateTaskStatus: jasmine.createSpy('updateTaskStatus').and.returnValue(of(work.tasks[0])),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MyProjectWorkComponent],
      providers: [provideZonelessChangeDetection(), { provide: ProjectsApiService, useValue: api }],
    }).compileComponents();
    fixture = TestBed.createComponent(MyProjectWorkComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('lists open tasks by default and counts overdue ones', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Écran congés');
    expect(text).not.toContain('Maquette');
    expect(fixture.componentInstance.overdueCount()).toBe(1);
    expect(text).toContain('ERP RH');
  });

  it('updates the status of an assigned task', () => {
    fixture.componentInstance.changeStatus(work.tasks[0], 'IN_PROGRESS');
    expect(api.updateTaskStatus).toHaveBeenCalledWith('t1', 'IN_PROGRESS');
  });
});
