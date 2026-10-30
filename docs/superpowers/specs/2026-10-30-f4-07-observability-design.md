# F4-07 Observability Design

## Intent
Enable operators to follow API, queue, and solver failures from a sanitized correlation ID while keeping workspace and roster data out of logs and metrics.

## Goals
- Emit structured JSON operational logs with an explicit safe-field allowlist.
- Propagate validated requestId/correlationId from Next.js through NestJS, persisted generation jobs, BullMQ, and worker logs.
- Expose Prometheus metrics for HTTP status/latency, queue delay/depth, solver duration, retries, dead letters, idempotency replays, and failures without tenant labels.
- Keep liveness/readiness checks safe and document scrape, dashboard, thresholds, and response procedure.
- Re-measure the existing synthetic 50-person solver scenario, reporting solver and queue p95 separately.

## Non-goals
- No staff, tenant, email, session, or roster payload in operational telemetry.
- No external observability vendor or secret value committed to the repository.
- No changes to audit data semantics, solver rules, tenant authorization, or ADR-009 verification state.

## Approach
Use a small in-process Prometheus text registry to avoid a new runtime dependency. Keep log attributes allowlisted and bounded. Persist the originating requestId as an additive nullable GenerationJob column for old-job compatibility; carry both IDs across proxy, queue and worker. Add Prometheus scrape/alert rules and a Grafana dashboard as deployment configuration.

## Constraints
- API metrics labels are method, normalized route, and status class only; generation labels are fixed outcome/error-code enums only.
- Metrics endpoint is internal and bearer-protected in production.
- Database migration is additive and does not rewrite or delete existing data.
- Health checks never expose dependency URLs, credentials, tenant identifiers, or raw exceptions.

## Validation
Unit tests cover log redaction, metric label safety/rendering, correlation propagation, and metric observations. Existing integration/E2E tests plus a fresh isolated 50-person solver run provide system evidence. Performance numbers are environment-specific and not an SLA.
