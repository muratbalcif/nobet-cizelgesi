import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { loadProjectEnv } from './load-project-env.mjs';

const migrationsDirectory = join(process.cwd(), 'apps/api/prisma/migrations');

// This exact historical checksum is present in the developer database. The old
// migration included the logical-shift unique index too early; the same index
// is now owned by the later, additive 20261030110001 migration.
const approvedHistoricalMigration = {
  name: '20261029190000_schedule_revision_logical_shift_id',
  historicalChecksum: 'ceebb575a697bc76b0c2573a51f892b06d1ef55bc86b1297380fbc598a36857b',
  currentChecksum: 'eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805',
  dependentMigration: '20261030110001_shift_logical_revision_unique',
  dependentChecksum: '201efa032246a6e67aa33122b01ee258a6f3ecfa702440e68d369b860732ad14',
};

const requiredForeignKeys = [
  'WorkspaceSubscription_organizationId_fkey',
  'BillingUsageCounter_organizationId_fkey',
  'Assignment_employeeId_organizationId_fkey',
  'Assignment_revisionId_organizationId_fkey',
  'Assignment_shiftId_revisionId_organizationId_fkey',
  'ScheduleRevision_organizationId_fkey',
  'ScheduleRevision_scheduleId_organizationId_fkey',
  'ScheduleRevision_rulesetVersionId_organizationId_fkey',
  'ShiftInstance_revisionId_organizationId_fkey',
  'ShiftInstance_scheduleId_organizationId_fkey',
  'ShiftInstance_shiftTypeId_organizationId_fkey',
];

export function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

export function isApprovedHistoricalMismatch({ name, appliedChecksum, currentChecksum, dependentAppliedChecksum }) {
  return name === approvedHistoricalMigration.name
    && appliedChecksum === approvedHistoricalMigration.historicalChecksum
    && currentChecksum === approvedHistoricalMigration.currentChecksum
    && dependentAppliedChecksum === approvedHistoricalMigration.dependentChecksum;
}

