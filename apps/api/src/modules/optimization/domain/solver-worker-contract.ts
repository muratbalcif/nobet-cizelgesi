import Ajv2020 from 'ajv/dist/2020';
import { readFileSync } from 'node:fs';
import { validateSolverInputV2, validateSolverOutputV2, SolverInputV2 } from './solver-contract-v2';

export interface SolverWorkerRequestV1 {
  readonly protocolVersion: '1.0';
  readonly correlationId: string;
  readonly input: SolverInputV2;
}

export interface SolverWorkerResponseV1 {
  readonly protocolVersion: '1.0';
  readonly correlationId: string;
  readonly output: Record<string, unknown> & { status: string };
}

const ajv = new Ajv2020({ allErrors: true, strict: true });
const requestValidator = ajv.compile(JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-worker-request-v1.schema.json'), 'utf8')) as object);
const responseValidator = ajv.compile(JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-worker-response-v1.schema.json'), 'utf8')) as object);

export function createSolverWorkerRequest(correlationId: string, input: unknown): SolverWorkerRequestV1 {
  if (!validCorrelationId(correlationId)) throw new Error('SOLVER_WORKER_REQUEST_INVALID');
  return validateSolverWorkerRequest({ protocolVersion: '1.0', correlationId, input });
}

export function validateSolverWorkerRequest(value: unknown): SolverWorkerRequestV1 {
  if (!isRecord(value)) throw new Error('SOLVER_WORKER_REQUEST_INVALID');
  if (value.protocolVersion === undefined) throw new Error('SOLVER_WORKER_REQUEST_INVALID');
  if (value.protocolVersion !== '1.0') throw new Error('UNSUPPORTED_SOLVER_WORKER_PROTOCOL');
  if (!requestValidator(value)) throw new Error('SOLVER_WORKER_REQUEST_INVALID');
  if (!validCorrelationId(value.correlationId)) throw new Error('SOLVER_WORKER_REQUEST_INVALID');
  return { protocolVersion: '1.0', correlationId: value.correlationId, input: validateSolverInputV2(value.input) };
}

export function validateSolverWorkerResponse(value: unknown, expectedCorrelationId: string, expectedInput: SolverInputV2): Record<string, unknown> & { status: string } {
  if (!isRecord(value)) throw new Error('SOLVER_WORKER_RESPONSE_INVALID');
  if (value.protocolVersion === undefined) throw new Error('SOLVER_WORKER_RESPONSE_INVALID');
  if (value.protocolVersion !== '1.0') throw new Error('UNSUPPORTED_SOLVER_WORKER_PROTOCOL');
  if (!responseValidator(value)) throw new Error('SOLVER_WORKER_RESPONSE_INVALID');
  if (!validCorrelationId(value.correlationId)) throw new Error('SOLVER_WORKER_RESPONSE_INVALID');
  if (value.correlationId !== expectedCorrelationId) throw new Error('SOLVER_WORKER_CORRELATION_MISMATCH');
  return validateSolverOutputV2(value.output, expectedInput);
}

function validCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 128;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
