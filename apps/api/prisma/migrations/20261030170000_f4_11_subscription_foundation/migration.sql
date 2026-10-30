-- F4-11: additive, non-destructive billing metadata. Existing workspaces are grandfathered
-- until an explicit migration/contract decision; do not backfill them silently.
CREATE TABLE "WorkspaceSubscription" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "planCode" VARCHAR(32) NOT NULL DEFAULT 'TRIAL',
  "status" VARCHAR(32) NOT NULL DEFAULT 'TRIALING',
  "trialEndsAt" TIMESTAMP(3),
  "periodStartsAt" TIMESTAMP(3) NOT NULL,
  "periodEndsAt" TIMESTAMP(3) NOT NULL,
  "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
  "provider" VARCHAR(32),
  "providerRef" VARCHAR(128),
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WorkspaceSubscription_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WorkspaceSubscription_organizationId_key" ON "WorkspaceSubscription"("organizationId");
CREATE UNIQUE INDEX "WorkspaceSubscription_provider_providerRef_key" ON "WorkspaceSubscription"("provider", "providerRef");
CREATE INDEX "WorkspaceSubscription_status_periodEndsAt_idx" ON "WorkspaceSubscription"("status", "periodEndsAt");
ALTER TABLE "WorkspaceSubscription" ADD CONSTRAINT "WorkspaceSubscription_organizationId_fkey"
 FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BillingUsageCounter" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "metric" VARCHAR(48) NOT NULL,
  "periodKey" VARCHAR(16) NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingUsageCounter_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillingUsageCounter_organizationId_metric_periodKey_key"
 ON "BillingUsageCounter"("organizationId", "metric", "periodKey");
ALTER TABLE "BillingUsageCounter" ADD CONSTRAINT "BillingUsageCounter_organizationId_fkey"
 FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BillingWebhookReceipt" (
  "id" TEXT NOT NULL,
  "provider" VARCHAR(32) NOT NULL,
  "eventId" VARCHAR(200) NOT NULL,
  "organizationId" TEXT,
  "payloadHash" CHAR(64) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingWebhookReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BillingWebhookReceipt_provider_eventId_key" ON "BillingWebhookReceipt"("provider", "eventId");
CREATE INDEX "BillingWebhookReceipt_status_nextAttemptAt_idx" ON "BillingWebhookReceipt"("status", "nextAttemptAt");
