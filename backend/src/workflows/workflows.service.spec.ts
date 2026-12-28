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
