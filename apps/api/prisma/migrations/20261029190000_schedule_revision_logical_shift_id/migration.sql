-- Preserve logical shift identity when a revision fork creates new ShiftInstance rows.
-- Existing rows remain addressable by their original IDs and receive those IDs as lineage keys.
ALTER TABLE "ShiftInstance" ADD COLUMN "logicalShiftId" TEXT;

UPDATE "ShiftInstance"
SET "logicalShiftId" = "id"
WHERE "logicalShiftId" IS NULL;

ALTER TABLE "ShiftInstance" ALTER COLUMN "logicalShiftId" SET NOT NULL;

