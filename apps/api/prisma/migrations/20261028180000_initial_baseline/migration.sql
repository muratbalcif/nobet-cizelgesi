-- Initial baseline for an EMPTY PostgreSQL database only.
-- Generated/reviewed from schema.prisma; run using prisma migrate deploy.
CREATE TYPE "Profession" AS ENUM ('DOCTOR','NURSE','MIDWIFE','TECHNICIAN','OTHER');
CREATE TYPE "ScheduleStatus" AS ENUM ('DRAFT','GENERATING','READY','PUBLISHED','ARCHIVED');
CREATE TYPE "LeaveStatus" AS ENUM ('REQUESTED','APPROVED','REJECTED');
CREATE TYPE "AssignmentSource" AS ENUM ('GENERATED','MANUAL','SWAP');
CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER','SCHEDULER','VIEWER');

CREATE TABLE "User" (
  "id" TEXT NOT NULL, "email" TEXT NOT NULL, "passwordHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "Organization" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "unitName" TEXT NOT NULL DEFAULT 'Main Unit',
  "timezone" TEXT NOT NULL DEFAULT 'Europe/Istanbul',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Session" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL, "refreshTokenHash" TEXT, "refreshExpiresAt" TIMESTAMP(3), "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE UNIQUE INDEX "Session_refreshTokenHash_key" ON "Session"("refreshTokenHash");
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId","expiresAt");
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId")
 REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "WorkspaceMembership" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "organizationId" TEXT NOT NULL,
  "role" "WorkspaceRole" NOT NULL DEFAULT 'OWNER', "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "WorkspaceMembership_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceMembership_userId_organizationId_key" ON "WorkspaceMembership"("userId","organizationId");
CREATE INDEX "WorkspaceMembership_organizationId_active_idx" ON "WorkspaceMembership"("organizationId","active");
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_userId_fkey" FOREIGN KEY ("userId")
 REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMembership" ADD CONSTRAINT "WorkspaceMembership_organizationId_fkey" FOREIGN KEY ("organizationId")
 REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Department" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "name" TEXT NOT NULL,
  CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Department_organizationId_name_key" ON "Department"("organizationId","name");
CREATE UNIQUE INDEX "Department_id_organizationId_key" ON "Department"("id","organizationId");
ALTER TABLE "Department" ADD CONSTRAINT "Department_organizationId_fkey" FOREIGN KEY ("organizationId")
 REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Employee" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "departmentId" TEXT,
  "fullName" TEXT NOT NULL, "profession" "Profession" NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "Employee_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Employee_id_organizationId_key" ON "Employee"("id","organizationId");
CREATE INDEX "Employee_organizationId_profession_active_idx" ON "Employee"("organizationId","profession","active");
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_organizationId_fkey" FOREIGN KEY ("organizationId")
 REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Employee" ADD CONSTRAINT "Employee_departmentId_organizationId_fkey"
 FOREIGN KEY ("departmentId","organizationId") REFERENCES "Department"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "EmployeeSkill" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "employeeId" TEXT NOT NULL, "code" TEXT NOT NULL,
  CONSTRAINT "EmployeeSkill_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmployeeSkill_employeeId_code_key" ON "EmployeeSkill"("employeeId","code");
ALTER TABLE "EmployeeSkill" ADD CONSTRAINT "EmployeeSkill_employeeId_organizationId_fkey"
 FOREIGN KEY ("employeeId","organizationId") REFERENCES "Employee"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "LeaveRequest" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "employeeId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL,
  "status" "LeaveStatus" NOT NULL DEFAULT 'REQUESTED',
  CONSTRAINT "LeaveRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LeaveRequest_organizationId_startsAt_endsAt_idx" ON "LeaveRequest"("organizationId","startsAt","endsAt");
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_employeeId_organizationId_fkey"
 FOREIGN KEY ("employeeId","organizationId") REFERENCES "Employee"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ShiftType" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "code" TEXT NOT NULL,
  "name" TEXT NOT NULL, "startMinute" INTEGER NOT NULL, "durationMinutes" INTEGER NOT NULL,
  CONSTRAINT "ShiftType_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ShiftType_organizationId_code_key" ON "ShiftType"("organizationId","code");
CREATE UNIQUE INDEX "ShiftType_id_organizationId_key" ON "ShiftType"("id","organizationId");
ALTER TABLE "ShiftType" ADD CONSTRAINT "ShiftType_organizationId_fkey" FOREIGN KEY ("organizationId")
 REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Schedule" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "departmentId" TEXT NOT NULL,
  "name" TEXT NOT NULL, "startDate" DATE NOT NULL, "endDate" DATE NOT NULL,
  "status" "ScheduleStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "Schedule_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Schedule_id_organizationId_key" ON "Schedule"("id","organizationId");
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_organizationId_fkey"
 FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Schedule" ADD CONSTRAINT "Schedule_departmentId_organizationId_fkey"
 FOREIGN KEY ("departmentId","organizationId") REFERENCES "Department"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ShiftInstance" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL,
  "scheduleId" TEXT NOT NULL, "shiftTypeId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL, "endsAt" TIMESTAMP(3) NOT NULL,
  "requiredCount" INTEGER NOT NULL, "requiredSkillCode" TEXT,
  CONSTRAINT "ShiftInstance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ShiftInstance_id_organizationId_key" ON "ShiftInstance"("id","organizationId");
CREATE INDEX "ShiftInstance_organizationId_startsAt_idx" ON "ShiftInstance"("organizationId","startsAt");
ALTER TABLE "ShiftInstance" ADD CONSTRAINT "ShiftInstance_scheduleId_organizationId_fkey"
 FOREIGN KEY ("scheduleId","organizationId") REFERENCES "Schedule"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftInstance" ADD CONSTRAINT "ShiftInstance_shiftTypeId_organizationId_fkey"
 FOREIGN KEY ("shiftTypeId","organizationId") REFERENCES "ShiftType"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Assignment" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL,
  "shiftId" TEXT NOT NULL, "employeeId" TEXT NOT NULL,
  "source" "AssignmentSource" NOT NULL DEFAULT 'GENERATED',
  CONSTRAINT "Assignment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Assignment_shiftId_employeeId_key" ON "Assignment"("shiftId","employeeId");
CREATE INDEX "Assignment_organizationId_employeeId_idx" ON "Assignment"("organizationId","employeeId");
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_shiftId_organizationId_fkey"
 FOREIGN KEY ("shiftId","organizationId") REFERENCES "ShiftInstance"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_employeeId_organizationId_fkey"
 FOREIGN KEY ("employeeId","organizationId") REFERENCES "Employee"("id","organizationId")
 ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "RuleConfiguration" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL,
  "code" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT true,
  "hard" BOOLEAN NOT NULL DEFAULT true, "parameters" JSONB NOT NULL,
  CONSTRAINT "RuleConfiguration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "RuleConfiguration_organizationId_code_key" ON "RuleConfiguration"("organizationId","code");
ALTER TABLE "RuleConfiguration" ADD CONSTRAINT "RuleConfiguration_organizationId_fkey"
 FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "AuditEntry" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "actorUserId" TEXT NOT NULL,
  "action" TEXT NOT NULL, "resourceType" TEXT NOT NULL, "resourceId" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "metadata" JSONB,
  CONSTRAINT "AuditEntry_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuditEntry_organizationId_occurredAt_idx" ON "AuditEntry"("organizationId","occurredAt");
ALTER TABLE "AuditEntry" ADD CONSTRAINT "AuditEntry_organizationId_fkey"
 FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "OutboxEvent" (
  "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL, "aggregateId" TEXT NOT NULL, "payload" JSONB NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deliveredAt" TIMESTAMP(3), "attempts" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "OutboxEvent_deliveredAt_occurredAt_idx" ON "OutboxEvent"("deliveredAt","occurredAt");
CREATE INDEX "OutboxEvent_organizationId_occurredAt_idx" ON "OutboxEvent"("organizationId","occurredAt");
ALTER TABLE "OutboxEvent" ADD CONSTRAINT "OutboxEvent_organizationId_fkey"
 FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "AuthThrottle" (
  "key" TEXT NOT NULL,
  "hits" INTEGER NOT NULL DEFAULT 0,
  "windowEndsAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthThrottle_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "AuthThrottle_windowEndsAt_idx" ON "AuthThrottle"("windowEndsAt");
