import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ProjectRole, ProjectStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  DEFAULT_PROJECT_RULES,
  ProjectRulesService,
  defaultProjectTypes,
} from './project-rules.service';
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

const COMPANY_ID = '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a01';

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
    companyId: COMPANY_ID,
    createdById: manager.id,
    company: { id: COMPANY_ID, name: 'Kusa' },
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

const QUALIFICATION_ID = '6f1f1c1e-4b7a-4d55-9a2b-0f6a3c2d9e11';

describe('ProjectsService', () => {
  let service: ProjectsService;
  const prismaMock = {
    project: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
    employee: { count: jest.fn() },
    qualification: { count: jest.fn() },
    company: { findUnique: jest.fn() },
    $transaction: jest.fn(),
  };
  const notificationsMock = { notifyUser: jest.fn() };
  const rulesMock = { forCompany: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.company.findUnique.mockResolvedValue({ id: COMPANY_ID });
    rulesMock.forCompany.mockResolvedValue({
      ...DEFAULT_PROJECT_RULES,
      source: 'default',
    });
    prismaMock.$transaction.mockImplementation(
      (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: ProjectRulesService, useValue: rulesMock },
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
          companyId: COMPANY_ID,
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

  const twoRolesForOnePerson = {
    name: 'ERP',
    companyId: COMPANY_ID,
    startDate: '2026-01-01',
    endDate: '2026-06-30',
    members: [
      { employeeId: 'employee-id', role: ProjectRole.SCRUM_MASTER },
      { employeeId: 'employee-id', role: ProjectRole.DEVELOPER },
    ],
  };

  it('refuses two roles for one person under the default rules', async () => {
    await expect(
      service.create(twoRolesForOnePerson, manager),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts two roles for one person when the company allows it', async () => {
    rulesMock.forCompany.mockResolvedValue({
      projectTypes: defaultProjectTypes(1, 1),
      allowMultipleRoles: true,
      source: 'company',
    });
    prismaMock.employee.count.mockResolvedValue(1);
    prismaMock.project.create.mockResolvedValue(
      projectRecord(ProjectRole.SCRUM_MASTER),
    );

    await service.create(twoRolesForOnePerson, manager);

    expect(rulesMock.forCompany).toHaveBeenCalledWith(COMPANY_ID);
    expect(prismaMock.project.create).toHaveBeenCalled();
  });

  it('accepts two Scrum Masters when the company allows it', async () => {
    rulesMock.forCompany.mockResolvedValue({
      projectTypes: defaultProjectTypes(2, 1),
      allowMultipleRoles: false,
      source: 'company',
    });
    prismaMock.employee.count.mockResolvedValue(2);
    prismaMock.project.create.mockResolvedValue(
      projectRecord(ProjectRole.SCRUM_MASTER),
    );

    await service.create(
      {
        name: 'ERP',
        companyId: COMPANY_ID,
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        members: [
          { employeeId: 'a', role: ProjectRole.SCRUM_MASTER },
          { employeeId: 'b', role: ProjectRole.SCRUM_MASTER },
        ],
      },
      manager,
    );

    expect(prismaMock.project.create).toHaveBeenCalled();
  });

  it('refuses an end date before the start date', async () => {
    await expect(
      service.create(
        {
          name: 'ERP',
          companyId: COMPANY_ID,
          startDate: '2026-06-30',
          endDate: '2026-01-01',
        },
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

  it('refuses a member who is not assigned to the project company and department', async () => {
    // Actif, mais hors du périmètre (entreprise / département) du projet.
    prismaMock.employee.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(
      service.create(
        {
          name: 'ERP',
          companyId: COMPANY_ID,
          startDate: '2026-01-01',
          endDate: '2026-06-30',
          members: [{ employeeId: 'employee-id', role: ProjectRole.DEVELOPER }],
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const scopeQuery = prismaMock.employee.count.mock.calls[1] as [
      { where: Record<string, unknown> },
    ];
    expect(scopeQuery[0].where).toEqual(
      expect.objectContaining({ companyId: COMPANY_ID }),
    );
    expect(prismaMock.project.create).not.toHaveBeenCalled();
  });

  it('notifies every member of a new project', async () => {
    prismaMock.employee.count.mockResolvedValue(1);
    prismaMock.project.create.mockResolvedValue(
      projectRecord(ProjectRole.SCRUM_MASTER),
    );

    await service.create(
      {
        name: 'ERP',
        companyId: COMPANY_ID,
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        members: [
          { employeeId: 'employee-id', role: ProjectRole.SCRUM_MASTER },
        ],
      },
      manager,
    );

    expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
      prismaMock,
      member.id,
      expect.objectContaining({
        type: 'PROJECT_MEMBER_ADDED',
        message:
          'Vous avez été ajouté au projet « ERP » (Kusa) en tant que Scrum Master.',
        entityId: 'project-id',
      }),
    );
  });

  it('does not notify members who were already in the project', async () => {
    const existing = projectRecord(ProjectRole.DEVELOPER);
    prismaMock.project.findUnique.mockResolvedValue(existing);
    prismaMock.employee.count.mockResolvedValue(1);
    Object.assign(prismaMock.project, {
      update: jest.fn().mockResolvedValue(existing),
    });

    await service.update('project-id', { name: 'ERP v2' }, manager);

    expect(notificationsMock.notifyUser).not.toHaveBeenCalled();
  });
  it('stores the specialty a member holds and names it in the notification', async () => {
    prismaMock.employee.count.mockResolvedValue(1);
    prismaMock.qualification.count.mockResolvedValue(1);
    const record = projectRecord(ProjectRole.DEVELOPER);
    Object.assign(record.members[0], {
      qualification: { id: QUALIFICATION_ID, label: 'Développeur Front-End' },
    });
    prismaMock.project.create.mockResolvedValue(record);

    await service.create(
      {
        name: 'ERP',
        companyId: COMPANY_ID,
        startDate: '2026-01-01',
        endDate: '2026-06-30',
        members: [
          {
            employeeId: 'employee-id',
            role: ProjectRole.DEVELOPER,
            qualificationId: QUALIFICATION_ID,
          },
        ],
      },
      manager,
    );

    const created = prismaMock.project.create.mock.calls[0] as [
      { data: { members: { create: unknown[] } } },
    ];
    expect(created[0].data.members.create).toEqual([
      {
        employeeId: 'employee-id',
        role: ProjectRole.DEVELOPER,
        frameKey: null,
        frameLabel: null,
        qualificationId: QUALIFICATION_ID,
      },
    ]);
    expect(notificationsMock.notifyUser).toHaveBeenCalledWith(
      prismaMock,
      member.id,
      expect.objectContaining({
        message:
          'Vous avez été ajouté au projet « ERP » (Kusa) en tant que Développeur Front-End.',
      }),
    );
  });

  it('refuses an unknown specialty', async () => {
    prismaMock.qualification.count.mockResolvedValue(0);

    await expect(
      service.create(
        {
          name: 'ERP',
          companyId: COMPANY_ID,
          startDate: '2026-01-01',
          endDate: '2026-06-30',
          members: [
            {
              employeeId: 'employee-id',
              role: ProjectRole.DEVELOPER,
              qualificationId: QUALIFICATION_ID,
            },
          ],
        },
        manager,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('types de projets', () => {
    const base = {
      name: 'Audit 2027',
      companyId: COMPANY_ID,
      startDate: '2027-01-01',
      endDate: '2027-03-31',
    };

    it('exige les cadres obligatoires et l’objectif du type choisi', async () => {
      // Audit : Responsable d'audit obligatoire, objectif obligatoire.
      await expect(
        service.create(
          {
            ...base,
            projectTypeKey: 'AUDIT',
            objective: 'Contrôle des achats',
          },
          manager,
        ),
      ).rejects.toThrow(/Responsable d’audit/);
      await expect(
        service.create(
          {
            ...base,
            projectTypeKey: 'AUDIT',
            members: [
              {
                employeeId: 'a',
                role: ProjectRole.FRAME,
                frameKey: 'AUDIT_LEAD',
              },
            ],
          },
          manager,
        ),
      ).rejects.toThrow(/obligatoire/);
      expect(prismaMock.project.create).not.toHaveBeenCalled();
    });

    it('refuse un cadre qui n’appartient pas au type', async () => {
      await expect(
        service.create(
          {
            ...base,
            projectTypeKey: 'AUDIT',
            objective: 'Achats',
            members: [
              {
                employeeId: 'a',
                role: ProjectRole.FRAME,
                frameKey: 'AUDIT_LEAD',
              },
              { employeeId: 'b', role: ProjectRole.SCRUM_MASTER },
            ],
          },
          manager,
        ),
      ).rejects.toThrow(/ne prévoit pas ce cadre/);
    });

    it('enregistre le type, l’objectif, les cadres et qui assigne les tâches', async () => {
      prismaMock.employee.count.mockResolvedValue(2);
      prismaMock.project.create.mockResolvedValue(
        projectRecord(ProjectRole.FRAME),
      );
      await service.create(
        {
          ...base,
          projectTypeKey: 'AUDIT',
          objective: 'Contrôle des achats',
          members: [
            {
              employeeId: 'a',
              role: ProjectRole.FRAME,
              frameKey: 'AUDIT_LEAD',
            },
            { employeeId: 'b', role: ProjectRole.FRAME, frameKey: 'AUDITOR' },
          ],
        },
        manager,
      );
      const [[call]] = prismaMock.project.create.mock.calls as [
        [
          {
            data: Record<string, unknown> & { members: { create: unknown[] } };
          },
        ],
      ];
      expect(call.data).toEqual(
        expect.objectContaining({
          projectTypeKey: 'AUDIT',
          projectTypeName: 'Audit',
          objective: 'Contrôle des achats',
          taskAssignerRoles: ['AUDIT_LEAD'],
          editorFrameKeys: ['AUDIT_LEAD'],
        }),
      );
      expect(call.data.members.create).toEqual([
        expect.objectContaining({
          employeeId: 'a',
          role: ProjectRole.FRAME,
          frameKey: 'AUDIT_LEAD',
          frameLabel: 'Responsable d’audit',
        }),
        expect.objectContaining({
          frameKey: 'AUDITOR',
          frameLabel: 'Auditeur',
        }),
      ]);
    });

    it('refuse un « Qui assigne les tâches » hors des cadres du type', async () => {
      prismaMock.employee.count.mockResolvedValue(1);
      await expect(
        service.create(
          {
            ...base,
            projectTypeKey: 'AUDIT',
            objective: 'Achats',
            members: [
              {
                employeeId: 'a',
                role: ProjectRole.FRAME,
                frameKey: 'AUDIT_LEAD',
              },
            ],
            taskAssignerRoles: ['SCRUM_MASTER'],
          },
          manager,
        ),
      ).rejects.toThrow(/Qui assigne les tâches/);
    });
  });
});
