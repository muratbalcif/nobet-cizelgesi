# Refactor backlog and test plan — healthcare MVP
Status: Planned, not implemented. Branch: feat/healthcare-mvp-foundation.

## Priority-ordered refactor tasks

### P0 — must be completed BEFORE real data CRUD or pilot
1. Create module skeletons and pure domain models per ADR-001; enforce no forbidden imports using CI boundary checks.
   Acceptance: dependency graph acyclic, forbidden Prisma/Nest imports in domain fail CI.
2. Introduce Identity/User, OrganizationMember, Role/Permission and department scopes (ADR-002).
   Acceptance: cross-tenant resource access and employee private leave access return 403/404 consistently; untrusted tenant selector does not grant access.
3. Migrate the initial Prisma model with a reviewed migration, composite tenant foreign keys, constraints, appropriate indexes and timestamps.
   Acceptance: wrong-tenant FK insert rejected at DB level; tests run against real Postgres. Do not use destructive reset on existing DBs.
4. Replace single mutable schedule model with Schedule, ScheduleRevision, ShiftInstance(revisionId) and Assignment(revisionId) (ADR-003).
   Acceptance: old published revision remains byte-for-byte unchanged on updates; manual edit creates a new draft; stale version returns 409.
5. Add RuleCatalog / RuleSetVersion immutability and typed validation (ADR-005).
   Acceptance: job stores version + fingerprint; modification creates new immutable rule version.
6. Add outbox, audit ledger and atomic publication transaction (ADR-006).
   Acceptance: forced queue outage after DB commit still eventually delivers event exactly once in business effect.

### P1 — required for schedule generation MVP
7. Define solver-v1 JSON schema, generated TS/Python types, protocol fixtures and DTO validation.
   Acceptance: contract mismatch and unsupported schemaVersion rejected deterministically.
8. Implement generation jobs, immutable input snapshots, optimistic race guards, time/memory budgets and cancellation.
   Acceptance: old job output never overwrites a new revision and returns explicit status.
9. Independent server-side validation for returned assignments and manual edits: leave, skills, coverage, rest and overlapping across schedules.
   Acceptance: malicious/incorrect solver response cannot publish an invalid schedule.
10. Build workforce/leave/shift/schedule CRUD use cases with transactional tenant and permission scopes.
    Acceptance: endpoints have OpenAPI, validation, authorization, audit and E2E cases.

### P2 — operational readiness
11. Establish lockfiles, pinned runtime, PR CI gates, integration DB container, migrations and reproducible fixtures.
12. Add staging deployment, tested restore procedure, tracing/metrics/dashboards and alerts.
13. Add employee preference input, fairness metrics explainability, Excel/PDF export and revision diff.

## Test matrix
| Layer | Core scenario | Expected |
|---|---|---|
| Domain | overnight shift / DST / end boundary | correct UTC duration and non-overlap |
| Domain | vacation approval, skill eligibility, contract rest | invalid assignment rejected |
| Domain | 2 revisions of same schedule | first published version immutable |
| Application | manager edits with stale expectedVersion | conflict 409 |
| Application | published version changed with old job | ignore result, audit stale job |
| Integration | wrong organizationId FK | DB rejects |
| Integration | failed publish transaction | schedule/audit/outbox all rolled back |
| Integration | successful publish and down queue | outbox pending, later delivered |
| Integration | duplicate outbox event | only one business effect |
| E2E security | tenant A reads/changes B's shifts, employee leave | denied and not leaked |
| E2E | publish without privilege | denied |
| Solver property | 20 nurses, 30 days, 3 shift types | hard rules never violated |
| Solver property | impossible staffing matrix | INFEASIBLE, never fabricated assignment |
| Solver contract | malformed/mismatched hash | rejected |
| Solver | time-limit without incumbent | UNKNOWN, not READY |
| Load | concurrent orgs and revisions | queue limits, no stale overwrite |
| DR | restore to clean instance | DB health + published revision integrity verified |

## Measurable gates before production
- All P0 and P1 done with migration scripts and tests.
- Security reviews on auth/tenant/exports; automated IDOR regression.
- Explicit policy/legal review of healthcare-specific workforce rules.
- Reproducible solver fixture benchmarks.
- Restore drill demonstrated and incident runbook documented.
- CI green; staging smoke test; no critical known security issues.

## Suggested PR decomposition
- PR-A: architecture ADRs and test/refactor backlog (this PR).
- PR-B: module boundaries, identity, tenancy and schema migrations.
- PR-C: schedule revision lifecycle, typed rule versions, audit/outbox.
- PR-D: solver contract, implementation and independent validation.
- PR-E: healthcare CRUD workflows, web editor and export.
- PR-F: CI hardening, load tests, recovery and staging release.

Do not merge architectural foundation as 'production ready' until P0 acceptance gates pass.
