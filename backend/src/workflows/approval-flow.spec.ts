import { ApprovalStepStatus, WorkflowStepRole } from '@prisma/client';
import {
  applyDecision,
  buildApprovalSteps,
  canActOnStep,
  currentStepIndex,
  normalizeRoles,
} from './approval-flow';

const { TEAM_LEAD, MANAGER, HR, ADMIN } = WorkflowStepRole;
const hr = { id: 'hr-user', permissions: ['leave.manage'] };
const lead = { id: 'lead-user', permissions: ['leave.read'] };

describe('workflows de validation', () => {
  it('remet les étapes dans l’ordre fixe, sans doublon', () => {
    expect(normalizeRoles([HR, TEAM_LEAD, HR, MANAGER])).toEqual([
      TEAM_LEAD,
      MANAGER,
      HR,
    ]);
  });

  it('nomme le chef d’équipe et le manager, et commence par le chef d’équipe', () => {
    const steps = buildApprovalSteps(
      [TEAM_LEAD, MANAGER, HR],
      { teamLeadUserId: 'lead-user', managerUserId: 'manager-user' },
      'employee-user',
    );
    expect(
      steps.map((step) => [step.role, step.approverUserId, step.status]),
    ).toEqual([
      [TEAM_LEAD, 'lead-user', 'PENDING'],
      [MANAGER, 'manager-user', 'PENDING'],
      [HR, null, 'PENDING'],
    ]);
    expect(currentStepIndex(steps)).toBe(0);
  });

  it('saute le chef d’équipe absent ou demandeur lui-même', () => {
    const steps = buildApprovalSteps(
      [TEAM_LEAD, MANAGER, HR],
      { teamLeadUserId: 'employee-user', managerUserId: null },
      'employee-user',
    );
    expect(steps.map((step) => step.status)).toEqual([
      'SKIPPED',
      'SKIPPED',
      'PENDING',
    ]);
    expect(currentStepIndex(steps)).toBe(2);
  });

  it('confie la demande aux RH si toutes les étapes sont sautées', () => {
    const steps = buildApprovalSteps(
      [TEAM_LEAD],
      { teamLeadUserId: null, managerUserId: null },
      'employee-user',
    );
    expect(steps.at(-1)).toEqual(
      expect.objectContaining({ role: HR, status: 'PENDING' }),
    );
  });

  it('ne laisse décider que le valideur de l’étape en cours', () => {
    const [leadStep, , hrStep] = buildApprovalSteps(
      [TEAM_LEAD, MANAGER, HR],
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
    const steps = buildApprovalSteps(
      [TEAM_LEAD, HR],
      { teamLeadUserId: 'lead-user', managerUserId: null },
      'employee-user',
    );
    const first = applyDecision(steps, 'lead-user', true, null);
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
    const steps = buildApprovalSteps(
      [TEAM_LEAD, HR],
      { teamLeadUserId: 'lead-user', managerUserId: null },
      'employee-user',
    );
    const result = applyDecision(steps, 'lead-user', false, 'Période chargée');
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
