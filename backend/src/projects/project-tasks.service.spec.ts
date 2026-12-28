import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  NotificationType,
  ProjectRole,
  ProjectTaskStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectTasksService } from './project-tasks.service';

const lead: AuthenticatedUser = {
  id: 'lead-user',
  email: 'lead@kusa.local',
  roles: ['EMPLOYEE'],
  permissions: ['project.self'],
  mustChangePassword: false,
};

const dev: AuthenticatedUser = {
  id: 'dev-user',
  email: 'dev@kusa.local',
  roles: ['EMPLOYEE'],
  permissions: ['project.self'],
  mustChangePassword: false,
};

const project = {
  id: 'project-id',
  name: 'ERP',
  isArchived: false,
  company: { name: 'Kusa' },
  members: [
    {
      role: ProjectRole.SCRUM_MASTER,
      employee: { id: 'lead-emp', userId: lead.id },
    },
    {
      role: ProjectRole.DEVELOPER,
      employee: { id: 'dev-emp', userId: dev.id },
    },
  ],
};

describe('ProjectTasksService', () => {
  let service: ProjectTasksService;
  const notifyUser = jest.fn();
  const prismaMock = {
    project: { findUnique: jest.fn() },
    projectTask: {
      create: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.project.findUnique.mockResolvedValue(project);
    prismaMock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prismaMock),
    );
    prismaMock.projectTask.create.mockImplementation(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'task-id', ...data }),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectTasksService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: { notifyUser } },
      ],
    }).compile();
    service = module.get(ProjectTasksService);
  });

  it('lets the Scrum Master assign a task and notifies the assignee', async () => {
    await service.create(
      'project-id',
      { title: 'Maquette', assigneeEmployeeId: 'dev-emp' },
      lead,
    );

    expect(prismaMock.projectTask.create).toHaveBeenCalled();
    expect(notifyUser).toHaveBeenCalledWith(
      prismaMock,
      dev.id,
      expect.objectContaining({
        type: NotificationType.PROJECT_TASK_ASSIGNED,
        // La notification désigne la tâche, pour l'ouvrir directement.
        entityId: 'task-id',
      }),
    );
  });

  it('refuses an assignee who is not a project member', async () => {
    await expect(
      service.create(
        'project-id',
        { title: 'Maquette', assigneeEmployeeId: 'stranger' },
        lead,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not let a developer create tasks', async () => {
    await expect(
      service.create('project-id', { title: 'Maquette' }, dev),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a developer assign tasks when the project allows every member', async () => {
    prismaMock.project.findUnique.mockResolvedValue({
      ...project,
      taskAssignerRoles: ['MEMBER'],
    });
    prismaMock.projectTask.create.mockResolvedValue({
      id: 'task-id',
      title: 'Maquette',
      assigneeEmployeeId: null,
    });

    await service.create('project-id', { title: 'Maquette' }, dev);

    expect(prismaMock.projectTask.create).toHaveBeenCalled();
  });

  it('refuses the Scrum Master when only Product Owners assign tasks', async () => {
    prismaMock.project.findUnique.mockResolvedValue({
      ...project,
      taskAssignerRoles: ['PRODUCT_OWNER'],
    });

    await expect(
      service.create('project-id', { title: 'Maquette' }, lead),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the assignee change the status of their own task', async () => {
    prismaMock.projectTask.findUnique.mockResolvedValue({
      id: 'task-id',
      projectId: 'project-id',
      assigneeEmployeeId: 'dev-emp',
    });
    prismaMock.projectTask.update.mockResolvedValue({
      id: 'task-id',
      assigneeEmployeeId: 'dev-emp',
      status: ProjectTaskStatus.DONE,
    });

    const task = await service.updateStatus(
      'task-id',
      { status: ProjectTaskStatus.DONE },
      dev,
    );

    expect(prismaMock.projectTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ProjectTaskStatus.DONE,
          completedAt: expect.any(Date) as Date,
        }) as object,
      }),
    );
    expect(task.canChangeStatus).toBe(true);
  });

  it('refuses a status change from another developer', async () => {
    prismaMock.projectTask.findUnique.mockResolvedValue({
      id: 'task-id',
      projectId: 'project-id',
      assigneeEmployeeId: 'lead-emp',
    });

    await expect(
      service.updateStatus('task-id', { status: ProjectTaskStatus.DONE }, dev),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
