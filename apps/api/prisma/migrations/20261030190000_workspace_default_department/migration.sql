-- Preserve existing workspace and employee data while making the onboarding unit
-- available as a real tenant-scoped Department for scheduling.
INSERT INTO "Department" ("id", "organizationId", "name")
SELECT gen_random_uuid()::text, organization."id", organization."unitName"
FROM "Organization" AS organization
WHERE NOT EXISTS (
  SELECT 1
  FROM "Department" AS department
  WHERE department."organizationId" = organization."id"
    AND department."name" = organization."unitName"
)
ON CONFLICT ("organizationId", "name") DO NOTHING;

-- Existing employees without an explicit department belong to their workspace's
-- onboarding unit. Keep explicitly assigned departments unchanged.
UPDATE "Employee" AS employee
SET "departmentId" = department."id"
FROM "Organization" AS organization
JOIN "Department" AS department
  ON department."organizationId" = organization."id"
 AND department."name" = organization."unitName"
WHERE employee."organizationId" = organization."id"
  AND employee."departmentId" IS NULL;
