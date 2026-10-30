const {test}=require('node:test');
const assert=require('node:assert/strict');
const {verifiedGenericSolverAssignments,verifiedSolverAssignments}=
  require('../dist/modules/scheduling/domain/schedule-calendar');

const identity={jobId:'job-synthetic',tenantId:'tenant-security',scheduleId:'schedule-1',
  revisionId:'revision-1',snapshotHash:'sha256:'+'a'.repeat(64),ruleProfileVersionId:'profile-v3'};
function result(){
  return {...identity,schemaVersion:'3.0',status:'OPTIMAL',
    assignments:[{employeeId:'person-1',shiftId:'shift-1'}],
    independentValidation:{valid:true,validatorVersion:'3',
      crossUnitTemporaryStaffing:'NOT_PRESENT',warnings:[],violations:[]}};
}
test('only correctly attested V3 output can project into calendar',()=>{
  assert.deepEqual(verifiedGenericSolverAssignments(result(),identity),
    {assignments:[{employeeId:'person-1',shiftId:'shift-1'}],warningCodes:[]});
  assert.equal(verifiedSolverAssignments(result(),{...identity,rulesetVersionId:'legacy'}),undefined);
});
test('generic projection fails closed for cross-tenant and replayed outputs',()=>{
  assert.equal(verifiedGenericSolverAssignments({...result(),tenantId:'foreign'},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),snapshotHash:'changed'},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),ruleProfileVersionId:'stale'},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),schemaVersion:'2.0'},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),status:'INFEASIBLE'},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),
    independentValidation:{...result().independentValidation,validatorVersion:'1'}},identity),undefined);
});
test('generic projection refuses duplicate, unverified external or incomplete proof',()=>{
  assert.equal(verifiedGenericSolverAssignments({...result(),
    assignments:[...result().assignments,...result().assignments]},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),
    independentValidation:{...result().independentValidation,crossUnitTemporaryStaffing:'UNVERIFIED'}},identity),undefined);
  assert.equal(verifiedGenericSolverAssignments({...result(),
    independentValidation:{...result().independentValidation,warnings:['UNVERIFIED']}},identity),undefined);
});
