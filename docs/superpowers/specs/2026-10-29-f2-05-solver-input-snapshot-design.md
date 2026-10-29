# F2-05 — Immutable Solver Input Snapshot

## Intent

Create one authoritative, immutable, tenant-scoped input snapshot for each solver generation request. It captures only solver-required workforce and roster data, has a stable SHA-256 hash, and remains usable only through its retention window.

## Goals

- Snapshot the schedule revision, active personnel IDs, profession, skill codes, FTE and eligibility; required shifts/coverage; approved leave; unavailability/preferences; locked assignments; a bounded historical workload summary; timezone; and a checksum-verified `RuleSetVersion`.
- Never snapshot employee names, email, leave type/reason, or unrelated profile data.
- Store the snapshot encrypted with AES-256-GCM; store its canonical plaintext hash separately for integrity and worker identity.
- Attach each snapshot to `organizationId`, `scheduleId`, `revisionId`, revision version, and a unique solver job ID.
- Default retention to 30 days, configurable with a validated `SOLVER_SNAPSHOT_RETENTION_DAYS`; deny expired access and purge expired payloads.
- Require `schedule:generate` for creation. Restrict decrypted reads to an internal worker credential and match job ID plus hash.
- Keep the existing solver V1 schema unchanged. Introduce V2 for additional fields so historical workload and fairness inputs can be represented without silently changing the frozen V1 contract.
- Create snapshot, transition the matching revision to `GENERATING`, append audit and outbox records in one transaction using `expectedVersion`.

## Non-goals

- No cross-workspace staff identity matching or global workload aggregation.
- No names or medical leave details in solver payloads, queue events, logs, or diagnostics.
- No claim that configurable rules guarantee legal compliance.
- No solver result acceptance/publication lifecycle beyond emitting a snapshot-reference outbox event.

## Constraints

- Preserve ADR-003/004/005/006/008/009, F0 Clean Architecture boundaries, database membership RBAC, and tenant-scoped foreign keys.
- The worker receives a snapshot reference, never a database credential or full payload in queue/outbox data.
- The stable hash is SHA-256 of recursively key-sorted canonical V2 JSON with `snapshotHash` omitted (to avoid a circular digest), UTF-8 encoded, and rendered `sha256:<64 lowercase hex>`.
- Historical workload includes only published assignments in the tenant's prior 90 days; no other workspace data is queried.
- Worker input validation remains strict and versioned. V1 fixtures/behavior remain unchanged.

## Approaches

1. **Keep V1 and store history beside it.** Smallest change, but historical workload is outside the worker contract and would not be part of the actual solver input.
2. **Add a versioned V2 contract and use it for new snapshots.** Preserves V1 compatibility while making history, FTE, qualifications, and fairness inputs explicit and hash-covered. This is the selected approach because a job must consume exactly the data represented by its hash.
3. **Store snapshots in an external blob service.** Useful at larger scale, but this repository has no object-storage adapter; it adds infrastructure without improving this MVP's fit.

## Decisions and implementation calls

- Use a DB-backed immutable encrypted snapshot row. Metadata and hash are queryable; the payload is never stored as plaintext JSON.
- Use a 30-day default TTL, configurable from 1 to 365 days. The API denies reads after `expiresAt`; a small API lifecycle janitor deletes expired payload rows on a bounded interval.
- Use an AES-256 key supplied by `SOLVER_SNAPSHOT_ENCRYPTION_KEY` (base64-encoded 32 bytes); fail startup closed if absent/invalid in production. Inject test keys in tests.
- Create snapshots only for draft revisions with the caller's exact `expectedVersion`; atomically increment revision version and set `GENERATING`.
- The worker fetches through a private internal API using `SOLVER_WORKER_TOKEN`, constant-time comparison, job ID, and snapshot hash. Workspace users never receive decrypted snapshots.
- Build the solver input through an optimization-owned projection adapter inside a tenant-scoped repeatable-read transaction. Each read is filtered by organization and target department; the adapter selects only solver fields and persists only the optimization snapshot aggregate.

The current repository does not expose shared cross-module read ports that can participate in a single Prisma transaction. The projection adapter therefore performs narrowly selected read-only projections in the optimization infrastructure layer. This keeps capture point-in-time consistent and avoids copying source data into another module's persistent model. A later refactor can replace these queries with transaction-aware module ports without changing the snapshot contract.

## Acceptance

- Identical source input produces byte-identical canonical JSON and hash; any solver-relevant change changes the hash.
- V2 TS and Python validators accept/reject the same shared fixtures; V1 fixtures remain green.
- Snapshot contains no employee names or unrelated personal fields and includes synthetic historical workload.
- A published/foreign/stale revision cannot create a snapshot; only authorized owner/scheduler can start generation.
- AES-GCM tampering, wrong key, expired access, and tenant/job/hash mismatch fail closed.
- Snapshot + revision transition + audit + outbox commit atomically; rollback leaves none of them.
- Migration is additive and schema drift is empty after apply.
