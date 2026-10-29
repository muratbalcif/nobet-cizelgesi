# ADR-007: Quality gates, migrations, backup and observability
Status: Accepted — 2026-10-28. Current gates and unmet operations targets are tracked in `docs/delivery/F2-12-ACCEPTANCE.md`; staging, backup/restore and enforced branch protection remain outstanding.

## CI mandatory PR gates
1. pnpm/npm lockfile frozen installation; lint, TypeScript strict compilation, formatting and architecture boundary rules.
2. Prisma schema format/validate + migration tests against ephemeral PostgreSQL.
3. Unit tests for domain invariants and policy evaluation.
4. Integration tests for repository/tenant scoping/transactions/outbox.
5. API E2E authorization and revision lifecycle tests with PostgreSQL/Redis.
6. Solver contract tests and property-based fixtures for no overlapping shifts, coverage, eligibility/rest; deterministic seeds.
7. SAST/secrets/dependency scanning; container build and vulnerability scans.
8. Minimum coverage targets (initial: domain 90%, critical application 85%; not substitute for scenarios).

## Performance SLOs (initial *targets*, not measured)
50 employees x 31 days x 3 shift categories: feasible solution in <= 30 s under designated test fixture and resource budget; P95 common read API < 300 ms on staging dataset; 0 cross-tenant authorization failures. Benchmark machine and dataset recorded to ensure comparison.
Load tests cover 20 concurrent organizations generating schedules, queue depth, memory and solver timeouts. Tune limits after evidence.

## Deploy / migration
- Deploy staging via CI, run smoke tests; production uses reviewed promotion.
- Backward-compatible expand/migrate/contract changes; commit Prisma migrations; production uses `prisma migrate deploy` (never `migrate dev`).
- Back up BEFORE risky migrations; no destructive DDL without explicit rollback/data migration plan.
- Immutable, tagged containers and pinned dependencies.
- Separate secrets for staging/prod; least privilege and network isolation.

## Backup and DR
Daily encrypted PostgreSQL backup + WAL/PITR where supported; off-host/object storage. Define RPO/RTO with stakeholders (suggest initial targets RPO <= 1h, RTO <= 4h), retention, and monthly restore drills. Backups are not considered reliable until a restore test passes.

## Observability
JSON logs with tenantId (pseudonymous ID), requestId, traceId, jobId, revisionId, solver status; no sensitive staff data or raw snapshots. OpenTelemetry tracing between API/queue/solver; metrics: error rate, API latency, queue backlog, generation duration/success/unknown/infeasible, stale revision rejection, rule violation, outbox lag and backup recency. Alert on authorization anomalies, repeated worker failures, stuck queues and restore failures.
