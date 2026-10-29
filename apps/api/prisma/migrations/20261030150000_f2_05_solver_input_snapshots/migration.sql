-- Encrypted, immutable solver input references. Existing schedule rows are untouched.
CREATE TABLE "SolverInputSnapshot" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "sourceRevisionVersion" INTEGER NOT NULL,
    "rulesetVersionId" TEXT NOT NULL,
    "snapshotHash" CHAR(71) NOT NULL,
    "encryptionKeyId" VARCHAR(64) NOT NULL,
    "nonce" CHAR(16) NOT NULL,
    "authenticationTag" CHAR(24) NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SolverInputSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SolverInputSnapshot_jobId_key" ON "SolverInputSnapshot"("jobId");
CREATE UNIQUE INDEX "SolverInputSnapshot_id_organizationId_key" ON "SolverInputSnapshot"("id", "organizationId");
CREATE UNIQUE INDEX "SolverInputSnapshot_jobId_organizationId_key" ON "SolverInputSnapshot"("jobId", "organizationId");
CREATE INDEX "SolverInputSnapshot_organizationId_revisionId_createdAt_idx"
    ON "SolverInputSnapshot"("organizationId", "revisionId", "createdAt");
CREATE INDEX "SolverInputSnapshot_expiresAt_idx" ON "SolverInputSnapshot"("expiresAt");
CREATE UNIQUE INDEX "ScheduleRevision_id_scheduleId_organizationId_key"
    ON "ScheduleRevision"("id", "scheduleId", "organizationId");

ALTER TABLE "SolverInputSnapshot"
    ADD CONSTRAINT "SolverInputSnapshot_organizationId_fkey"
        FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "SolverInputSnapshot_scheduleId_revisionId_organizationId_fkey"
        FOREIGN KEY ("scheduleId", "revisionId", "organizationId")
        REFERENCES "ScheduleRevision"("scheduleId", "id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
    ADD CONSTRAINT "SolverInputSnapshot_rulesetVersionId_organizationId_fkey"
        FOREIGN KEY ("rulesetVersionId", "organizationId")
        REFERENCES "RuleSetVersion"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
