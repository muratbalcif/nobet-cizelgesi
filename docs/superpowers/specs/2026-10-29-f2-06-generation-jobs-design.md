# F2-06 — BullMQ generation jobs design

## Decisions

- PostgreSQL `GenerationJob` is the authoritative lifecycle and idempotency record. Redis/BullMQ carries only job, tenant, revision and snapshot identifiers/hash.
- Creating a snapshot, moving its revision to `GENERATING`, recording the job and appending `generation.job.queued` to the outbox happen in one PostgreSQL transaction. The existing outbox delivers to BullMQ at least once; the stable UUID BullMQ job ID and database state transitions absorb redelivery.
- Job identity includes tenant, schedule, revision and immutable snapshot hash. A result is accepted only while that exact revision/job remains current and `GENERATING`.
- Snapshot data remains encrypted in the existing snapshot store and is loaded by the API worker. The Python process receives input on stdin and has no database or Redis credentials.
- `GenerationJob` stores validated solver result JSON (employee and shift IDs only), separately from revision assignments. It does not change the revision to `READY`; publication readiness remains a later operation after independently verified persistence.
- Cancellation and retry require central `schedule:generate` authorization plus tenant-scoped membership. Retry creates a new BullMQ attempt for the same immutable snapshot only while the revision remains bound to that job. Cancelled jobs cannot be retried.
- Timeout, retries, progress and error codes are bounded, persisted and observable. No Prisma destructive migration is permitted.

## API

- Create: existing solver-snapshots endpoint, now requires an `idempotencyKey` UUID and returns GenerationJob state.
- Read: workspace/schedule/revision/job status endpoint.
- Cancel: authorized tenant-scoped cancel endpoint.
- Retry: authorized tenant-scoped retry endpoint for FAILED jobs.

## Verification

Pure state-transition tests cover terminal states, progress and retries. PostgreSQL integration tests cover transactional rollback, idempotency, tenant isolation, stale revision protection, cancellation and retry. Redis/BullMQ tests cover deduplicated enqueue and worker execution with synthetic solver fixtures. Python execution and output validation are tested without real staff data.
