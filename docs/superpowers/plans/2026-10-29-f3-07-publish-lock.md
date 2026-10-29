# F3-07 Publish and Lock Implementation Plan

## Goal

Publish only an authorized, current and independently revalidated schedule revision. The publish transition, schedule pointer, solver assignment materialization (when present), and audit/outbox event must commit atomically. Replays with the same tenant idempotency key return the original published revision; key reuse for another target conflicts.

## Constraints

- Preserve the existing workspace-scoped RBAC endpoint and add no unscoped schedule access.
- Revalidate persisted or current solver assignments against the active tenant's latest employees, leave, availability, shifts, coverage rules, RuleSetVersion, overlapping published duties, work caps and consecutive-day limits.
- Preserve prior published revisions. A new publish updates only the current publication pointer; edits stay on a successor draft.
- Block a publish with an unresolved external temporary staffing period; do not claim administrative approval.
- Use an additive migration only if audit-based idempotency cannot be made safe.

## Steps

1. [x] Add pure schedule-publication hard-rule validation and negative unit fixtures.
2. [x] Add required idempotency key to the DTO and a dedicated persistence publish transaction with fresh tenant-scoped reads, revalidation, current solver-result checks, assignment materialization, state/pointer CAS, and audit/outbox.
3. [x] Add PostgreSQL transaction, stale-data, replay/key-reuse, cross-workspace, RBAC, immutability and rollback integration tests.
4. [x] Update OpenAPI and run API/web typecheck/build/unit plus targeted HTTP E2E publish scenarios and database drift checks.

## Verification record

- API build and typecheck pass.
- API unit suite: 136 passed.
- PostgreSQL-backed Nest HTTP integration suite: 4 passed, including successful publish, replay, stale approved leave rejection, unresolved ADR-009 staffing rejection, RBAC, immutable published revision and audit/outbox rollback.
- Web typecheck/build and web unit suite pass (65 tests); no browser publish UI is part of this API task.
- Prisma reports all migrations applied and schema diff is empty. F3-07 required no migration.
- OpenAPI YAML parsed and includes the publish operation.
