import { evaluateSchedulingRules, RuleEngineDuty, RuleEngineInput } from './evaluate-scheduling-rules';
import { SolverInputV2 } from './solver-contract-v2';

export interface SolverResultIdentity {
  readonly jobId: string;
  readonly tenantId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
  readonly rulesetVersionId: string;
}

export interface IndependentValidationContext {
  readonly publishedDuties?: readonly RuleEngineDuty[];
  readonly hasUnverifiedTemporaryStaffing?: boolean;
}

export interface IndependentValidationAttestation {
  readonly valid: true;
  readonly validatorVersion: '1' | '3';
  readonly verifiedAt: string;
  readonly crossUnitTemporaryStaffing: 'NOT_PRESENT' | 'UNVERIFIED';
  readonly warnings: readonly string[];
  readonly violations: readonly never[];
}

const identityFields: readonly (keyof SolverResultIdentity)[] = ['jobId', 'tenantId', 'scheduleId', 'revisionId', 'snapshotHash', 'rulesetVersionId'];

export function validateIndependentSolverResult(
  result: Record<string, unknown>,
  input: SolverInputV2,
  policy: RuleEngineInput['snapshot'],
  expected: SolverResultIdentity,
  context: IndependentValidationContext = {},
): IndependentValidationAttestation {
  for (const field of identityFields) {
    if (input[field] !== expected[field] || result[field] !== expected[field]) {
      const code = field === 'tenantId' ? 'SOLVER_RESULT_TENANT_MISMATCH'
        : field === 'revisionId' || field === 'scheduleId' ? 'SOLVER_RESULT_REVISION_MISMATCH'
          : field === 'snapshotHash' ? 'SOLVER_RESULT_SNAPSHOT_HASH_MISMATCH'
            : field === 'rulesetVersionId' ? 'SOLVER_RESULT_RULESET_VERSION_MISMATCH'
              : 'SOLVER_RESULT_JOB_MISMATCH';
      throw new Error(code);
    }
  }
  if (result.status !== 'OPTIMAL' && result.status !== 'FEASIBLE') throw new Error('SOLVER_RESULT_STATUS_INVALID');
  if (!Array.isArray(result.assignments)) throw new Error('SOLVER_RESULT_ASSIGNMENTS_INVALID');

  const employees = input.employees as Array<{ id: string; profession: string; skillCodes: string[]; fte: number; eligible: boolean }>;
  const shifts = input.shifts as Array<{ id: string; startsAt: string; endsAt: string; localDate: string; dayType: 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'; period: 'DAY' | 'NIGHT'; requiredCount: number; profession: string; skillCode: string | null }>;
  const employeeIds = new Set(employees.map(({ id }) => id));
  const shiftIds = new Set(shifts.map(({ id }) => id));
  const assignments: Array<{ employeeId: string; shiftId: string }> = [];
  const seen = new Set<string>();
  for (const candidate of result.assignments) {
    if (!isRecord(candidate) || typeof candidate.employeeId !== 'string' || typeof candidate.shiftId !== 'string'
      || !employeeIds.has(candidate.employeeId) || !shiftIds.has(candidate.shiftId)) throw new Error('SOLVER_RESULT_ASSIGNMENT_INVALID');
    const key = `${candidate.employeeId}\0${candidate.shiftId}`;
    if (seen.has(key)) throw new Error('SOLVER_RESULT_ASSIGNMENT_INVALID');
    seen.add(key);
    assignments.push({ employeeId: candidate.employeeId, shiftId: candidate.shiftId });
  }
  if (shifts.some((shift) => assignments.filter((assignment) => assignment.shiftId === shift.id).length !== shift.requiredCount)) {
    throw new Error('SOLVER_RESULT_HARD_RULE_VIOLATION');
  }
  const locked = input.lockedAssignments as Array<{ employeeId: string; shiftId: string }>;
  if (locked.some(({ employeeId, shiftId }) => !seen.has(`${employeeId}\0${shiftId}`))) throw new Error('SOLVER_RESULT_HARD_RULE_VIOLATION');

  const evaluationInput: RuleEngineInput = {
    snapshot: policy,
    employees: employees.map((employee) => ({ id: employee.id, profession: employee.profession, skills: employee.skillCodes, fte: employee.fte, active: employee.eligible })),
    shifts: shifts.map((shift) => ({ ...shift, requiredSkillCode: shift.skillCode })),
    assignments,
    lockedAssignments: context.publishedDuties ?? [],
    approvedAbsences: input.approvedAbsences as RuleEngineInput['approvedAbsences'],
    unavailablePeriods: input.unavailablePeriods as RuleEngineInput['unavailablePeriods'],
    preferences: input.preferences as RuleEngineInput['preferences'],
  };
  let evaluation;
  try { evaluation = evaluateSchedulingRules(evaluationInput); }
  catch { throw new Error('SOLVER_RESULT_ASSIGNMENT_INVALID'); }
  if (evaluation.hardViolations.length) throw new Error('SOLVER_RESULT_HARD_RULE_VIOLATION');

  const warnings = context.hasUnverifiedTemporaryStaffing ? ['CROSS_UNIT_TEMPORARY_STAFFING_UNVERIFIED'] : [];
  return Object.freeze({ valid: true, validatorVersion: '1', verifiedAt: new Date().toISOString(),
    crossUnitTemporaryStaffing: context.hasUnverifiedTemporaryStaffing ? 'UNVERIFIED' : 'NOT_PRESENT',
    warnings: Object.freeze(warnings), violations: Object.freeze([]) });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
