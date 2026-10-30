const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'../prisma/migrations');
const s1=readFileSync(join(root,'20261031010000_gp_05_solver_v3_version_metadata/migration.sql'),'utf8');
const s2=readFileSync(join(root,'20261031020000_gp_05_shift_category_identity/migration.sql'),'utf8');
test('V3 migration retains V2 snapshot metadata and legacy assignment rows',()=>{
  assert.equal((s1.match(/DEFAULT '2.0'/g)||[]).length,2);
  assert.match(s1,/ALTER TABLE "SolverInputSnapshot" ALTER COLUMN "rulesetVersionId" DROP NOT NULL/);
  assert.match(s1,/contract_version_check/);
  for(const sql of [s1,s2]){
    assert.doesNotMatch(sql,/\b(?:DROP TABLE|TRUNCATE|DELETE FROM|UPDATE "Assignment"|UPDATE "ScheduleRevision")\b/i);
  }
});
test('V3 rule profile and shift categories are bound to the same tenant',()=>{
  assert.match(s1,/SolverInputSnapshot_ruleProfileVersionId_organizationId_fkey/);
  assert.match(s1,/GenerationJob_ruleProfileVersionId_organizationId_fkey/);
  assert.match(s2,/ShiftInstance_jobCategoryId_organizationId_fkey/);
  assert.match(s2,/ScheduleRevision_ruleProfileVersionId_organizationId_fkey/);
  assert.match(s2,/FOREIGN KEY \("jobCategoryId","organizationId"\)/);
  assert.match(s2,/FOREIGN KEY \("ruleProfileVersionId","organizationId"\)/);
});
test('generic rollout must stay opt-in at three independent enforcement points',()=>{
  const base=join(__dirname,'../src/modules');
  const files=[
    'optimization/infrastructure/prisma-solver-snapshot-store.ts',
    'optimization/infrastructure/generation.worker.ts',
    'scheduling/infrastructure/prisma-schedule-revision-persistence.ts',
  ];
  for(const p of files){
    assert.match(readFileSync(join(base,p),'utf8'),/GP05_GENERIC_SOLVER_ENABLED/);
  }
});

test('generic READY requires attested V3 result with matching profile and revision version',()=>{
  const source=readFileSync(join(__dirname,'../src/modules/scheduling/infrastructure/prisma-schedule-revision-persistence.ts'),'utf8');
  assert.match(source,/SCHEDULE_V3_VALIDATED_GENERATION_REQUIRED/);
  assert.match(source,/latestJob\.contractVersion !== '3\.0'/);
  assert.match(source,/latestJob\.ruleProfileVersionId !== current\.ruleProfileVersionId/);
});

test('the shared contracts package exposes every required V3 schema',()=>{
  const pkg=JSON.parse(readFileSync(join(__dirname,'../../../packages/contracts/package.json'),'utf8'));
  for(const name of ['solver-input-v3.schema.json','solver-output-v3.schema.json',
    'solver-worker-request-v2.schema.json','solver-worker-response-v2.schema.json']){
    assert.equal(pkg.exports['./'+name],'./'+name);
    assert.ok(pkg.files.includes(name));
  }
});