async function main() {
  loadProjectEnv();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required; no database changes are performed by this check.');
  }

  const prisma = new PrismaClient();
  try {
    const directories = (await readdir(migrationsDirectory, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const appliedRows = await prisma.$queryRaw`
      SELECT DISTINCT ON (migration_name) migration_name, checksum
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY migration_name, started_at DESC
    `;
    const appliedByName = new Map(appliedRows.map((row) => [row.migration_name, row.checksum]));
    const directorySet = new Set(directories);
    const orphanedApplied = [...appliedByName.keys()].filter((name) => !directorySet.has(name));
    if (orphanedApplied.length > 0) {
      throw new Error(`Applied migrations absent from repository: ${orphanedApplied.join(', ')}`);
    }
    const incomplete = await prisma.$queryRaw`
      SELECT migration_name, COUNT(*)::int AS count
      FROM "_prisma_migrations"
      WHERE finished_at IS NULL AND rolled_back_at IS NULL
      GROUP BY migration_name
    `;
    if (incomplete.length > 0) {
      throw new Error(`Unresolved/failed migrations: ${incomplete.map((item) => item.migration_name).join(', ')}`);
    }
    const mismatches = [];
    const missing = [];

    for (const name of directories) {
      const sql = await readFile(join(migrationsDirectory, name, 'migration.sql'));
      const currentChecksum = sha256(sql);
      const appliedChecksum = appliedByName.get(name);
      if (!appliedChecksum) {
        missing.push(name);
      } else if (appliedChecksum !== currentChecksum) {
        mismatches.push({ name, appliedChecksum, currentChecksum });
      }
    }

    if (missing.length > 0) {
      throw new Error(`Unapplied migrations remain after migrate deploy: ${missing.join(', ')}`);
    }

    const dependentAppliedChecksum = appliedByName.get(approvedHistoricalMigration.dependentMigration);
    const onlyKnownMismatch = mismatches.length === 1 && isApprovedHistoricalMismatch({
      ...mismatches[0],
      dependentAppliedChecksum,
    });
    if (mismatches.length > 0 && !onlyKnownMismatch) {
      throw new Error(`Unexpected applied migration checksum mismatch: ${mismatches.map(({ name }) => name).join(', ')}`);
    }

    const duplicateGroups = await prisma.$queryRaw`
      SELECT count(*)::int AS count
      FROM (
        SELECT 1
        FROM "ShiftInstance"
        GROUP BY "revisionId", "logicalShiftId"
        HAVING count(*) > 1
      ) duplicates
    `;
    if (duplicateGroups[0].count !== 0) {
      throw new Error(`Cannot guarantee revision shift uniqueness: ${duplicateGroups[0].count} duplicate key groups found.`);
    }

    const uniqueIndex = await prisma.$queryRaw`
      SELECT i.indisunique AS is_unique, i.indisvalid AS is_valid,
             pg_get_indexdef(i.indexrelid) AS definition
      FROM pg_index i
      JOIN pg_class idx ON idx.oid = i.indexrelid
      JOIN pg_namespace ns ON ns.oid = idx.relnamespace
      WHERE ns.nspname = 'public' AND idx.relname = 'ShiftInstance_revisionId_logicalShiftId_key'
    `;
    if (uniqueIndex.length !== 1 || !uniqueIndex[0].is_unique || !uniqueIndex[0].is_valid
      || !uniqueIndex[0].definition.includes('("revisionId", "logicalShiftId")')) {
      throw new Error('Required valid unique index ShiftInstance_revisionId_logicalShiftId_key is missing or has the wrong definition.');
    }

    const foreignKeys = await prisma.$queryRaw`
      SELECT conname, convalidated AS is_validated
      FROM pg_constraint
      WHERE contype = 'f' AND connamespace = 'public'::regnamespace
    `;
    const fkByName = new Map(foreignKeys.map((row) => [row.conname, row.is_validated]));
    const missingOrInvalidFks = requiredForeignKeys.filter((name) => fkByName.get(name) !== true);
    if (missingOrInvalidFks.length > 0) {
      throw new Error(`Required tenant foreign keys are missing or unvalidated: ${missingOrInvalidFks.join(', ')}`);
    }

    const invalidIndexes = await prisma.$queryRaw`
      SELECT count(*)::int AS count FROM pg_index WHERE NOT indisvalid
    `;
    if (invalidIndexes[0].count !== 0) {
      throw new Error(`Database contains ${invalidIndexes[0].count} invalid indexes.`);
    }

    const requiredBillingIndexes = [
      'WorkspaceSubscription_organizationId_key',
      'WorkspaceSubscription_provider_providerRef_key',
      'BillingUsageCounter_organizationId_metric_periodKey_key',
      'BillingWebhookReceipt_provider_eventId_key',
    ];
    const billingIndexRows = await prisma.$queryRaw`
      SELECT c.relname AS name, i.indisunique AS is_unique, i.indisvalid AS is_valid
      FROM pg_class c JOIN pg_index i ON i.indexrelid = c.oid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN (
        'WorkspaceSubscription_organizationId_key',
        'WorkspaceSubscription_provider_providerRef_key',
        'BillingUsageCounter_organizationId_metric_periodKey_key',
        'BillingWebhookReceipt_provider_eventId_key'
      )
    `;
    const billingIndexMap = new Map(billingIndexRows.map((index) => [index.name, index]));
    const invalidBillingIndexes = requiredBillingIndexes.filter((name) => {
      const index = billingIndexMap.get(name);
      return !index?.is_unique || !index?.is_valid;
    });
    if (invalidBillingIndexes.length > 0) {
      throw new Error(`Missing or invalid billing unique indexes: ${invalidBillingIndexes.join(', ')}`);
    }

    const brokenPublished = await prisma.$queryRaw`
      SELECT count(*)::int AS count FROM "Schedule" s
      LEFT JOIN "ScheduleRevision" r
        ON r.id = s."currentPublishedRevisionId"
       AND r."organizationId" = s."organizationId"
       AND r."scheduleId" = s.id
      WHERE s."currentPublishedRevisionId" IS NOT NULL
        AND (r.id IS NULL OR r.status::text <> 'PUBLISHED')
    `;
    if (brokenPublished[0].count > 0) {
      throw new Error(`Broken published revision pointers: ${brokenPublished[0].count}`);
    }
    const invalidAssignments = await prisma.$queryRaw`
      SELECT count(*)::int AS count FROM "Assignment" a
      LEFT JOIN "ScheduleRevision" r ON r.id = a."revisionId" AND r."organizationId" = a."organizationId"
      LEFT JOIN "ShiftInstance" sh ON sh.id = a."shiftId" AND sh."revisionId" = a."revisionId" AND sh."organizationId" = a."organizationId"
      LEFT JOIN "Employee" e ON e.id = a."employeeId" AND e."organizationId" = a."organizationId"
      WHERE r.id IS NULL OR sh.id IS NULL OR e.id IS NULL
    `;
    if (invalidAssignments[0].count > 0) {
      throw new Error(`Cross-tenant or dangling assignment references: ${invalidAssignments[0].count}`);
    }
    const duplicateEventIds = await prisma.$queryRaw`
      SELECT (SELECT count(*)::int FROM (
        SELECT "eventId" FROM "AuditEvent" GROUP BY "eventId" HAVING count(*) > 1
      ) a) AS audit_count,
      (SELECT count(*)::int FROM (
        SELECT "eventId" FROM "OutboxEvent" GROUP BY "eventId" HAVING count(*) > 1
      ) o) AS outbox_count
    `;
    if (duplicateEventIds[0].audit_count > 0 || duplicateEventIds[0].outbox_count > 0) {
      throw new Error('Duplicate audit or outbox event IDs found.');
    }

    if (onlyKnownMismatch) {
      if (process.env.ALLOW_KNOWN_MIGRATION_DRIFT !== '1') {
        throw new Error('Known historical migration checksum drift detected. Requires backup, isolated upgrade proof, operator approval and explicit ALLOW_KNOWN_MIGRATION_DRIFT=1; migration history was not changed.');
      }
      console.warn(`EXPLICIT EXCEPTION: known historical checksum mismatch accepted after verifying ${approvedHistoricalMigration.dependentMigration}, unique index, and duplicate count; no migration history was rewritten.`);
    }
    console.log(`Migration integrity OK: ${directories.length} migrations applied; ${requiredForeignKeys.length} tenant foreign keys validated; shift lineage unique index valid; billing unique indexes valid; published/assignment/audit integrity OK; 0 duplicate groups.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`Migration integrity check failed: ${error.message}`);
    process.exitCode = 1;
  });
}
