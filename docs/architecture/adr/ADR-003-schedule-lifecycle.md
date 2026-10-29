# ADR-003: Schedule, shift, assignment and revision lifecycle
Status: Accepted — 2026-10-28. F2 implementation evidence is tracked in `docs/delivery/F2-SOLVER-STATUS.md`.

## Decision
Schedule is the stable planning identity for department + period. ScheduleRevision is an immutable published snapshot plus mutable draft proposal lineage. Each revision has its own ShiftInstances and Assignments. Only draft revisions can be edited. Published revision remains immutable; change creates a successor draft; publish atomically updates Schedule.currentPublishedRevisionId.

## States
DRAFT -> GENERATING -> READY -> PUBLISHED. GENERATING -> FAILED or DRAFT on solver failure/cancel. READY -> DRAFT when edits invalidate validation. PUBLISHED -> superseded by a newer published revision; ARCHIVED affects schedule visibility, never destroys history. Never mark an incomplete/invalid candidate READY.

## Invariants
- shift end > start; intervals are half-open [startsAt, endsAt).
- record timestamps in UTC, local schedule date and IANA timezone; daylight-saving time and overnight shifts tested.
- workforce eligibility valid at the actual shift time; approved leave blocks assignment; required skill coverage, occupancy and rest are validated at publication.
- one employee cannot have overlapping confirmed assignments, including across departments/schedules of the same tenant; a DB unique(employee,shift) does NOT enforce this. Use transactional serialization / advisory employee-period locks or exclusion constraint strategy and revalidate before commit.
- published assignments are append-only historical facts associated with revision; adjustments via new revision, audit event and notifications.
- input fingerprint includes personnel status, leave, shift catalog, policies and generation window; publish rejects stale snapshots and returns 409.
- protected idempotency key for publish and schedule generation; stable client retries do not create duplicates.

## Concurrency
Optimistic compare-and-swap revision number (expectedVersion) for edits/publish. Return HTTP 409 with current version on conflict. Production jobs can finish out of order; only a job matching current input fingerprint may update READY state.
