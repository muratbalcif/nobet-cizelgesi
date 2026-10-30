-- GP-04: isolated generic rule profiles; no mutation of RuleSetVersion, published revisions or solver V2 snapshots.
CREATE TABLE "WorkspaceRuleProfile" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "currentVersion" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "WorkspaceRuleProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceRuleProfile_organizationId_key" ON "WorkspaceRuleProfile"("organizationId");
CREATE UNIQUE INDEX "WorkspaceRuleProfile_id_organizationId_key" ON "WorkspaceRuleProfile"("id", "organizationId");
ALTER TABLE "WorkspaceRuleProfile" ADD CONSTRAINT "WorkspaceRuleProfile_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "RuleProfileVersion" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "profileId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "schemaVersion" INTEGER NOT NULL DEFAULT 3,
  "industryCode" VARCHAR(64) NOT NULL,
  "templateCode" VARCHAR(64) NOT NULL,
  "templateVersion" INTEGER NOT NULL,
  "templateHash" CHAR(64) NOT NULL,
  "checksum" CHAR(64) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RuleProfileVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RuleProfileVersion_schema_version_check" CHECK ("schemaVersion" = 3),
  CONSTRAINT "RuleProfileVersion_version_check" CHECK ("version" > 0 AND "templateVersion" > 0)
);
CREATE UNIQUE INDEX "RuleProfileVersion_profileId_version_key" ON "RuleProfileVersion"("profileId", "version");
CREATE INDEX "RuleProfileVersion_organizationId_createdAt_idx" ON "RuleProfileVersion"("organizationId", "createdAt");
ALTER TABLE "RuleProfileVersion" ADD CONSTRAINT "RuleProfileVersion_profileId_organizationId_fkey"
  FOREIGN KEY ("profileId", "organizationId") REFERENCES "WorkspaceRuleProfile"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- Rule profile revisions cannot be edited. Tenant deletion cascade remains available for authorized workspace teardown.
CREATE FUNCTION gp04_protect_profile_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'RULE_PROFILE_VERSION_IMMUTABLE';
END;
$$;
CREATE TRIGGER gp04_rule_profile_immutable BEFORE UPDATE ON "RuleProfileVersion"
  FOR EACH ROW EXECUTE FUNCTION gp04_protect_profile_version();
