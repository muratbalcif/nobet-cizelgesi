/** Pure contract boundary validation. A separate scheduling hard-rule validator is
 * still required before READY or PUBLISHED. Never use this alone as publish authority.
 */
import { evaluateSchedulingRules, RuleEngineInput } from './evaluate-scheduling-rules';
export type SolverStatus = 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'UNKNOWN' | 'CANCELLED' | 'INVALID_INPUT' | 'ENGINE_ERROR';

export interface SolverResultContext {
  readonly jobId: string;
  readonly snapshotHash: string;
  readonly employeeIds: readonly string[];
  readonly shiftIds: readonly string[];
}

export function validateSolverResultV1(data: unknown, expected: SolverResultContext) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('INVALID_SOLVER_OUTPUT');
  const result = data as Record<string, unknown>;
  if (result.schemaVersion !== '1.0') throw new Error('UNSUPPORTED_SOLVER_VERSION');
  if (result.jobId !== expected.jobId || result.snapshotHash !== expected.snapshotHash) throw new Error('STALE_SOLVER_OUTPUT');
  const statuses: SolverStatus[] = ['OPTIMAL','FEASIBLE','INFEASIBLE','UNKNOWN','CANCELLED','INVALID_INPUT','ENGINE_ERROR'];
  if (!statuses.includes(result.status as SolverStatus)) throw new Error('INVALID_SOLVER_STATUS');
  if (!Array.isArray(result.assignments)) throw new Error('INVALID_ASSIGNMENTS');
  const allowedEmployees = new Set(expected.employeeIds);
  const allowedShifts = new Set(expected.shiftIds);
  const dedupe = new Set<string>();
  for (const item of result.assignments) {
    if (!item || typeof item !== 'object') throw new Error('INVALID_ASSIGNMENT');
    const assignment = item as Record<string, unknown>;
    if (typeof assignment.employeeId !== 'string' || !allowedEmployees.has(assignment.employeeId) ||
        typeof assignment.shiftId !== 'string' || !allowedShifts.has(assignment.shiftId)) {
      throw new Error('FOREIGN_SOLVER_ASSIGNMENT');
    }
    const key = JSON.stringify([assignment.employeeId, assignment.shiftId]);
    if (dedupe.has(key)) throw new Error('DUPLICATE_SOLVER_ASSIGNMENT');
    dedupe.add(key);
  }
  if (result.status !== 'OPTIMAL' && result.status !== 'FEASIBLE' && result.assignments.length > 0) {
    throw new Error('NON_FEASIBLE_OUTPUT_HAS_ASSIGNMENTS');
  }
  return result as Record<string, unknown> & { status: SolverStatus };
}

/** Validates solver identity/shape and then applies workspace-snapshot hard rules.
 * The caller must construct ruleInput from the same tenant-scoped snapshot bound to
 * expected.snapshotHash; this pure boundary does not load tenant data or publish work.
 */
export function validateSolverResultAgainstRules(
  data: unknown,
  expected: SolverResultContext,
  ruleInput: Omit<RuleEngineInput, 'assignments'>,
) {
  const result = validateSolverResultV1(data, expected);
  if (!sameIdentifiers(ruleInput.employees.map(({ id }) => id), expected.employeeIds)
    || !sameIdentifiers(ruleInput.shifts.map(({ id }) => id), expected.shiftIds)) {
    throw new Error('SOLVER_RULE_INPUT_SCOPE_MISMATCH');
  }
  const evaluation = evaluateSchedulingRules({
    ...ruleInput,
    assignments: result.assignments as Array<{ employeeId: string; shiftId: string }>,
  });
  if (evaluation.hardViolations.length) {
    throw Object.assign(new Error('SOLVER_HARD_RULE_VIOLATION'), { violations: evaluation.hardViolations });
  }
  return Object.freeze({ result, evaluation });
}

function sameIdentifiers(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === left.length && b.size === right.length && a.size === b.size && [...a].every((item) => b.has(item));
}
