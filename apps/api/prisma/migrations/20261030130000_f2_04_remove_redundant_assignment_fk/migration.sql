-- The revision-scoped composite FK already validates shiftId and organizationId,
-- while also preventing an assignment from pointing at a different revision.
ALTER TABLE "Assignment"
  DROP CONSTRAINT "Assignment_shiftId_organizationId_fkey";
