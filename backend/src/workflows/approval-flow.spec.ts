import { ApprovalStepStatus, WorkflowStepRole } from '@prisma/client';
import {
  applyDecision,
  buildApprovalSteps,
  canActOnStep,
  codeOfStep,
  currentStepIndex,
  stepFromCode,
  stepLabel,
  uniqueSteps,
} from './approval-flow';

const { TEAM_LEAD, MANAGER, BRANCH_DIRECTOR, HR, ROLE, ADMIN } =
  WorkflowStepRole;
const hr = { id: 'hr-user', permissions: ['leave.manage'] };
const lead = { id: 'lead-user', permissions: ['leave.read'] };
const steps = (...codes: string[]) => codes.map(stepFromCode);
const noApprovers = { teamLeadUserId: null, managerUserId: null };

describe('workflows de validation', () => {
  it('associe chaque rôle à sa nature d’étape', () => {
    expect(steps('TEAM_LEAD', 'DEPARTMENT_HEAD', 'BRANCH_DIRECTOR')).toEqual([
      { role: TEAM_LEAD, roleCode: 'TEAM_LEAD' },
      { role: MANAGER, roleCode: 'DEPARTMENT_HEAD' },
      { role: BRANCH_DIRECTOR, roleCode: 'BRANCH_DIRECTOR' },
    ]);
    expect(stepFromCode('ROLE-002')).toEqual({
      role: ROLE,
      roleCode: 'ROLE-002',
    });
    expect(stepFromCode('ADMIN')).toEqual({ role: ADMIN, roleCode: 'ADMIN' });
    expect(stepFromCode('HR')).toEqual({ role: HR, roleCode: null });
    // Circuits enregistrés avant le choix des rôles.
    expect(codeOfStep({ role: MANAGER })).toBe('DEPARTMENT_HEAD');
    expect(codeOfStep({ role: HR })).toBe('HR');
  });

  it('garde l’ordre choisi, sans doublon', () => {
    expect(
      uniqueSteps(steps('ROLE-002', 'TEAM_LEAD', 'ROLE-002', 'ADMIN')).map(
        codeOfStep,
      ),
    ).toEqual(['ROLE-002', 'TEAM_LEAD', 'ADMIN']);
  });

  it('nomme les responsables du demandeur, dans l’ordre choisi', () => {
    const built = buildApprovalSteps(
      steps('BRANCH_DIRECTOR', 'TEAM_LEAD', 'DEPARTMENT_HEAD', 'HR'),
      {
        teamLeadUserId: 'lead-user',
        managerUserId: 'manager-user',
        branchDirectorUserId: 'director-user',
      },
      'employee-user',
      { TEAM_LEAD: 'Chef de pôle' },
    );
    expect(
      built.map((step) => [step.role, step.approverUserId, step.status]),
    ).toEqual([
      [BRANCH_DIRECTOR, 'director-user', 'PENDING'],
      [TEAM_LEAD, 'lead-user', 'PENDING'],
      [MANAGER, 'manager-user', 'PENDING'],
      [HR, null, 'PENDING'],
    ]);
    // Le nom donné au rôle dans « Rôles et permissions » est gardé sur la demande.
    expect(stepLabel(built[1])).toBe('Chef de pôle');
    expect(currentStepIndex(built)).toBe(0);
  });

  it('une étape « rôle » est validée par les comptes qui ont ce rôle', () => {
    const [managerStep] = buildApprovalSteps(
      steps('ROLE-002'),
      { ...noApprovers, roleHolders: { 'ROLE-002': ['manager-a'] } },
      'employee-user',
      { 'ROLE-002': 'Manager' },
    );
    expect(managerStep).toEqual(
      expect.objectContaining({
        role: ROLE,
        roleCode: 'ROLE-002',
        roleName: 'Manager',
        status: 'PENDING',
      }),
    );
    const holder = { id: 'manager-a', permissions: [], roles: ['ROLE-002'] };
    const other = {
      id: 'x',
      permissions: ['leave.manage'],
      roles: ['EMPLOYEE'],
    };
    expect(
      canActOnStep(managerStep, holder, 'employee-user', 'leave.manage'),
    ).toBe(true);
    expect(
      canActOnStep(managerStep, other, 'employee-user', 'leave.manage'),
    ).toBe(false);
  });

  it('saute un rôle sans autre titulaire que le demandeur, puis confie aux RH', () => {
    const built = buildApprovalSteps(
      steps('TEAM_LEAD', 'ROLE-002'),
      {
        teamLeadUserId: 'employee-user',
        managerUserId: null,
        roleHolders: { 'ROLE-002': ['employee-user'] },
      },
      'employee-user',
    );
    expect(built.map((step) => [step.role, step.status])).toEqual([
      [TEAM_LEAD, 'SKIPPED'],
      [ROLE, 'SKIPPED'],
      [HR, 'PENDING'],
    ]);
  });

  it('ne laisse décider que le valideur de l’étape en cours', () => {
    const [leadStep, , hrStep] = buildApprovalSteps(
      steps('TEAM_LEAD', 'DEPARTMENT_HEAD', 'HR'),
      { teamLeadUserId: 'lead-user', managerUserId: 'manager-user' },
      'employee-user',
    );
    expect(canActOnStep(leadStep, lead, 'employee-user', 'leave.manage')).toBe(
      true,
    );
    expect(canActOnStep(leadStep, hr, 'employee-user', 'leave.manage')).toBe(
      false,
    );
    expect(canActOnStep(hrStep, hr, 'employee-user', 'leave.manage')).toBe(
      true,
    );
    expect(canActOnStep(hrStep, hr, 'hr-user', 'leave.manage')).toBe(false);
    expect(
      canActOnStep(
        { ...hrStep, role: ADMIN },
        { id: 'admin', permissions: ['config.manage'] },
        'x',
        'leave.manage',
      ),
    ).toBe(true);
  });

  it('passe à l’étape suivante après un accord, et termine au dernier', () => {
    const built = buildApprovalSteps(
      steps('TEAM_LEAD', 'HR'),
      { teamLeadUserId: 'lead-user', managerUserId: null },
      'employee-user',
    );
    const first = applyDecision(built, 'lead-user', true, null);
    expect(first.outcome).toBeNull();
    expect(first.next?.role).toBe(HR);
    const last = applyDecision(first.steps, 'hr-user', true, 'OK');
    expect(last.outcome).toBe('APPROVED');
    expect(last.steps.map((step) => step.status)).toEqual([
      ApprovalStepStatus.APPROVED,
      ApprovalStepStatus.APPROVED,
    ]);
  });

  it('arrête le circuit au premier refus', () => {
    const built = buildApprovalSteps(
      steps('TEAM_LEAD', 'HR'),
      { teamLeadUserId: 'lead-user', managerUserId: null },
      'employee-user',
    );
    const result = applyDecision(built, 'lead-user', false, 'Période chargée');
    expect(result.outcome).toBe('REJECTED');
    expect(result.steps[0]).toEqual(
      expect.objectContaining({
        status: 'REJECTED',
        decidedById: 'lead-user',
        note: 'Période chargée',
      }),
    );
  });
});
