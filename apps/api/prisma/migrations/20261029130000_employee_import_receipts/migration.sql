CREATE TABLE "EmployeeImportReceipt" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmployeeImportReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmployeeImportReceipt_organizationId_idempotencyKey_key"
ON "EmployeeImportReceipt"("organizationId", "idempotencyKey");

CREATE INDEX "EmployeeImportReceipt_organizationId_createdAt_idx"
ON "EmployeeImportReceipt"("organizationId", "createdAt");

ALTER TABLE "EmployeeImportReceipt"
ADD CONSTRAINT "EmployeeImportReceipt_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
