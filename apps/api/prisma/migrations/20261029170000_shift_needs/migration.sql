CREATE TYPE "ShiftPeriod" AS ENUM ('DAY', 'NIGHT');
CREATE TYPE "ShiftNeedDayType" AS ENUM ('WEEKDAY', 'WEEKEND', 'HOLIDAY');

-- Existing shift types remain intact and unclassified until an owner/scheduler edits them.
ALTER TABLE "ShiftType"
ADD COLUMN "period" "ShiftPeriod",
ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE "ShiftNeedRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "shiftTypeId" TEXT NOT NULL,
    "dayType" "ShiftNeedDayType" NOT NULL,
    "weekday" INTEGER,
    "requiredCount" INTEGER NOT NULL,
    "profession" "Profession" NOT NULL,
    "requiredSkillCode" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ShiftNeedRule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShiftNeedRule_weekday_check" CHECK (
        ("dayType" = 'WEEKDAY' AND ("weekday" IS NULL OR "weekday" BETWEEN 1 AND 5)) OR
        ("dayType" = 'WEEKEND' AND ("weekday" IS NULL OR "weekday" BETWEEN 6 AND 7)) OR
        ("dayType" = 'HOLIDAY' AND "weekday" IS NULL)
    ),
    CONSTRAINT "ShiftNeedRule_requiredCount_check" CHECK ("requiredCount" BETWEEN 1 AND 99)
);

CREATE INDEX "ShiftNeedRule_organizationId_active_dayType_weekday_idx"
ON "ShiftNeedRule"("organizationId", "active", "dayType", "weekday");
CREATE INDEX "ShiftNeedRule_organizationId_shiftTypeId_active_idx"
ON "ShiftNeedRule"("organizationId", "shiftTypeId", "active");
ALTER TABLE "ShiftNeedRule"
ADD CONSTRAINT "ShiftNeedRule_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShiftNeedRule"
ADD CONSTRAINT "ShiftNeedRule_shiftTypeId_organizationId_fkey"
FOREIGN KEY ("shiftTypeId", "organizationId") REFERENCES "ShiftType"("id", "organizationId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "WorkspaceHoliday" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "WorkspaceHoliday_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceHoliday_organizationId_date_key"
ON "WorkspaceHoliday"("organizationId", "date");
CREATE INDEX "WorkspaceHoliday_organizationId_active_date_idx"
ON "WorkspaceHoliday"("organizationId", "active", "date");
ALTER TABLE "WorkspaceHoliday"
ADD CONSTRAINT "WorkspaceHoliday_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
