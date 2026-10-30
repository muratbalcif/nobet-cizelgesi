-- Additive V3 shift qualification identity; all existing shifts retain NULL and existing audit assignments.
ALTER TABLE "ShiftInstance" ADD COLUMN "jobCategoryId" TEXT;
CREATE INDEX "ShiftInstance_organizationId_jobCategoryId_idx" ON "ShiftInstance"("organizationId","jobCategoryId");
ALTER TABLE "ShiftInstance" ADD CONSTRAINT "ShiftInstance_jobCategoryId_organizationId_fkey"
 FOREIGN KEY ("jobCategoryId","organizationId") REFERENCES "JobCategory"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ScheduleRevision" ADD COLUMN "ruleProfileVersionId" TEXT;
CREATE INDEX "ScheduleRevision_organizationId_ruleProfileVersionId_idx"
  ON "ScheduleRevision"("organizationId","ruleProfileVersionId");
ALTER TABLE "ScheduleRevision" ADD CONSTRAINT "ScheduleRevision_ruleProfileVersionId_organizationId_fkey"
  FOREIGN KEY ("ruleProfileVersionId","organizationId")
  REFERENCES "RuleProfileVersion"("id","organizationId")
  ON DELETE RESTRICT ON UPDATE CASCADE;
