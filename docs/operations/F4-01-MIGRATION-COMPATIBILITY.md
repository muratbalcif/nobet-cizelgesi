# F4-01 — Migration compatibility and recovery

This procedure preserves the immutable published-revision lifecycle and assignment history in [ADR-003](../architecture/adr/ADR-003-schedule-lifecycle.md), and keeps audit/outbox records append-only and transactionally consistent as required by [ADR-006](../architecture/adr/ADR-006-consistency-audit.md).

The originating checksum investigation is documented in the [F3-12 acceptance report](../delivery/F3-12-ACCEPTANCE.md).

## Verified state on 2026-10-30

The local `nobet` database on port 55434 was backed up to `/tmp/nobet-f4-01-preflight-20261030.dump` before inspection. The custom-format archive was listed successfully. SHA-256: `300346f753bd5640976a4db2c8170d107f6832c1e97968aa8d51f01f62ae4dc8`.

Read-only inspection found:

- `20261029190000_schedule_revision_logical_shift_id` is marked applied with checksum `ceebb575a697bc76b0c2573a51f892b06d1ef55bc86b1297380fbc598a36857b`, matching the historical SQL in commit `72825fe`.
- The committed SQL omits the unique index from that migration (checksum `eba7629fe157bba9fe4968f7343d7fb75f8ebc55b38673da9ae7c61789a9a805`). The historical SQL created it before `revisionId` was consistently available, which caused a clean-install failure recorded in F3-12.
- The later `20261030110001_shift_logical_revision_unique` migration is applied with the current checksum. Its named unique index exists, is valid, and has the expected `(revisionId, logicalShiftId)` definition.
- There are zero duplicate `(revisionId, logicalShiftId)` groups in the inspected database.
- The database has a rolled-back attempt and a successful attempt recorded for `20261030110001`; the failed attempt says the index relation already existed. This is consistent with the earlier migration having created the same index. No rows were changed during this audit.
- The sampled tables contain existing Employee, Schedule, ScheduleRevision, ShiftInstance, AuditEvent and OutboxEvent records. No reset, drop, migration, or data cleanup was run against port 55434.

Prisma `migrate deploy` warns when an applied migration file has changed but does not itself stop deployment. Prisma’s guidance is to restore the original migration where possible; `migrate resolve` is for failed migrations and cannot repair an already-successful migration. The original SQL cannot simply be restored here because it breaks fresh installation. Therefore this repository preserves the corrected migration file and recognizes only this exact historical checksum pair, conditional on the later index migration and physical index being verified. The checker rejects any other mismatch. Do not update `_prisma_migrations.checksum` manually and do not edit either applied migration to silence the warning.

## Automated checks

Before `prisma migrate deploy`, CI runs `npm run db:preflight`. If the lineage columns exist, this read-only check blocks the unique-index migration when duplicate `(revisionId, logicalShiftId)` groups exist. It skips only when the table/columns do not yet exist. After deployment, CI runs `npm run db:check-integrity` and `npm run db:test-integrity`. The read-only database checker requires:

- all repository migrations to have successful applied records;
- all checksums to match, except the explicitly listed historical migration/checksum pair;
- the dependent unique-index migration to be applied with its exact checksum;
- zero duplicate shift-lineage key groups;
- the expected valid unique index and validated tenant-scoped foreign keys;
- no invalid PostgreSQL indexes.

CI also runs `prisma migrate status` and `prisma migrate diff --from-url ... --to-schema-datamodel ... --exit-code`; these catch unapplied migrations and schema drift against a clean ephemeral PostgreSQL instance. The integrity checker never writes to PostgreSQL.

## Existing database preflight and reconciliation

Before a release, take a fresh encrypted `pg_dump --format=custom` backup and verify it using `pg_restore --list`. Retain the artifact under the organization’s backup policy; the `/tmp` file above is a local audit artifact, not a production backup policy.

Against the target DB, first run read-only checks (or `npm run db:check-integrity`) and compare:

1. `_prisma_migrations` name, checksum, `finished_at`, `rolled_back_at`, and failure logs for the affected migrations.
2. Duplicate groups for `ShiftInstance(revisionId, logicalShiftId)`.
3. The actual named index definition and validity.
4. Tenant composite foreign keys and `prisma migrate diff` output.
5. Row counts and backup/restore evidence for Employee, Schedule, ScheduleRevision, ShiftInstance, Assignment, AuditEvent and OutboxEvent.

If the only checksum mismatch is the approved historical pair and the dependent migration/index/duplicate checks pass, proceed through the normal reviewed `migrate deploy` release gate; do not rewrite migration history. If the checksum differs from the approved value, the later migration is missing, a duplicate exists, or any FK/index/drift check fails, stop deployment. Preserve all rows and prepare a separately reviewed forward-only migration after examining the actual data. Do not delete or merge duplicate schedule records automatically; a data owner must approve a row-preserving lineage resolution.

For a failed migration, stop writes if required by the release procedure, save the Prisma failure log, and test recovery on an isolated restored copy. Use `prisma migrate resolve --rolled-back` only after verifying the failed SQL’s partial effects and only on the intended database. If SQL partially ran, a reviewed forward correction must account for those effects. Never use `migrate reset`, `db push`, `DROP`, or delete rows to force the migration through.

## Fresh install and upgraded database drill

Use disposable PostgreSQL databases only:

```sh
# Fresh database: create an empty disposable database, then
npm exec --workspace @nobet/api -- prisma migrate deploy
npm exec --workspace @nobet/api -- prisma migrate status
npm run db:check-integrity
npm exec --workspace @nobet/api -- prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code

# Existing database: restore a backup to an isolated disposable database first.
# Run the same checks there; never point the drill at development or production.
```

PostgreSQL DDL rollback is not automatic. If an application rollback is needed after an additive migration, roll back only to an application version compatible with the expanded schema. Keep the new schema and data intact; any schema contraction requires a separately approved, data-preserving migration after the compatibility window.
