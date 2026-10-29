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
  }
  return value as Record<string, unknown> & { status: string };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function snake(value: string): string {
  return value.replace(/[A-Z]/gu, (letter) => `_${letter}`).toUpperCase();
}
