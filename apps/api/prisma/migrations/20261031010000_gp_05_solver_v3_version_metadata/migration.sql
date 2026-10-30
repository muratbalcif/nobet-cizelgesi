-- GP-05: additive version metadata. Legacy rows remain '2.0', with original hashes and encrypted payload untouched.
ALTER TABLE "SolverInputSnapshot"
  ADD COLUMN "contractVersion" VARCHAR(8) NOT NULL DEFAULT '2.0',
  ADD COLUMN "ruleProfileVersionId" TEXT,
  ADD COLUMN "ruleProfileChecksum" CHAR(64);
ALTER TABLE "SolverInputSnapshot" ALTER COLUMN "rulesetVersionId" DROP NOT NULL;
ALTER TABLE "GenerationJob"
  ADD COLUMN "contractVersion" VARCHAR(8) NOT NULL DEFAULT '2.0',
  ADD COLUMN "ruleProfileVersionId" TEXT;

ALTER TABLE "SolverInputSnapshot" ADD CONSTRAINT "SolverInputSnapshot_contract_version_check"
  CHECK (
    ("contractVersion" = '2.0' AND "rulesetVersionId" IS NOT NULL
      AND "ruleProfileVersionId" IS NULL AND "ruleProfileChecksum" IS NULL)
    OR
    ("contractVersion" = '3.0' AND "rulesetVersionId" IS NULL
      AND "ruleProfileVersionId" IS NOT NULL AND "ruleProfileChecksum" IS NOT NULL)
  );
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_contract_version_check"
  CHECK (("contractVersion" = '2.0' AND "ruleProfileVersionId" IS NULL)
       OR ("contractVersion" = '3.0' AND "ruleProfileVersionId" IS NOT NULL));
CREATE INDEX "SolverInputSnapshot_organizationId_ruleProfileVersionId_idx"
  ON "SolverInputSnapshot"("organizationId", "ruleProfileVersionId");
CREATE INDEX "GenerationJob_organizationId_contractVersion_idx"
  ON "GenerationJob"("organizationId", "contractVersion");

-- Cross-tenant profile validation is enforced by a composite FK. This does not
-- alter existing rows and works with nullable V2 legacy references.
CREATE UNIQUE INDEX "RuleProfileVersion_id_organizationId_key"
  ON "RuleProfileVersion"("id", "organizationId");
ALTER TABLE "SolverInputSnapshot" ADD CONSTRAINT "SolverInputSnapshot_ruleProfileVersionId_organizationId_fkey"
  FOREIGN KEY ("ruleProfileVersionId", "organizationId")
  REFERENCES "RuleProfileVersion"("id", "organizationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_ruleProfileVersionId_organizationId_fkey"
  FOREIGN KEY ("ruleProfileVersionId", "organizationId")
  REFERENCES "RuleProfileVersion"("id", "organizationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
