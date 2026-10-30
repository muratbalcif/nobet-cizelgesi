-- GP-03: additive category model. Existing person/shift records and revision history are retained.
CREATE TABLE "JobCategory" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "displayName" VARCHAR(120) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "JobCategory_organizationId_code_key" ON "JobCategory"("organizationId", "code");
CREATE UNIQUE INDEX "JobCategory_id_organizationId_key" ON "JobCategory"("id", "organizationId");
CREATE INDEX "JobCategory_organizationId_active_idx" ON "JobCategory"("organizationId", "active");
ALTER TABLE "JobCategory" ADD CONSTRAINT "JobCategory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Employee" ADD COLUMN "jobCategoryId" TEXT;
ALTER TABLE "ShiftNeedRule" ADD COLUMN "jobCategoryId" TEXT;
ALTER TABLE "Employee" ALTER COLUMN "profession" DROP NOT NULL;
ALTER TABLE "ShiftNeedRule" ALTER COLUMN "profession" DROP NOT NULL;
CREATE INDEX "Employee_organizationId_jobCategoryId_active_idx" ON "Employee"("organizationId", "jobCategoryId", "active");
CREATE INDEX "ShiftNeedRule_organizationId_jobCategoryId_active_idx" ON "ShiftNeedRule"("organizationId", "jobCategoryId", "active");
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_jobCategoryId_organizationId_fkey" FOREIGN KEY ("jobCategoryId", "organizationId") REFERENCES "JobCategory"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftNeedRule" ADD CONSTRAINT "ShiftNeedRule_jobCategoryId_organizationId_fkey" FOREIGN KEY ("jobCategoryId", "organizationId") REFERENCES "JobCategory"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Per-tenant idempotent legacy mapping; no replacement of profession values or historical assignments.
INSERT INTO "JobCategory" ("id", "organizationId", "code", "displayName", "updatedAt")
SELECT md5(o.id || ':HEALTHCARE:' || roles.code), o.id, roles.code, roles.label, CURRENT_TIMESTAMP
FROM "Organization" o
CROSS JOIN (VALUES
  ('DOCTOR','Doktor'),
  ('NURSE','Hemşire'),
  ('MIDWIFE','Ebe'),
  ('TECHNICIAN','Teknisyen'),
  ('OTHER','Diğer sağlık personeli')
) AS roles(code, label)
WHERE COALESCE((SELECT p.code FROM "IndustryProfile" p WHERE p.id = o."industryProfileId"), 'HEALTHCARE') = 'HEALTHCARE'
ON CONFLICT ("organizationId", "code") DO NOTHING;

UPDATE "Employee" e
SET "jobCategoryId" = c.id
FROM "JobCategory" c
WHERE c."organizationId" = e."organizationId" AND c.code = e.profession::text AND e."jobCategoryId" IS NULL;

UPDATE "ShiftNeedRule" r
SET "jobCategoryId" = c.id
FROM "JobCategory" c
WHERE c."organizationId" = r."organizationId" AND c.code = r.profession::text AND r."jobCategoryId" IS NULL;
