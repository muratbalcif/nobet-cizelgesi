# ADR-004: Versioned solver contract and failure taxonomy
Status: Accepted — 2026-10-28. V1/V2 implementation and validation evidence is tracked in `docs/delivery/F2-SOLVER-STATUS.md`.

## Decision
NestJS owns validated authoritative input snapshot; worker (Python/OR-Tools CP-SAT) has no direct DB credentials. Use versioned JSON contract initially; queue job references immutable stored snapshot rather than carrying personal data in queue. Both request and output include schemaVersion, jobId, tenantId, scheduleId, revisionId, snapshotHash, rulesetVersionId and solverVersion. Snapshot storage encrypted and TTL-controlled.

## Request V1 (illustrative)
```json
{
  "schemaVersion": "1.0", "jobId": "job-uuid", "tenantId": "org-uuid",
  "scheduleId": "schedule-uuid", "revisionId": "rev-uuid",
  "snapshotHash": "sha256:...", "rulesetVersionId": "rules-v7",
  "timezone": "Europe/Istanbul", "seed": 42, "timeLimitSeconds": 30,
  "employees": [{"id": "e1", "skillCodes": ["RN"], "eligible": true}],
  "shifts": [{"id": "s1", "startsAt": "2026-11-01T05:00:00Z", "endsAt": "2026-11-01T17:00:00Z", "requiredCount": 1, "skillCode": "RN"}],
  "approvedAbsences": [], "lockedAssignments": [], "historicalWorkload": {},
  "hardRules": [], "softObjectives": []
}
```

## Response V1
```json
{
  "schemaVersion":"1.0","jobId":"job-uuid","tenantId":"org-uuid",
  "scheduleId":"schedule-uuid","revisionId":"rev-uuid",
  "snapshotHash":"sha256:...","rulesetVersionId":"rules-v7",
  "solverVersion":"ortools-cpsat-v1","status":"FEASIBLE",
  "assignments":[{"employeeId":"e1","shiftId":"s1"}],
  "objective":{"value":0,"components":{}},
  "diagnostics":[],"runtimeMs":400,"seed":42
}
```

## Status / error contract
OPTIMAL, FEASIBLE (valid but not proven best), INFEASIBLE (no compliant solution), UNKNOWN (time limit/no solution proven), CANCELLED, INVALID_INPUT, ENGINE_ERROR. UNKNOWN is never treated as a valid schedule without a feasible assignment. Explicitly report violated preconditions and likely bottlenecks; an infeasible solver does not always provide an exact minimal unsatisfiable core. Do not fabricate certainty about causes.

## Trust boundary
NestJS independently validates returned assignments against all hard rules, hash and tenant/revision match, and current source data before READY/publish. No silent relaxation of hard rules. Idempotent job retries, backoff, bounded CPU/memory, timeouts, cancellation and quota enforcement are mandatory.
