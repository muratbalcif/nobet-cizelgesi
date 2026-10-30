import { PrismaClient } from '@prisma/client';

export function assertNoDuplicateGroups(count) {
  if (count > 0) {
    throw new Error(`ShiftInstance has ${count} duplicate (revisionId, logicalShiftId) groups; stop before applying the unique index migration. No automatic cleanup is allowed.`);
  }
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required; no database changes are performed by this check.');
  }
  const prisma = new PrismaClient();
  try {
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
