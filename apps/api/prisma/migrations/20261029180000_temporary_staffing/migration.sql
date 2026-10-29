CREATE TYPE "TemporaryStaffingStatus" AS ENUM ('UNVERIFIED_EXTERNAL', 'MANUALLY_CONFIRMED', 'CANCELLED');
CREATE TYPE "TemporaryStaffingReason" AS ENUM ('EMERGENCY_COVER', 'SURGE_COVER', 'OTHER');

CREATE TABLE "ExternalPerson" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ExternalPerson_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ExternalPerson_displayName_length_check" CHECK (char_length(btrim("displayName")) BETWEEN 2 AND 120)
);
CREATE UNIQUE INDEX "ExternalPerson_id_organizationId_key"
ON "ExternalPerson"("id", "organizationId");
CREATE INDEX "ExternalPerson_organizationId_displayName_idx"
ON "ExternalPerson"("organizationId", "displayName");
ALTER TABLE "ExternalPerson"
ADD CONSTRAINT "ExternalPerson_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "TemporaryStaffingRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "externalPersonId" TEXT NOT NULL,
    "sourceUnitLabel" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "reason" "TemporaryStaffingReason" NOT NULL,
    "status" "TemporaryStaffingStatus" NOT NULL DEFAULT 'UNVERIFIED_EXTERNAL',
    "requestedBy" TEXT NOT NULL,
    "manuallyConfirmedBy" TEXT,
    "manuallyConfirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TemporaryStaffingRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TemporaryStaffingRequest_period_check" CHECK ("endsAt" > "startsAt"),
    CONSTRAINT "TemporaryStaffingRequest_period_max_check" CHECK ("endsAt" <= "startsAt" + INTERVAL '93 days'),
    CONSTRAINT "TemporaryStaffingRequest_sourceUnitLabel_length_check" CHECK (char_length(btrim("sourceUnitLabel")) BETWEEN 2 AND 120),
    CONSTRAINT "TemporaryStaffingRequest_confirmation_pair_check" CHECK (("manuallyConfirmedBy" IS NULL) = ("manuallyConfirmedAt" IS NULL)),
    CONSTRAINT "TemporaryStaffingRequest_confirmed_metadata_check" CHECK ("status" <> 'MANUALLY_CONFIRMED' OR ("manuallyConfirmedBy" IS NOT NULL AND "manuallyConfirmedAt" IS NOT NULL))
);
CREATE INDEX "TemporaryStaffingRequest_organizationId_status_startsAt_endsAt_idx"
ON "TemporaryStaffingRequest"("organizationId", "status", "startsAt", "endsAt");
CREATE INDEX "TemporaryStaffingRequest_organizationId_externalPersonId_startsAt_idx"
ON "TemporaryStaffingRequest"("organizationId", "externalPersonId", "startsAt");
ALTER TABLE "TemporaryStaffingRequest"
ADD CONSTRAINT "TemporaryStaffingRequest_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TemporaryStaffingRequest"
ADD CONSTRAINT "TemporaryStaffingRequest_externalPersonId_organizationId_fkey"
FOREIGN KEY ("externalPersonId", "organizationId") REFERENCES "ExternalPerson"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;
