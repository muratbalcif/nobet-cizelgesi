# Faz 2 — Environment, deployment and rollback runbook

## Release boundary

The repository currently provides local Docker Compose for PostgreSQL/Redis, CI, an API build and a Next.js build. It does **not** provide a production API/web/worker image, staging deployment workflow, production secret manager configuration, or a verified restore/PITR procedure. This runbook specifies the safe operator sequence; it is not evidence that production deployment has been exercised.

## Runtime environment

Use `.env.example` for local placeholders. Never copy those placeholder secrets into a shared or production environment. Provision values with an approved secret manager and restrict database, Redis and internal worker endpoints to the application network.

| Variable | Purpose | Handling |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection used by the NestJS API | Secret; production DB account least-privilege. Migrations use the deploy role. |
| `REDIS_URL` | BullMQ transport | Secret/network-private in production; use TLS where supported. |
| `API_HOST`, `PORT` | NestJS bind address and port | Configure explicitly for the platform; do not bind a public interface without ingress controls. |
| `AUTH_RATE_LIMIT_SECRET` | One-way auth rate-limit subject hashing | Random secret, at least 32 characters; rotate with an intentional rate-limit window reset plan. |
| `API_INTERNAL_BASE_URL` | Next server-side API base | Internal address only; never expose it as a public browser variable. |
| `APP_BASE_URL` | Email verification/reset links | Must be the approved HTTPS origin outside local development. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Verification and recovery email transport | SMTP credentials are secrets; verify delivery and TLS before enabling registration. |
| `GENERATION_WORKER_ENABLED`, `GENERATION_WORKER_CONCURRENCY` | Enables the API-hosted BullMQ worker and generation outbox relay | Keep disabled until Redis, solver runtime and limits are configured; scale concurrency against measured resources. |
| `GENERATION_JOB_MAX_ATTEMPTS`, `GENERATION_JOB_TIMEOUT_SECONDS` | Retry and job deadline policy | Set finite, reviewed limits; do not interpret retry as hard-rule relaxation. |
| `SOLVER_PYTHON_BIN`, `SOLVER_SCRIPT_PATH` | Python interpreter and solver entry point | Pin the deployed interpreter/image and solver revision. Python receives no DB credentials. |
| `SOLVER_MAX_CPU_SECONDS`, `SOLVER_MAX_MEMORY_MB` | Solver subprocess resource limits | Keep bounded; Linux additionally applies process limits. Other OSes rely on CP-SAT limits and API timeout termination. |
| `SOLVER_SNAPSHOT_ENCRYPTION_KEY`, `SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID` | AES-256-GCM snapshot encryption | Key must be base64 encoding of exactly 32 random bytes; keep old key IDs available for retained snapshots during rotation. |
| `SOLVER_SNAPSHOT_RETENTION_DAYS` | Encrypted snapshot retention period | Set to the approved data-retention policy; expired snapshots are purged while job history remains. |
| `SOLVER_HISTORICAL_WORKLOAD_DAYS` | Historical burden window | Defaults to 90 days; institution configuration and lawful policy remain operator-owned. |
| `SOLVER_WORKER_TOKEN` | Private API token used by worker to fetch a snapshot | Random secret of at least 32 characters; never send it to the Python child process. |
| `OUTBOX_WORKER_ENABLED`, `OUTBOX_WEBHOOK_URL`, `OUTBOX_WEBHOOK_TOKEN` | Optional general webhook relay | Enable only with an authorized HTTPS destination and secret; generation relay is managed separately. |

`NEXT_DIST_DIR` is a build/test isolation option, not a secret. `WEB_BASE_URL` is used by the web smoke test only. Do not prefix internal values with `NEXT_PUBLIC_`.

## Local clean verification

Use a **new disposable database**. Do not point migration or integration tests at an existing developer or production database: the snapshot-retention integration case intentionally purges expired rows. The test suite creates synthetic users/workspaces only and cleans those fixtures.

```sh
npm ci --no-audit --no-fund
npm exec --workspace @nobet/api -- prisma generate
npm exec --workspace @nobet/api -- prisma migrate deploy
npm exec --workspace @nobet/api -- prisma migrate status
npm exec --workspace @nobet/api -- prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
npm run check
python3 -m pip install -r apps/solver/requirements.txt
(cd apps/solver && python3 -m unittest discover -s tests -v)
npm run test:integration --workspace @nobet/api
```

CI performs these tests against ephemeral PostgreSQL 16 and Redis 7. It is the supported clean migration test; it does not require `prisma migrate reset`.

## Deployment sequence when a platform is approved

1. Review the exact commit, lockfile, workflow results, all SQL in new migrations and the database/schema drift result.
2. Confirm a recent encrypted backup and a tested recovery path with the database operator. No backup or restore proof is currently supplied by this repository.
3. Configure secrets and internal networking; keep worker and webhook processing disabled until readiness checks pass.
4. Build and deploy an immutable API/web/solver artifact. The API runs `prisma migrate deploy` as a controlled release step; never run `migrate dev` in production.
5. Verify health, API authentication, workspace authorization, outbox relay, Redis job processing and a synthetic non-PII solver job in staging.
6. Enable generation workers with a bounded concurrency. Watch queue latency, solver p95, timeout/UNKNOWN/INFEASIBLE rates, outbox lag, memory and stale-result rejection.
7. Promote only after a human reviews the report and the application policy owner confirms institution-specific rules. Solver success is not a legal-compliance attestation or hospital approval.

## Rollback and migration recovery

Prisma migrations are forward-only. Do not delete migration history, edit an applied migration, run `migrate reset`, or attempt an improvised down migration against retained data.

- **Application-only regression:** stop new solver generation, preserve job/outbox/audit evidence, and roll back to the previous immutable application artifact only if it is compatible with the already-expanded schema. Re-enable workers after health checks.
- **Migration fails before completion:** stop the release. Capture the error and inspect `prisma migrate status` and `_prisma_migrations`; do not mark a migration applied by hand. Prepare and review a forward corrective migration, test it on a fresh database and a restored copy, then retry.
- **A schema change cannot be corrected forward safely:** keep writes paused. Restore a verified backup/PITR point into an isolated database, compare tenants, published revisions, assignments, audit/outbox history and row counts, then obtain the data owner’s approval for a separately planned cutover. No automatic production restore is authorized by this runbook.
- **Solver regression:** disable generation, leave existing published revisions immutable, mark affected draft jobs failed with safe diagnostic codes, and redeploy the prior compatible artifact. Never silently relax hard rules.

This procedure is documented but not a substitute for a staging migration drill, backup restore test, or incident owner approval. Those remain release blockers.
