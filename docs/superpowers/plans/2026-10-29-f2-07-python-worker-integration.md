# F2-07 implementation plan

1. Add failing TypeScript/Python contract tests for versioned transport envelopes, expected correlationId, and resource-limit configuration.
2. Add shared JSON schemas and validators for worker request/response envelopes; teach the Python CLI to accept the envelope while preserving its existing direct V1/V2 protocol for compatibility.
3. Persist correlationId additively on generation jobs; include it in outbox/BullMQ messages, worker logs/audit, and job status; reject mismatched response envelopes.
4. Harden subprocess lifecycle: configure bounded CPU/memory limits, cap protocol output, safely summarize stderr, terminate process groups on timeout/cancel/shutdown, and escalate to SIGKILL.
5. Extend synthetic PostgreSQL/Redis integration coverage for real Python completion and correlation flow; run all targeted checks and commit the verified changes.
