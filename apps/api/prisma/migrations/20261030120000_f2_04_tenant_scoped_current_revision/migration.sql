-- Keep a schedule's published pointer within the same tenant as the revision.
ALTER TABLE "Schedule"
  DROP CONSTRAINT "Schedule_currentPublishedRevisionId_fkey",
  ADD CONSTRAINT "Schedule_currentPublishedRevisionId_organizationId_fkey"
    FOREIGN KEY ("currentPublishedRevisionId", "organizationId")
    REFERENCES "ScheduleRevision"("id", "organizationId")
    ON DELETE SET NULL ("currentPublishedRevisionId") ON UPDATE CASCADE;

DROP INDEX "Schedule_currentPublishedRevisionId_key";
CREATE UNIQUE INDEX "Schedule_currentPublishedRevisionId_organizationId_key"
  ON "Schedule"("currentPublishedRevisionId", "organizationId");
