import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';

export interface SolverInputV2 {
  readonly schemaVersion: '2.0';
  readonly jobId: string;
  readonly tenantId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
  readonly rulesetVersionId: string;
  readonly rulesetSchemaVersion: 1 | 2;
  readonly rulesetChecksum: string;
  readonly timezone: string;
  readonly seed: number;
  readonly timeLimitSeconds: number;
  readonly minimumRestMinutes: number;
  readonly maximumWorkMinutesPerRolling7Days: number;
  readonly maximumConsecutiveShiftDays: number;
  readonly employees: readonly unknown[];
  readonly shifts: readonly unknown[];
  readonly approvedAbsences: readonly unknown[];
  readonly unavailablePeriods: readonly unknown[];
  readonly preferences: readonly unknown[];
  readonly lockedAssignments: readonly unknown[];
  readonly historicalWorkload: readonly unknown[];
  readonly fairnessWeights: Readonly<{ night: number; weekend: number; holiday: number; preference: number }>;
}

const inputSchema = JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-input-v2.schema.json'), 'utf8')) as object;
const outputSchema = JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-output-v2.schema.json'), 'utf8')) as object;
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const inputValidator = ajv.compile(inputSchema);
const outputValidator = ajv.compile(outputSchema);
const identityFields = ['jobId', 'tenantId', 'scheduleId', 'revisionId', 'snapshotHash', 'rulesetVersionId'] as const;

export function validateSolverInputV2(value: unknown): SolverInputV2 {
  if (!isRecord(value)) throw new Error('SOLVER_INPUT_INVALID');
  if (value.schemaVersion === undefined) throw new Error('SOLVER_INPUT_MISSING_SCHEMA_VERSION');
  if (value.schemaVersion !== '2.0') throw new Error('UNSUPPORTED_SOLVER_SCHEMA_VERSION');
  for (const field of identityFields) {
    if (typeof value[field] !== 'string' || !value[field].trim()) throw new Error(`SOLVER_INPUT_MISSING_${snake(field)}`);
  }
  if (!inputValidator(value)) throw new Error('SOLVER_INPUT_V2_SCHEMA_INVALID');
  return value as unknown as SolverInputV2;
}

export function validateSolverOutputV2(value: unknown, expectedInput?: unknown): Record<string, unknown> & { status: string } {
  if (!isRecord(value)) throw new Error('SOLVER_OUTPUT_INVALID');
  if (value.schemaVersion === undefined) throw new Error('SOLVER_OUTPUT_MISSING_SCHEMA_VERSION');
  if (value.schemaVersion !== '2.0') throw new Error('UNSUPPORTED_SOLVER_SCHEMA_VERSION');
  if (typeof value.diagnostics === 'undefined') throw new Error('SOLVER_OUTPUT_MISSING_DIAGNOSTICS');
  if (!outputValidator(value)) throw new Error('SOLVER_OUTPUT_V2_SCHEMA_INVALID');
  if (expectedInput !== undefined) {
    const input = validateSolverInputV2(expectedInput);
    if (value.snapshotHash !== input.snapshotHash) throw new Error('SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH');
    if (value.rulesetVersionId !== input.rulesetVersionId) throw new Error('SOLVER_OUTPUT_RULESET_VERSION_MISMATCH');
    if (identityFields.some((field) => field !== 'snapshotHash' && field !== 'rulesetVersionId' && value[field] !== input[field])) {
      throw new Error('SOLVER_OUTPUT_IDENTITY_MISMATCH');
    }
    if (value.status === 'OPTIMAL' || value.status === 'FEASIBLE') validateFairnessReport(value.fairnessReport, input.employees.map((employee) => (employee as { id: string }).id), input.fairnessWeights);
  }
  return value as Record<string, unknown> & { status: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function snake(value: string): string {
  return value.replace(/[A-Z]/gu, (letter) => `_${letter}`).toUpperCase();
}

const fairnessComponents = ['TOTAL_WORK_MINUTES', 'HISTORICAL_WORKLOAD_MINUTES', 'NIGHT_MINUTES', 'WEEKEND_MINUTES', 'HOLIDAY_MINUTES', 'PREFERENCE'] as const;

function validateFairnessReport(value: unknown, employeeIds: readonly string[], weights: SolverInputV2['fairnessWeights']): void {
  if (!Array.isArray(value)) throw new Error('SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID');
  const rows = value as Array<Record<string, unknown>>;
  const expectedWeights: Record<string, number> = { TOTAL_WORK_MINUTES: 100, HISTORICAL_WORKLOAD_MINUTES: 100,
    NIGHT_MINUTES: weights.night, WEEKEND_MINUTES: weights.weekend, HOLIDAY_MINUTES: weights.holiday, PREFERENCE: weights.preference };
  const seen = new Set<string>();
  for (const row of rows) {
    if (typeof row.employeeId !== 'string' || typeof row.component !== 'string' || !fairnessComponents.includes(row.component as typeof fairnessComponents[number])) {
      throw new Error('SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID');
    }
    const { target, actual, deviation, weight, objectiveComponent } = row;
    if (![target, actual, deviation, weight, objectiveComponent].every((item) => typeof item === 'number' && Number.isFinite(item))
      || (weight as number) < 0 || Math.abs((deviation as number) - Math.abs((actual as number) - (target as number))) > 0.0011
      || Math.abs((objectiveComponent as number) - (deviation as number) * (weight as number)) > 0.11) {
      throw new Error('SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID');
    }
    if (weight !== expectedWeights[row.component]) throw new Error('SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID');
    const key = `${row.employeeId}\0${row.component}`;
    if (seen.has(key)) throw new Error('SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID');
    seen.add(key);
  }
  if (seen.size !== employeeIds.length * fairnessComponents.length
    || employeeIds.some((employeeId) => fairnessComponents.some((component) => !seen.has(`${employeeId}\0${component}`)))) {
    throw new Error('SOLVER_OUTPUT_V2_FAIRNESS_REPORT_INVALID');
  }
}
