-- Add immutable revision lineage without removing or rewriting existing schedule data.
CREATE TYPE "ScheduleRevisionStatus" AS ENUM ('DRAFT', 'GENERATING', 'READY', 'PUBLISHED', 'ARCHIVED');

ALTER TABLE "Schedule"
  ADD COLUMN "currentPublishedRevisionId" TEXT;

CREATE TABLE "ScheduleRevision" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "scheduleId" TEXT NOT NULL,
  "revisionNumber" INTEGER NOT NULL,
  "status" "ScheduleRevisionStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "startDate" DATE NOT NULL,
  "endDate" DATE NOT NULL,
  "parentRevisionId" TEXT,
  "rulesetVersionId" TEXT,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ScheduleRevision_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Schedule_currentPublishedRevisionId_key"
  ON "Schedule"("currentPublishedRevisionId");
CREATE UNIQUE INDEX "ScheduleRevision_id_organizationId_key"
  ON "ScheduleRevision"("id", "organizationId");
CREATE UNIQUE INDEX "ScheduleRevision_scheduleId_revisionNumber_key"
  ON "ScheduleRevision"("scheduleId", "revisionNumber");
CREATE INDEX "ScheduleRevision_organizationId_scheduleId_status_idx"
  ON "ScheduleRevision"("organizationId", "scheduleId", "status");

INSERT INTO "ScheduleRevision" (
  "id", "organizationId", "scheduleId", "revisionNumber", "status", "version",
  "startDate", "endDate", "createdAt", "updatedAt"
)
SELECT gen_random_uuid()::text, s."organizationId", s."id", 1,
       s."status"::text::"ScheduleRevisionStatus", s."version",
       s."startDate", s."endDate", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Schedule" s;

UPDATE "Schedule" s
SET "currentPublishedRevisionId" = r."id"
FROM "ScheduleRevision" r
WHERE r."scheduleId" = s."id"
  AND r."organizationId" = s."organizationId"
  AND s."status" = 'PUBLISHED';

ALTER TABLE "ScheduleRevision"
  ADD CONSTRAINT "ScheduleRevision_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ScheduleRevision_scheduleId_organizationId_fkey"
    FOREIGN KEY ("scheduleId", "organizationId") REFERENCES "Schedule"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "ScheduleRevision_parentRevisionId_organizationId_fkey"
    FOREIGN KEY ("parentRevisionId", "organizationId") REFERENCES "ScheduleRevision"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ScheduleRevision_rulesetVersionId_organizationId_fkey"
    FOREIGN KEY ("rulesetVersionId", "organizationId") REFERENCES "RuleSetVersion"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Schedule"
  ADD CONSTRAINT "Schedule_currentPublishedRevisionId_fkey"
    FOREIGN KEY ("currentPublishedRevisionId") REFERENCES "ScheduleRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ShiftInstance"
  ADD COLUMN "revisionId" TEXT;

UPDATE "ShiftInstance" si
SET "revisionId" = r."id"
FROM "ScheduleRevision" r
WHERE r."scheduleId" = si."scheduleId"
  AND r."organizationId" = si."organizationId";

ALTER TABLE "ShiftInstance"
  ALTER COLUMN "revisionId" SET NOT NULL,
  ADD CONSTRAINT "ShiftInstance_revisionId_organizationId_fkey"
    FOREIGN KEY ("revisionId", "organizationId") REFERENCES "ScheduleRevision"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "ShiftInstance_id_revisionId_organizationId_key"
  ON "ShiftInstance"("id", "revisionId", "organizationId");
CREATE INDEX "ShiftInstance_organizationId_revisionId_startsAt_idx"
  ON "ShiftInstance"("organizationId", "revisionId", "startsAt");

ALTER TABLE "Assignment"
  ADD COLUMN "revisionId" TEXT;

UPDATE "Assignment" a
SET "revisionId" = si."revisionId"
FROM "ShiftInstance" si
WHERE si."id" = a."shiftId"
  AND si."organizationId" = a."organizationId";

ALTER TABLE "Assignment"
  ALTER COLUMN "revisionId" SET NOT NULL,
  ADD CONSTRAINT "Assignment_revisionId_organizationId_fkey"
    FOREIGN KEY ("revisionId", "organizationId") REFERENCES "ScheduleRevision"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "Assignment_shiftId_revisionId_organizationId_fkey"
    FOREIGN KEY ("shiftId", "revisionId", "organizationId") REFERENCES "ShiftInstance"("id", "revisionId", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "Assignment_organizationId_revisionId_idx"
  ON "Assignment"("organizationId", "revisionId");
