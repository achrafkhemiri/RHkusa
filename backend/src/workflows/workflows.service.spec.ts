import { WorkflowRequestType, WorkflowStepRole } from '@prisma/client';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { WorkflowsService } from './workflows.service';

type Row = {
  id: string;
  companyId: string | null;
  requestType: WorkflowRequestType;
  subTypeCode: string | null;
  steps: { role: WorkflowStepRole; roleCode: string | null; order: number }[];
};

/** Évalue le filtre de findConfig : type, sous-type (ou aucun), entreprise (ou général). */
function matches(row: Row, where: { requestType: string; AND: object[] }) {
  if (row.requestType !== where.requestType) return false;
  const [sub, company] = where.AND as [
    { subTypeCode?: string },
    { companyId?: string },
  ];
  const subOk =
    'subTypeCode' in sub
      ? row.subTypeCode === sub.subTypeCode
      : !row.subTypeCode;
  const companyOk =
    'companyId' in company
      ? row.companyId === company.companyId
      : !row.companyId;
  return subOk && companyOk;
}

const step = (roleCode: string) => ({
  role: WorkflowStepRole.ROLE,
  roleCode,
  order: 1,
});

describe('WorkflowsService — circuits par entreprise', () => {
  const COMPANY = '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a01';
  let rows: Row[];
  const prisma = {
    workflowConfig: {
      findFirst: jest.fn(
        ({ where }: { where: { requestType: string; AND: object[] } }) =>
          Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
      ),
      findMany: jest.fn(() => Promise.resolve(rows)),
    },
    role: { findMany: jest.fn(() => Promise.resolve([])) },
    company: { findUnique: jest.fn(() => Promise.resolve({ id: COMPANY })) },
  };
  const service = new WorkflowsService(
    prisma as unknown as PrismaService,
    {} as NotificationsService,
  );

  beforeEach(() => {
    rows = [
      {
        id: 'general',
        companyId: null,
        requestType: WorkflowRequestType.CERTIFICATE,
        subTypeCode: null,
        steps: [step('GENERAL_ROLE')],
      },
    ];
  });

  it('applique le circuit général tant que l’entreprise n’a pas le sien', async () => {
    const steps = await service.getSteps(
      WorkflowRequestType.CERTIFICATE,
      null,
      COMPANY,
    );
    expect(steps.map((item) => item.roleCode)).toEqual(['GENERAL_ROLE']);
  });

  it('applique le circuit propre à l’entreprise du demandeur', async () => {
    rows.push({
      id: 'own',
      companyId: COMPANY,
      requestType: WorkflowRequestType.CERTIFICATE,
      subTypeCode: null,
      steps: [step('COMPANY_ROLE')],
    });
    const own = await service.getSteps(
      WorkflowRequestType.CERTIFICATE,
      'ATT-001',
      COMPANY,
    );
    expect(own.map((item) => item.roleCode)).toEqual(['COMPANY_ROLE']);
    // Les autres entreprises gardent le circuit général.
    const other = await service.getSteps(
      WorkflowRequestType.CERTIFICATE,
      null,
      null,
    );
    expect(other.map((item) => item.roleCode)).toEqual(['GENERAL_ROLE']);
  });

  it('marque le circuit général comme hérité dans la vue d’une entreprise', async () => {
    const groups = await service.listConfigs(COMPANY);
    const certificate = groups.find(
      (group) => group.requestType === WorkflowRequestType.CERTIFICATE,
    )!;
    expect(certificate.global.inherited).toBe(true);
    expect(certificate.global.companyId).toBe(COMPANY);
  });
});

describe('WorkflowsService — rôles proposés comme étapes', () => {
  const COMPANY = '1b6a1f2e-6a43-4c55-9a1f-3c2a6c9b7a01';
  const perms = (...codes: string[]) =>
    codes.map((code) => ({ permission: { code } }));
  const prisma = {
    role: {
      findMany: jest.fn(() =>
        Promise.resolve([
          {
            code: 'ADMIN',
            name: 'Super admin',
            permissions: perms(
              'leave.manage',
              'certificate.manage',
              'training.manage',
            ),
          },
          {
            code: 'HR_MANAGER',
            name: 'Responsable RH',
            permissions: perms('leave.manage', 'certificate.manage'),
          },
          {
            code: 'DEVELOPER',
            name: 'Développeur',
            permissions: perms('leave.read'),
          },
          {
            code: 'TEAM_LEAD',
            name: 'Chef d’équipe',
            permissions: perms('leave.manage'),
          },
          {
            code: 'DEPARTMENT_HEAD',
            name: 'Chef de département',
            permissions: perms('leave.manage'),
          },
        ]),
      ),
    },
    branch: { count: jest.fn(() => Promise.resolve(0)) },
    department: { count: jest.fn(() => Promise.resolve(0)) },
    team: { count: jest.fn(() => Promise.resolve(1)) },
    userRole: {
      findMany: jest.fn(() =>
        Promise.resolve([
          { role: { code: 'ADMIN' }, user: { employee: null } },
          {
            role: { code: 'HR_MANAGER' },
            user: { employee: { companyId: COMPANY, status: 'ACTIVE' } },
          },
          {
            role: { code: 'DEVELOPER' },
            user: { employee: { companyId: COMPANY, status: 'ACTIVE' } },
          },
        ]),
      ),
    },
  };
  const service = new WorkflowsService(
    prisma as unknown as PrismaService,
    {} as NotificationsService,
  );

  it('ne garde que les rôles avec la permission de traitement et présents dans l’entreprise', async () => {
    const steps = await service.availableSteps(COMPANY);
    const eligible = (type: WorkflowRequestType) =>
      steps
        .filter((s) => s.eligibleFor.includes(type))
        .map((s) => s.code)
        .sort();
    // Développeur : pas de leave.manage ; Chef de département : aucun dans l'entreprise.
    expect(eligible(WorkflowRequestType.LEAVE)).toEqual([
      'ADMIN',
      'HR_MANAGER',
      'TEAM_LEAD',
    ]);
    expect(eligible(WorkflowRequestType.TRAINING)).toEqual(['ADMIN']);
    expect(steps.find((s) => s.code === 'DEPARTMENT_HEAD')?.present).toBe(
      false,
    );
    expect(prisma.department.count).toHaveBeenCalledWith({
      where: { companyId: COMPANY, managerEmployeeId: { not: null } },
    });
  });
});
