import { createHash } from 'node:crypto';
import { canonicalizeJson } from './solver-input-snapshot';
import { SolverInputV3, validateSolverInputV3 } from './solver-contract-v3';

type InputWithoutHash=Omit<SolverInputV3,'snapshotHash'>;
const fakeHash=`sha256:${'0'.repeat(64)}`;
const ascii=(a:string,b:string)=>a<b?-1:a>b?1:0;
function normalize(input:InputWithoutHash) {
  const c=structuredClone(input);
  return {
    ...c,
    employees:[...c.employees].map(e=>({...e,skillCodes:[...e.skillCodes].sort(ascii)})).sort((a,b)=>ascii(a.id,b.id)),
    shifts:[...c.shifts].map(s=>({...s,requiredSkillCodes:[...s.requiredSkillCodes].sort(ascii)})).sort((a,b)=>ascii(a.startsAt,b.startsAt)||ascii(a.id,b.id)),
    approvedAbsences:[...c.approvedAbsences].sort((a,b)=>ascii(a.employeeId,b.employeeId)||ascii(a.startsAt,b.startsAt)),
    unavailablePeriods:[...c.unavailablePeriods].sort((a,b)=>ascii(a.employeeId,b.employeeId)||ascii(a.startsAt,b.startsAt)),
    preferences:[...c.preferences].sort((a,b)=>ascii(a.employeeId,b.employeeId)||ascii(a.startsAt,b.startsAt)||ascii(a.code,b.code)),
    lockedAssignments:[...c.lockedAssignments].sort((a,b)=>ascii(a.employeeId,b.employeeId)||ascii(a.shiftId,b.shiftId)),
    historicalWorkload:[...c.historicalWorkload].sort((a,b)=>ascii(a.employeeId,b.employeeId)),
  };
}
export function buildSolverInputSnapshotV3(input:InputWithoutHash) {
  const normalized=normalize(input);
  validateSolverInputV3({...normalized,snapshotHash:fakeHash});
  const digest=createHash('sha256').update(canonicalizeJson(normalized),'utf8').digest('hex');
  const snapshotHash=`sha256:${digest}`;
  const payload=validateSolverInputV3({...normalized,snapshotHash});
  return Object.freeze({snapshotHash,canonicalJson:canonicalizeJson(payload),payload});
}
export function verifySolverInputSnapshotV3(value:unknown,expectedHash:string) {
  const parsed=validateSolverInputV3(value);
  const {snapshotHash:_omitted,...content}=parsed;
  const actual=`sha256:${createHash('sha256').update(canonicalizeJson(content),'utf8').digest('hex')}`;
  if(actual!==expectedHash||parsed.snapshotHash!==actual)throw Error('SOLVER_INPUT_V3_SNAPSHOT_TAMPERED');
  return parsed;
}
