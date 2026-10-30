const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateSolverInputV3,validateSolverOutputV3}=require('../dist/modules/optimization/domain/solver-contract-v3');
const {buildSolverInputSnapshotV3,verifySolverInputSnapshotV3}=require('../dist/modules/optimization/domain/solver-input-snapshot-v3');

function data(){
  return {schemaVersion:'3.0',jobId:'job-synthetic',tenantId:'security-tenant',
    scheduleId:'schedule-1',revisionId:'revision-1',ruleProfileVersionId:'profile-1',
    ruleProfileSchemaVersion:3,ruleProfileChecksum:'a'.repeat(64),ruleProfileHash:'a'.repeat(64),
    timezone:'Europe/Istanbul',seed:7,timeLimitSeconds:10,minimumRestMinutes:660,
    maximumWorkMinutesPerRolling7Days:2880,maximumConsecutiveShiftDays:6,
    fairnessWeights:{night:35,weekend:35,holiday:20,preference:10},
    employees:[{id:'guard-1',jobCategoryCode:'GUARD',skillCodes:['PATROL','CCTV'],fte:1,eligible:true}],
    shifts:[{id:'shift-1',startsAt:'2026-11-02T06:00:00Z',endsAt:'2026-11-02T14:00:00Z',
      requiredCount:1,jobCategoryCode:'GUARD',requiredSkillCodes:['CCTV','PATROL'],localDate:'2026-11-02',dayType:'WEEKDAY',period:'DAY'}],
    approvedAbsences:[],unavailablePeriods:[],preferences:[],lockedAssignments:[],historicalWorkload:[]};
}
test('V3 generic snapshot is canonical and cannot be edited after hashing',()=>{
  const built=buildSolverInputSnapshotV3(data());
  assert.equal(validateSolverInputV3(built.payload).schemaVersion,'3.0');
  assert.equal(verifySolverInputSnapshotV3(built.payload,built.snapshotHash).tenantId,'security-tenant');
  const changed=structuredClone(built.payload);
  changed.employees[0].jobCategoryCode='OPERATOR';
  assert.throws(()=>verifySolverInputSnapshotV3(changed,built.snapshotHash),/TAMPERED/);
  assert.equal(built.snapshotHash,buildSolverInputSnapshotV3(data()).snapshotHash);
});
test('V3 rejects foreign locked assignments and duplicate employees',()=>{
  assert.throws(()=>validateSolverInputV3({...data(),snapshotHash:'sha256:'+'0'.repeat(64),
    lockedAssignments:[{employeeId:'other-tenant',shiftId:'shift-1'}]}),/LOCK_INVALID/);
  const sample=data();
  assert.throws(()=>validateSolverInputV3({...sample,snapshotHash:'sha256:'+'0'.repeat(64),
    employees:[...sample.employees,...sample.employees]}),/DUPLICATE_ID/);
});
test('V3 output validation rejects wrong role, missing shift, absence and stale identity',()=>{
  const input=buildSolverInputSnapshotV3(data()).payload;
  const result={schemaVersion:'3.0',jobId:input.jobId,tenantId:input.tenantId,
    scheduleId:input.scheduleId,revisionId:input.revisionId,snapshotHash:input.snapshotHash,
    ruleProfileVersionId:input.ruleProfileVersionId,solverVersion:'ortools-generic-v3',status:'FEASIBLE',
    assignments:[{employeeId:'guard-1',shiftId:'shift-1'}],diagnostics:[],objective:{value:0,components:{}},
    fairnessReport:[
      ['TOTAL_WORK_MINUTES',100,480],
      ['HISTORICAL_WORKLOAD_MINUTES',100,0],
      ['NIGHT_MINUTES',35,0],['WEEKEND_MINUTES',35,0],
      ['HOLIDAY_MINUTES',20,0],['PREFERENCE',10,0],
    ].map(([component,weight,value])=>({
      employeeId:'guard-1',component,target:value,actual:value,deviation:0,weight,objectiveComponent:0,
    })),runtimeMs:2,seed:input.seed};
  assert.equal(validateSolverOutputV3(result,input).status,'FEASIBLE');
  assert.throws(()=>validateSolverOutputV3({...result,tenantId:'foreign'},input),/IDENTITY_MISMATCH/);
  assert.throws(()=>validateSolverOutputV3({...result,assignments:[]},input),/COVERAGE_INVALID/);
  const other=buildSolverInputSnapshotV3({...data(),employees:[{...data().employees[0],jobCategoryCode:'OPERATOR'}]}).payload;
  assert.throws(()=>validateSolverOutputV3({...result,snapshotHash:other.snapshotHash},other),/INELIGIBLE_ASSIGNMENT/);
  const absent=buildSolverInputSnapshotV3({...data(),
    approvedAbsences:[{employeeId:'guard-1',startsAt:'2026-11-02T00:00:00Z',endsAt:'2026-11-03T00:00:00Z'}]}).payload;
  assert.throws(()=>validateSolverOutputV3({...result,snapshotHash:absent.snapshotHash},absent),/ABSENCE_CONFLICT/);
});
test('V1/V2 payloads cannot masquerade as V3',()=>{
  assert.throws(()=>validateSolverInputV3({...data(),schemaVersion:'2.0',snapshotHash:'sha256:'+'0'.repeat(64)}),/SCHEMA_INVALID/);
});
