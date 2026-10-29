CREATE TYPE "LeaveType" AS ENUM ('ANNUAL', 'PERSONAL', 'UNPAID', 'OTHER');
CREATE TYPE "AvailabilityKind" AS ENUM ('UNAVAILABLE', 'PREFERENCE');

ALTER TABLE "LeaveRequest"
ADD COLUMN "leaveType" "LeaveType" NOT NULL DEFAULT 'OTHER',
ADD COLUMN "decidedBy" TEXT,
ADD COLUMN "decidedAt" TIMESTAMP(3),
ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "updatedAt" TIMESTAMP(3);

UPDATE "LeaveRequest" SET "updatedAt" = "createdAt" WHERE "updatedAt" IS NULL;
ALTER TABLE "LeaveRequest" ALTER COLUMN "updatedAt" SET NOT NULL;

CREATE INDEX "LeaveRequest_organizationId_status_startsAt_endsAt_idx"
ON "LeaveRequest"("organizationId", "status", "startsAt", "endsAt");
CREATE INDEX "LeaveRequest_employeeId_organizationId_startsAt_endsAt_idx"
ON "LeaveRequest"("employeeId", "organizationId", "startsAt", "endsAt");

CREATE TABLE "Availability" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "kind" "AvailabilityKind" NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "preferenceCode" TEXT,
    "weight" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Availability_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Availability_organizationId_startsAt_endsAt_idx"
ON "Availability"("organizationId", "startsAt", "endsAt");
CREATE INDEX "Availability_organizationId_employeeId_kind_startsAt_endsAt_idx"
ON "Availability"("organizationId", "employeeId", "kind", "startsAt", "endsAt");

ALTER TABLE "Availability"
ADD CONSTRAINT "Availability_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Availability"
ADD CONSTRAINT "Availability_employeeId_organizationId_fkey"
FOREIGN KEY ("employeeId", "organizationId") REFERENCES "Employee"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
