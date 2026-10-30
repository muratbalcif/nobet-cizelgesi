const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sql=fs.readFileSync(path.join(__dirname,'../prisma/migrations/20261031010000_gp_05_solver_v3_version_metadata/migration.sql'),'utf8');
test('V3 snapshot metadata is additive and defaults all existing rows to V2',()=>{
  assert.match(sql,/ADD COLUMN "contractVersion" VARCHAR\(8\) NOT NULL DEFAULT '2.0'/);
  assert.equal((sql.match(/ADD COLUMN "contractVersion"/g)??[]).length,2);
  assert.match(sql,/ALTER TABLE "SolverInputSnapshot" ALTER COLUMN "rulesetVersionId" DROP NOT NULL/);
  assert.match(sql,/SolverInputSnapshot_contract_version_check/);
  assert.match(sql,/GenerationJob_contract_version_check/);
  assert.doesNotMatch(sql,/\bTRUNCATE\b|\bDROP TABLE\b|\bDELETE FROM\b|\bUPDATE "SolverInputSnapshot"\b/i);
});
test('V3 profile relationship is tenant-scoped and cannot reference another tenant',()=>{
  for(const table of ['SolverInputSnapshot','GenerationJob']){
    assert.ok(sql.includes(`ALTER TABLE "${table}" ADD CONSTRAINT "${table}_ruleProfileVersionId_organizationId_fkey"`));
    assert.ok(sql.includes('FOREIGN KEY ("ruleProfileVersionId", "organizationId")'));
    assert.ok(sql.includes('REFERENCES "RuleProfileVersion"("id", "organizationId")'));
  }
});
test('V3 dispatch uses a separate validator and remains feature-flagged',()=>{
  const worker=fs.readFileSync(path.join(__dirname,'../src/modules/optimization/infrastructure/generation.worker.ts'),'utf8');
  const store=fs.readFileSync(path.join(__dirname,'../src/modules/optimization/infrastructure/prisma-solver-snapshot-store.ts'),'utf8');
  assert.match(worker,/SOLVER_CONTRACT_VERSION_MISMATCH/);
  assert.match(worker,/verifyGenericWorkerResponse/);
  assert.match(worker,/validateGenericHardRules/);
  assert.match(worker,/GP05_GENERIC_SOLVER_ENABLED/);
  assert.match(store,/GP05_GENERIC_SOLVER_ENABLED/);
});
