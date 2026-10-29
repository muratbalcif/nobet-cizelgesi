# F2-07 Python worker integration

## Intent
Run the existing CP-SAT solver as a bounded child process from the NestJS generation worker. Keep the verified, immutable V2 snapshot as the solver input and keep the process free of database credentials or network responsibilities.

## Constraints and goals
- Preserve ADR-004's versioned JSON boundary, encrypted snapshot ownership in NestJS, independent result validation, bounded execution, cancellation and safe failure reporting.
- Preserve the snapshot bytes and SHA-256 semantics. Correlation metadata belongs to the transport envelope, not the immutable snapshot.
- Persist the originating correlationId for retries and expose it with generation-job status.
- Bound stdout/stderr collection, apply CPU/address-space limits in the Python process, terminate the process group on timeout/cancellation/shutdown, and escalate to SIGKILL.
- Never write raw solver stderr, input, or employee data to application logs.
- No solver DB credentials or Prisma dependency. No database migration that removes or rewrites existing data.

## Approach
Use a versioned JSON request/response envelope `{protocolVersion, correlationId, input|output}` around the existing V2 solver contract. This keeps snapshot hashing unchanged and makes response correlation independently checkable. The Nest worker validates the envelope correlationId and then validates the inner result against the immutable snapshot. Persist correlationId additively on GenerationJob, nullable for existing rows. Apply OS resource limits inside the isolated Python process; retain Nest's wall-clock timeout as the outer guard.

## Failure behavior
Timeout, malformed protocol, correlation mismatch, process start/exit failure, resource-limit failure and Python ENGINE_ERROR map to stable error codes and existing retry/terminal job behavior. Cancellation remains terminal and must terminate the child process tree. Stderr logging is restricted to byte count, SHA-256 and allowlisted diagnostic codes.

## Verification
Python and TypeScript contract tests cover valid/malformed envelopes and correlation mismatch. Integration tests run the actual Nest worker and Python solver with synthetic fixture data and assert successful completion, correlation propagation, timeout/cancellation termination behavior, and no raw stderr leakage. Run API build/typecheck/unit/integration, Python tests, Prisma migration status/schema drift and boundary checks.
