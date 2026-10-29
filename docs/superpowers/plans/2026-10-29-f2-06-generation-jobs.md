# F2-06 — Implementation plan

1. Add a pure GenerationJob domain state machine and tests first: legal status transitions, progress bounds, retry cap, immutable snapshot identity and terminal-state rules.
2. Add an additive Prisma model/migration linked to tenant, revision and snapshot; persist idempotency, attempts, timeout, progress, error and validated result.
3. Extend snapshot creation so job, revision transition, audit and outbox commit atomically; make idempotent request replay return its existing job.
4. Add BullMQ outbox dispatch, a bounded worker that invokes the current Python stdin/stdout contract, and DB compare-and-set transitions to prevent stale completion.
5. Add tenant/RBAC-scoped status, cancellation and retry routes; verify multi-tenant, retry and cancellation behavior with synthetic fixtures.
6. Run Node 22 typecheck/build/unit/integration, Prisma migration/drift checks, Python solver tests, and Redis queue tests. Report anything unavailable without claiming success.
