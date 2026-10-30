import { PrismaClient } from '@prisma/client';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isApprovedHistoricalMismatch, sha256 } from './check-prisma-migration-integrity.mjs';
import { loadProjectEnv } from './load-project-env.mjs';

export function assertNoDuplicateGroups(count) {
  if (count > 0) {
    throw new Error(`ShiftInstance has ${count} duplicate (revisionId, logicalShiftId) groups; stop before applying the unique index migration. No automatic cleanup is allowed.`);
  }
}

async function main() {
  loadProjectEnv();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required; no database changes are performed by this check.');
  }
  const prisma = new PrismaClient();
  try {
    const migrationPath = join(process.cwd(), 'apps/api/prisma/migrations');
    const known = (await readdir(migrationPath, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    const knownSet = new Set(known);
    const migrationsTable = await prisma.$queryRaw`SELECT to_regclass('public."_prisma_migrations"') IS NOT NULL AS exists`;
    if (migrationsTable[0].exists) {
      const rows = await prisma.$queryRaw`
        SELECT migration_name, checksum, finished_at, rolled_back_at
        FROM "_prisma_migrations" ORDER BY started_at DESC
      `;
      const active = rows.filter((row) => row.rolled_back_at === null);
      const incomplete = active.filter((row) => row.finished_at === null);
      if (incomplete.length) throw new Error(`Unresolved previous migration: ${incomplete.map((row) => row.migration_name).join(', ')}`);
      const applied = new Map(active.map((row) => [row.migration_name, row.checksum]));
      const orphaned = [...applied.keys()].filter((name) => !knownSet.has(name));
      if (orphaned.length) throw new Error(`Applied migration(s) absent from repository: ${orphaned.join(', ')}`);
      const mismatches = [];
      for (const name of known) {
        if (!applied.has(name)) continue;
        const sql = await readFile(join(migrationPath, name, 'migration.sql'));
        const currentChecksum = sha256(sql);
        const appliedChecksum = applied.get(name);
        if (appliedChecksum !== currentChecksum) mismatches.push({ name, appliedChecksum, currentChecksum });
      }
      if (mismatches.length) {
        const knownMismatch = mismatches.length === 1 && isApprovedHistoricalMismatch({
          ...mismatches[0],
          dependentAppliedChecksum: applied.get('20261030110001_shift_logical_revision_unique'),
        });
        if (!knownMismatch || process.env.ALLOW_KNOWN_MIGRATION_DRIFT !== '1') {
          throw new Error(`Applied migration checksum mismatch requires operator review: ${mismatches.map((row) => row.name).join(', ')}`);
        }
        console.warn('EXPLICIT historical drift exception requested; final schema/index/integrity verification must still pass after migration.');
      }
    }
    const table = await prisma.$queryRaw`SELECT to_regclass('public."ShiftInstance"') IS NOT NULL AS exists`;
    if (!table[0].exists) {
      console.log('Migration preflight OK: ShiftInstance does not exist yet; lineage uniqueness check will run after its additive migrations.');
      return;
    }
    const columns = await prisma.$queryRaw`
      SELECT count(*)::int AS count
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'ShiftInstance'
        AND column_name IN ('revisionId', 'logicalShiftId')
    `;
    if (columns[0].count !== 2) {
      console.log('Migration preflight OK: lineage columns are not both present yet; no rows were changed.');
      return;
    }
    const duplicates = await prisma.$queryRaw`
      SELECT count(*)::int AS count
      FROM (
        SELECT 1 FROM "ShiftInstance"
        GROUP BY "revisionId", "logicalShiftId"
        HAVING count(*) > 1
      ) duplicate_groups
    `;
    assertNoDuplicateGroups(duplicates[0].count);
    console.log('Migration preflight OK: zero duplicate (revisionId, logicalShiftId) groups; no database changes made.');
  } finally {
    await prisma.$disconnect();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(`Migration preflight failed: ${error.message}`);
    process.exitCode = 1;
  });
}
