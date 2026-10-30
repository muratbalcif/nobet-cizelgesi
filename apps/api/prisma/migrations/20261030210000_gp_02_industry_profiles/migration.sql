-- GP-02 additive sector registry. Legacy Organization rows remain NULL and read as HEALTHCARE.
CREATE TABLE "IndustryProfile" (
  "id" TEXT NOT NULL,
  "code" VARCHAR(64) NOT NULL,
  "displayName" VARCHAR(120) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "IndustryProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "IndustryProfile_code_key" ON "IndustryProfile"("code");
ALTER TABLE "Organization" ADD COLUMN "industryProfileId" TEXT;
CREATE INDEX "Organization_industryProfileId_idx" ON "Organization"("industryProfileId");
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_industryProfileId_fkey"
  FOREIGN KEY ("industryProfileId") REFERENCES "IndustryProfile"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "IndustryProfile" ("id", "code", "displayName", "version", "active") VALUES
  ('sector-healthcare', 'HEALTHCARE', 'Sağlık', 1, true),
  ('sector-security', 'SECURITY', 'Güvenlik', 1, true),
  ('sector-public-services', 'PUBLIC_SERVICES', 'Kamu ve belediye', 1, true),
  ('sector-manufacturing', 'MANUFACTURING', 'Üretim ve sanayi', 1, true),
  ('sector-retail-services', 'RETAIL_SERVICES', 'Hizmet ve perakende', 1, true),
  ('sector-custom', 'CUSTOM', 'Diğer', 1, true);
