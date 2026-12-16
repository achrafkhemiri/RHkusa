import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ProjectRole, ProjectStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectsService } from './projects.service';

const manager: AuthenticatedUser = {
  id: 'manager-id',
  email: 'rh@kusa.local',
  roles: ['HR_MANAGER'],
  permissions: ['project.read', 'project.manage'],
  mustChangePassword: false,
};

const member: AuthenticatedUser = {
  id: 'member-user-id',
  email: 'dev@kusa.local',
  roles: ['EMPLOYEE'],
  permissions: ['project.read'],
  mustChangePassword: false,
};

function projectRecord(role: ProjectRole) {
  return {
    id: 'project-id',
    name: 'ERP',
    description: null,
    status: ProjectStatus.ACTIVE,
    startDate: new Date('2026-01-01T00:00:00.000Z'),
    endDate: new Date('2026-12-31T00:00:00.000Z'),
    sprintDurationWeeks: 2,
    isArchived: false,
    archivedReason: null,
    archivedAt: null,
    branchId: null,
    departmentId: null,
    teamId: null,
    createdById: manager.id,
    branch: null,
    department: null,
    team: null,
    createdBy: { id: manager.id, email: manager.email },
    members: [
      {
        id: 'membership-id',
        role,
        employee: {
          id: 'employee-id',
          firstName: 'Ali',
          lastName: 'Ben Salah',
          employeeNumber: 'E-001',
          userId: member.id,
        },
      },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('ProjectsService', () => {
  let service: ProjectsService;
  const prismaMock = {
    project: { findMany: jest.fn(), findUnique: jest.fn() },
    employee: { count: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: PrismaService, useValue: prismaMock },
      ],
    }).compile();
    service = module.get(ProjectsService);
  });

  it('shows a member only the projects they belong to', async () => {
    prismaMock.project.findMany.mockResolvedValue([]);

    await service.list(member, {});

    const [query] = prismaMock.project.findMany.mock.calls[0] as [
      { where: { AND: unknown[] } },
    ];
    expect(query.where.AND).toContainEqual({
      members: { some: { employee: { is: { userId: member.id } } } },
    });
  });

  it('keeps archived projects for project managers', async () => {
    await expect(
      service.list(member, { archived: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('counts open projects past their end date as delayed', async () => {
    prismaMock.project.findMany.mockResolvedValue([
      {
        status: ProjectStatus.ACTIVE,
        endDate: new Date('2026-03-01T00:00:00.000Z'),
      },
      {
        status: ProjectStatus.CLOSED,
        endDate: new Date('2026-03-01T00:00:00.000Z'),
      },
      {
        status: ProjectStatus.SCHEDULED,
        endDate: new Date('2026-09-01T00:00:00.000Z'),
      },
    ]);

    const summary = await service.summary(
      manager,
      new Date('2026-06-15T10:00:00.000Z'),
    );

    expect(summary).toEqual({
      total: 3,
      active: 1,
      scheduled: 1,
      closed: 1,
      delayed: 1,
    });
  });

  it('refuses two Scrum Masters in one project', async () => {
    await expect(
      service.create(
        {
          name: 'ERP',
          startDate: '2026-01-01',
          endDate: '2026-06-30',
          members: [
            { employeeId: 'a', role: ProjectRole.SCRUM_MASTER },
            { employeeId: 'b', role: ProjectRole.SCRUM_MASTER },
          ],
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses an end date before the start date', async () => {
    await expect(
      service.create(
        { name: 'ERP', startDate: '2026-06-30', endDate: '2026-01-01' },
        manager,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets a developer read but not edit the project', async () => {
    prismaMock.project.findUnique.mockResolvedValue(
      projectRecord(ProjectRole.DEVELOPER),
    );

    await expect(
      service.update('project-id', { name: 'ERP v2' }, member),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
