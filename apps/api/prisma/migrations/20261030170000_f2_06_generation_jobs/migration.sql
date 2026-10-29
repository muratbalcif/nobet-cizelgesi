-- CreateEnum
CREATE TYPE "GenerationJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "GenerationJob" (
    "jobId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "revisionId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "sourceRevisionVersion" INTEGER NOT NULL,
    "snapshotHash" CHAR(71) NOT NULL,
    "status" "GenerationJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "timeoutSeconds" INTEGER NOT NULL DEFAULT 300,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "errorCode" VARCHAR(64),
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GenerationJob_pkey" PRIMARY KEY ("jobId")
);

-- CreateIndex
CREATE INDEX "GenerationJob_organizationId_revisionId_createdAt_idx" ON "GenerationJob"("organizationId", "revisionId", "createdAt");

-- CreateIndex
CREATE INDEX "GenerationJob_status_createdAt_idx" ON "GenerationJob"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationJob_jobId_organizationId_key" ON "GenerationJob"("jobId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationJob_organizationId_idempotencyKey_key" ON "GenerationJob"("organizationId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_scheduleId_revisionId_organizationId_fkey" FOREIGN KEY ("scheduleId", "revisionId", "organizationId") REFERENCES "ScheduleRevision"("scheduleId", "id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

