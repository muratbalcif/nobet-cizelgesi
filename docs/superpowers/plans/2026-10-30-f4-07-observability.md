# F4-07 Observability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trace sanitized request and generation failures across web, API, queue and solver, and expose operational metrics and alerts.

**Architecture:** A safe structured-logging helper and in-memory Prometheus registry live in shared API infrastructure. A nullable `GenerationJob.requestId` carries the originating request through outbox and BullMQ. Prometheus and Grafana configuration plus a runbook provide operational views.

**Tech Stack:** Node.js 22, NestJS, Prisma/PostgreSQL, BullMQ/Redis, Next.js, Prometheus, Grafana.

**Spec:** `docs/superpowers/specs/2026-10-30-f4-07-observability-design.md`

## Global Constraints
- No tenant/workspace identifiers or user-controlled content in metric labels.
- No names, national IDs, email, tokens, or roster data in operational logs.
- Database change is additive and leaves existing jobs readable.
- Preserve audit, tenant RBAC, published revision immutability, and ADR-009.

## Review Focus
- Malicious correlation header: replace with generated ID and keep IDs aligned.
- Metrics cardinality: reject/normalize arbitrary route and error values.
- Old GenerationJob rows: fallback requestId without migration-time data rewrite.
- Disabled worker/API-only deployment: readiness reflects actual role safely.
- Production metrics endpoint: deny access without configured bearer secret.

---

### Task 1: Safe logging and metrics primitives
**Files:** create `apps/api/src/shared/observability/structured-log.ts`, `apps/api/src/shared/observability/observability-metrics.ts`, `apps/api/test/observability.test.cjs`.

- [ ] Write tests for allowlisted fields, secret/PII omission, safe metric labels, histogram/counter rendering, and forbidden tenant labels.
- [ ] Run the tests and confirm expected failures.
- [ ] Implement `writeStructuredLog(level, event, fields)` and singleton metric observations/rendering.
- [ ] Run the targeted tests and confirm they pass.

### Task 2: Correlation and persisted request context
**Files:** modify Next.js `api-client.ts`, `session-proxy.ts`; API correlation middleware, queue port/outbox publisher/snapshot store/worker; Prisma schema and additive migration.

- [ ] Add tests proving a valid incoming correlation ID is forwarded unchanged and invalid input is replaced; refresh retry reuses the ID.
- [ ] Add nullable `GenerationJob.requestId`, populate it from audit request context, and pass both IDs through outbox and BullMQ. Old rows fall back to `generation:<jobId>`.
- [ ] Add migration with nullable column only; regenerate Prisma client.
- [ ] Run web/API correlation tests, Prisma migration validation, build and typecheck.

### Task 3: API, queue and solver instrumentation
**Files:** modify `apps/api/src/app.module.ts`, correlation middleware, exception filter, `generation.worker.ts`, outbox publisher/worker, and optimization module.

- [ ] Instrument request total/duration, queue delay/depth, solver duration, job outcomes, retries, dead letters, and idempotency replay.
- [ ] Add protected `/v1/health/metrics`; deny production access if the bearer token is unset or incorrect.
- [ ] Refactor operational events to structured JSON, preserving only safe identifiers and bounded codes.
- [ ] Test metric endpoint auth, health/readiness, and worker event metrics.

### Task 4: Operations dashboard and alerts
**Files:** create `infra/observability/prometheus/prometheus.yml`, alert rules, Grafana dashboard JSON, `docs/operations/F4-07-OBSERVABILITY.md`.

- [ ] Configure private scrape targets and file-based bearer secret reference.
- [ ] Define alerts for 5xx rate, API p95, solver p95, queue delay/backlog, and terminal failure/dead-letter rate.
- [ ] Document correlation lookup, dependency checks, privacy policy, and threshold tuning.
- [ ] Validate YAML/JSON and dashboard metric names against the registry.

### Task 5: Performance verification and report
**Files:** update `docs/operations/F4-07-OBSERVABILITY.md` with measured results.

- [ ] Run targeted unit/type/build checks and relevant API/Web E2E checks.
- [ ] Run the 50-person scenario against isolated PostgreSQL and Redis; report solver p95 and queue-delay p95 separately.
- [ ] Record failures, environment versions, CPU/RAM where available, and known test-suite limitations.
