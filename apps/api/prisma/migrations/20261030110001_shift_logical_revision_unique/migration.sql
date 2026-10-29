-- The revisionId column is introduced and backfilled by 20261030110000_f2_04_schedule_revisions.
-- Keep the logical-shift uniqueness constraint after that migration in clean installs.
CREATE UNIQUE INDEX "ShiftInstance_revisionId_logicalShiftId_key"
ON "ShiftInstance"("revisionId", "logicalShiftId");
