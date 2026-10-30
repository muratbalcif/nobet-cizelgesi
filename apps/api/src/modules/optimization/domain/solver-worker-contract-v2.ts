import Ajv2020 from 'ajv/dist/2020';
import { readFileSync } from 'node:fs';
import { SolverInputV3, validateSolverInputV3, validateSolverOutputV3 } from './solver-contract-v3';

const ajv=new Ajv2020({strict:true,allErrors:true});
const requestSchema=JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-worker-request-v2.schema.json'),'utf8')) as object;
const responseSchema=JSON.parse(readFileSync(require.resolve('@nobet/contracts/solver-worker-response-v2.schema.json'),'utf8')) as object;
const requestValidator=ajv.compile(requestSchema);
const responseValidator=ajv.compile(responseSchema);

export function createGenericWorkerRequest(correlationId:string,input:unknown) {
  if(typeof correlationId!=='string'||correlationId.length<1||correlationId.length>128)throw Error('SOLVER_WORKER_V2_CORRELATION_INVALID');
  const envelope={protocolVersion:'2.0',correlationId,input:validateSolverInputV3(input)};
  if(!requestValidator(envelope))throw Error('SOLVER_WORKER_V2_REQUEST_INVALID');
  return envelope;
}
export function verifyGenericWorkerResponse(value:unknown,correlationId:string,input:SolverInputV3) {
  if(!responseValidator(value)||!value||typeof value!=='object')throw Error('SOLVER_WORKER_V2_RESPONSE_INVALID');
  const envelope=value as {protocolVersion:string;correlationId:string;output:unknown};
  if(envelope.protocolVersion!=='2.0'||envelope.correlationId!==correlationId)
    throw Error('SOLVER_WORKER_V2_CORRELATION_MISMATCH');
  return validateSolverOutputV3(envelope.output,input);
}
/**
 * Explicit version selection; this has no side effects and does not enable V3
 * in production queue. Real dispatch requires full V3 attestation and persistence.
 */
export function chooseSolverProtocol(schemaVersion:unknown):'LEGACY_V2'|'GENERIC_V3' {
  if(schemaVersion==='2.0')return 'LEGACY_V2';
  if(schemaVersion==='3.0')return 'GENERIC_V3';
  throw Error('SOLVER_SCHEMA_VERSION_UNSUPPORTED');
}
