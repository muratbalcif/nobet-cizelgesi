# ADR-006: Transactions, outbox, audit and concurrency
Status: Accepted — 2026-10-28. Transaction, outbox, concurrency and worker evidence is tracked in `docs/delivery/F2-SOLVER-STATUS.md`.

## Decision
All state transitions, revision pointers, audit events and outbox messages are written in ONE PostgreSQL transaction. A worker publishes pending outbox records at-least-once; consumers deduplicate by eventId and handler idempotency. BullMQ queue delivery is NOT a transactional substitute for an outbox.

Use explicit commandId/requestId, actorId, organizationId, correlationId, aggregateId, expectedVersion and timestamp. Audit entries append-only, tamper-evidence strategy for production; no secrets or sensitive leave reasons in payloads.

## Failure handling
- transaction rollback -> no schedule mutation and no outbox event
- DB commit succeeded, queue send failed -> retry via outbox worker
- duplicate event -> consumer skips/replays safely
- solver result for obsolete revision -> store diagnostic, never overwrite
- concurrent edits/publish -> optimistic version 409
- lock contention -> bounded retry with jitter and alerting
- manual changes -> validate across all overlapping published assignments

Outbox retention, dead-letter queue, replay and payload schema evolution documented as part of ops.
