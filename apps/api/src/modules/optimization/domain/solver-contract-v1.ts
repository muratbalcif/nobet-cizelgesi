import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export interface SolverIdentityV1 {
  readonly schemaVersion: '1.0';
  readonly jobId: string;
  readonly tenantId: string;
  readonly scheduleId: string;
  readonly revisionId: string;
  readonly snapshotHash: string;
  readonly rulesetVersionId: string;
}

const contractsPath = resolve(__dirname, '../../../../../../packages/contracts');
const inputSchema = JSON.parse(readFileSync(resolve(contractsPath, 'solver-input-v1.schema.json'), 'utf8')) as object;
const outputSchema = JSON.parse(readFileSync(resolve(contractsPath, 'solver-output-v1.schema.json'), 'utf8')) as object;
const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const inputValidator = ajv.compile(inputSchema);
const outputValidator = ajv.compile(outputSchema);

const identityFields = ['jobId', 'tenantId', 'scheduleId', 'revisionId', 'snapshotHash', 'rulesetVersionId'] as const;

export function validateSolverInputV1(value: unknown): Record<string, unknown> & SolverIdentityV1 {
  const input = requireRecord(value, 'SOLVER_INPUT_INVALID');
  validateVersion(input, 'SOLVER_INPUT');
  validateRequiredStrings(input, identityFields, 'SOLVER_INPUT');
  assertValid(inputValidator, input, 'SOLVER_INPUT_SCHEMA_INVALID');
  return input as Record<string, unknown> & SolverIdentityV1;
}

export function validateSolverOutputV1(
  value: unknown,
  expectedInput?: unknown,
): Record<string, unknown> & SolverIdentityV1 & { readonly status: string; readonly diagnostics: unknown[] } {
  const output = requireRecord(value, 'SOLVER_OUTPUT_INVALID');
  validateVersion(output, 'SOLVER_OUTPUT');
  validateRequiredStrings(output, identityFields, 'SOLVER_OUTPUT');
  if (!Array.isArray(output.diagnostics)) throw new Error('SOLVER_OUTPUT_MISSING_DIAGNOSTICS');
  assertValid(outputValidator, output, 'SOLVER_OUTPUT_SCHEMA_INVALID');

  if (expectedInput !== undefined) {
    const expected = validateSolverInputV1(expectedInput);
    if (output.snapshotHash !== expected.snapshotHash) throw new Error('SOLVER_OUTPUT_SNAPSHOT_HASH_MISMATCH');
    if (output.rulesetVersionId !== expected.rulesetVersionId) throw new Error('SOLVER_OUTPUT_RULESET_VERSION_MISMATCH');
    if (identityFields.some((field) => field !== 'snapshotHash' && field !== 'rulesetVersionId' && output[field] !== expected[field])) {
      throw new Error('SOLVER_OUTPUT_IDENTITY_MISMATCH');
    }
  }
  return output as Record<string, unknown> & SolverIdentityV1 & { readonly status: string; readonly diagnostics: unknown[] };
}

function requireRecord(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(code);
  return value as Record<string, unknown>;
}

function validateVersion(value: Record<string, unknown>, prefix: 'SOLVER_INPUT' | 'SOLVER_OUTPUT'): void {
  if (value.schemaVersion === undefined) throw new Error(`${prefix}_MISSING_SCHEMA_VERSION`);
  if (value.schemaVersion !== '1.0') throw new Error('UNSUPPORTED_SOLVER_SCHEMA_VERSION');
}

function validateRequiredStrings(
  value: Record<string, unknown>,
  fields: readonly (keyof SolverIdentityV1)[],
  prefix: 'SOLVER_INPUT' | 'SOLVER_OUTPUT',
): void {
  for (const field of fields) {
    if (typeof value[field] !== 'string' || !(value[field] as string).trim()) {
      throw new Error(`${prefix}_MISSING_${field.replace(/[A-Z]/gu, (letter) => `_${letter}`).toUpperCase()}`);
    }
  }
}

function assertValid(validator: ((data: unknown) => boolean) & { errors?: Array<{ keyword?: string; instancePath?: string; params?: Record<string, unknown> }> | null }, value: unknown, code: string): void {
  if (validator(value)) return;
  const errors = validator.errors ?? [];
  const missing = errors.find((item) => item.keyword === 'required');
  if (missing?.params?.missingProperty === 'diagnostics') throw new Error('SOLVER_OUTPUT_MISSING_DIAGNOSTICS');
  throw new Error(code);
}
