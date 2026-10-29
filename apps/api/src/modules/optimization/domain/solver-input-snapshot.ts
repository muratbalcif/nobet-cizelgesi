import { createHash } from 'node:crypto';
import { SolverInputV2, validateSolverInputV2 } from './solver-contract-v2';

export interface BuiltSolverInputSnapshot {
  readonly canonicalJson: string;
  readonly snapshotHash: string;
  readonly payload: SolverInputV2;
}

type InputWithoutHash = Omit<SolverInputV2, 'snapshotHash'>;

const EMPTY_HASH = `sha256:${'0'.repeat(64)}`;

export function buildSolverInputSnapshotV2(input: InputWithoutHash): BuiltSolverInputSnapshot {
  const candidate = normalizePayload({ ...structuredClone(input), snapshotHash: EMPTY_HASH });
  validateSolverInputV2(candidate);

  const { snapshotHash: _omitted, ...hashContent } = candidate;
  const canonicalHashContent = canonicalizeJson(hashContent);
  const snapshotHash = `sha256:${createHash('sha256').update(canonicalHashContent, 'utf8').digest('hex')}`;
  const payload = deepFreeze(validateSolverInputV2(normalizePayload({ ...candidate, snapshotHash })));
  const canonicalJson = canonicalizeJson(payload);
  return Object.freeze({ canonicalJson, snapshotHash, payload });
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(sortObjectKeys(value));
}

function normalizePayload(input: Record<string, unknown>): SolverInputV2 {
  const copy = structuredClone(input) as Record<string, unknown>;
  const employees = asRecords(copy.employees).map((employee): Record<string, unknown> => ({
    ...employee,
    skillCodes: [...asStrings(employee.skillCodes)].sort(compare),
  })).sort((left, right) => compare(String(left.id), String(right.id)));
  const shifts = asRecords(copy.shifts).sort((left, right) => compare(String(left.startsAt), String(right.startsAt)) || compare(String(left.id), String(right.id)));
  const byEmployeeAndPeriod = (items: unknown) => asRecords(items).sort((left, right) =>
    compare(String(left.employeeId), String(right.employeeId)) || compare(String(left.startsAt ?? ''), String(right.startsAt ?? ''))
      || compare(String(left.endsAt ?? ''), String(right.endsAt ?? '')) || compare(String(left.code ?? ''), String(right.code ?? '')));
  const lockedAssignments = asRecords(copy.lockedAssignments).sort((left, right) =>
    compare(String(left.employeeId), String(right.employeeId)) || compare(String(left.shiftId), String(right.shiftId)));
  const historicalWorkload = asRecords(copy.historicalWorkload).sort((left, right) => compare(String(left.employeeId), String(right.employeeId)));
  return {
    ...copy,
    employees,
    shifts,
    approvedAbsences: byEmployeeAndPeriod(copy.approvedAbsences),
    unavailablePeriods: byEmployeeAndPeriod(copy.unavailablePeriods),
    preferences: byEmployeeAndPeriod(copy.preferences),
    lockedAssignments,
    historicalWorkload,
  } as unknown as SolverInputV2;
}

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort(compare).map((key) => [key, sortObjectKeys((value as Record<string, unknown>)[key])]));
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value) ? value as Array<Record<string, unknown>> : [];
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
