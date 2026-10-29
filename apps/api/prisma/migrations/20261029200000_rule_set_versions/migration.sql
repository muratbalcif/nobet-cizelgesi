CREATE TABLE "RuleSet" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "RuleSet_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RuleSet_currentVersion_check" CHECK ("currentVersion" >= 0)
);
CREATE UNIQUE INDEX "RuleSet_organizationId_key" ON "RuleSet"("organizationId");
CREATE UNIQUE INDEX "RuleSet_id_organizationId_key" ON "RuleSet"("id", "organizationId");
ALTER TABLE "RuleSet"
ADD CONSTRAINT "RuleSet_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RuleSetVersion" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ruleSetId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "checksum" CHAR(64) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RuleSetVersion_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RuleSetVersion_version_check" CHECK ("version" > 0),
    CONSTRAINT "RuleSetVersion_schemaVersion_check" CHECK ("schemaVersion" = 1),
    CONSTRAINT "RuleSetVersion_checksum_format_check" CHECK ("checksum" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "RuleSetVersion_snapshot_object_check" CHECK (jsonb_typeof("snapshot") = 'object')
);
CREATE UNIQUE INDEX "RuleSetVersion_ruleSetId_version_key" ON "RuleSetVersion"("ruleSetId", "version");
CREATE UNIQUE INDEX "RuleSetVersion_id_organizationId_key" ON "RuleSetVersion"("id", "organizationId");
CREATE INDEX "RuleSetVersion_orgId_version_createdAt_idx" ON "RuleSetVersion"("organizationId", "version", "createdAt");
ALTER TABLE "RuleSetVersion"
ADD CONSTRAINT "RuleSetVersion_ruleSetId_organizationId_fkey"
FOREIGN KEY ("ruleSetId", "organizationId") REFERENCES "RuleSet"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
