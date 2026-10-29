# Test and Release Plan — Healthcare MVP
Version 1.1 | 2026-10-28 | Release policy and planned coverage; actual F2 test results are in [F2-12 acceptance report](F2-12-ACCEPTANCE.md). Staging, restore-drill and pilot gates remain open.

## Test levels / quality gates
- Static: strict TS, eslint boundary rules, format, dependency and secrets scanning, license review; Prisma format/validate, SQL migration test.
- Unit: domain value objects (half-open intervals, UTC/timezone), eligibility, rest, hour caps, revisions, typed policy, fairness score.
- Integration: Prisma/Postgres real transactions, tenant FKs, outbox, audit, optimistic locking, REST persistence adapters, import transactions.
- Contract: OpenAPI backward compatibility, solver JSON Schema TS/Python parity, reject stale schema/hashes.
- E2E: browser administrator tasks, employee access limitations, unauthorized publication, export and failure UX.
- Solver: seeded fixtures, property/metamorphic tests, impossible coverage, cross-month rest, overnight and DST.
- Security: authentication session life cycle, RBAC, cross-tenant IDOR, export link access, CSV formula injection, dangerous uploads, log sanitization.
- Performance: fixed hardware benchmark and documented data distribution, concurrent tenant generations, queue backpressure and timeouts.
- DR: PITR/backup integrity on fresh isolated environment and audited restore evidence.

## Core UAT cases
UAT-01 New hospital with two departments and 20 nurses; authorized manager can create roster.
UAT-02 On approved leave cannot be assigned; display reason.
UAT-03 Unqualified staff excluded from specialized coverage.
UAT-04 Back-to-back shifts breaking configured rest rejected.
UAT-05 Night/weekend burden report shows per-person actual/target and history.
UAT-06 Impossible coverage -> INFEASIBLE with safe recommendations; never an invented valid plan.
UAT-07 Time budget no feasible result -> UNKNOWN; no publish.
UAT-08 Manual edit of READY plan returns to DRAFT and requires revalidation.
UAT-09 Two users edit same revision -> one receives 409 and can reload.
UAT-10 Published schedule altered -> successor revision; old publication immutable.
UAT-11 Staff in organization A invisible and inaccessible to B, including export and job APIs.
UAT-12 Failed queue after committed publication -> outbox retries, exactly one business notification effect.
UAT-13 CSV malformed dates/duplicates -> preview warns, no silent rows lost; spreadsheet injection escaped.
UAT-14 Restored backup preserves published revisions and audit consistency.
UAT-15 Generated result with mismatched snapshot hash rejected.

## Cross-unit staffing acceptance (ADR-009)
UAT-16 A manager uses only own-unit roster without any cross-unit setup.
UAT-17 A manager registers emergency temporary cover with source-unit label, assignment interval and confirmation; home-unit affiliation is not modified.
UAT-18 Two independent workspaces with identical hospital labels remain isolated; guessed IDs do not grant access.
UAT-19 External person appears as TEMPORARY_COVER in calendar and exported output; source-unit approval and cross-unit conflicts are marked UNVERIFIED until authorized proof exists.
UAT-20 Cancelling a temporary cover invalidates the draft and preserves prior published revisions.
UAT-21 Shared-directory release/accept and verified cross-unit overlaps are future-stage tests; cannot be marked passed in MVP.

## Test data / fixtures
- Small deterministic: 4 people x 7 days, explicitly hand-verifiable.
- Clinical staffing: 20 nurses, 3 shifts/day, 30 days, leave/skill mix, historical weekend load.
- Capacity benchmark: 50 staff, 31 days, three shift categories, documented demand and solver resource limit.
- Cross-tenant: two orgs with overlapping IDs/names and employee departmental permissions.
- Adversarial: zero eligible person, missing role, DST overnight shift, concurrent edits, stale job, duplicate publish key.
Fixtures use synthetic names only. Never copy real employee roster into public CI.

## CI workflow specification
Pull request: install locked deps -> static checks -> Prisma validate -> migrate ephemeral DB -> domain tests -> API integration/E2E -> solver schema/fixture tests -> container build/security scans -> summary. Require green status and review before merge.
Main: immutable artifact build -> staging deployment -> smoke checks -> manual production approval; forward-compatible `prisma migrate deploy` and rollback runbook. Secrets never in CI logs.

## Release checklist
[ ] MVP requirements and policies approved by pilot owner
[ ] No critical/high known vulnerabilities
[ ] Cross-tenant and privilege E2E suite green
[ ] Revision/publish concurrency tests green
[ ] Solver independent validation and infeasible scenarios green
[ ] Contract and database migration tests green
[ ] Security/privacy and KVKK handling reviewed
[ ] Performance benchmark recorded and accepted
[ ] Encrypted off-host backups and restore drill verified
[ ] Monitoring, error alerts, queue DLQ and incident contacts assigned
[ ] Staging smoke, rollback and production deploy runbook approved
[ ] Signed pilot user acceptance

## Risks / mitigations
R1 Legal rules misunderstood: editable, versioned institution-specific profile + human sign-off.
R2 Optimizer infeasible/slow: fail transparently, safe diagnostic and quota/timeout handling.
R3 Cross-tenant leak: authorization tests at every boundary and DB composite FK invariants.
R4 Multiple department conflicts: employee-period transaction locks and global validation.
R5 Historical data tampering: immutable published revisions, audit, restricted DB/admin access.
R6 Data loss: tested off-site backup and PITR where feasible.
R7 Deployment instability: staged migration, immutable build and reverse change procedure.
R8 Scope creep: change control with post-MVP bucket.

## Traceability
Every FR in docs/product/PRD-healthcare-mvp.md maps to backlog work IDs in docs/delivery/IMPLEMENTATION-BACKLOG.md. Before implementation PR, author links the FR, backlog ID, ADR and one automated test reference. A requirement is not Done solely because a screen exists.
