# Faz 2 — Rules, Schedule Lifecycle and Optimization Status

Updated: 2026-10-29. Implementation is present on `feat/healthcare-mvp-foundation` and the clean local acceptance run passed. GitHub Actions has not run for the current local commit, so this is **not a CI-accepted or production-ready release**. The phase exit decision is in [`F2-12-ACCEPTANCE.md`](F2-12-ACCEPTANCE.md).

## Task evidence

| Task | State | Evidence |
|---|---|---|
| F2-01 Rule engine | Implemented; locally verified | `apps/api/test/rules-domain.test.cjs`, `apps/api/test/rule-set-domain.test.cjs`, `apps/api/test/rule-set.integration.test.cjs`, `apps/solver/tests/test_solver.py`; RuleSetVersion remains immutable and institution values are not legal guarantees. |
| F2-02 Solver contract | Implemented; locally verified | `packages/contracts/solver-{input,output}-v1.schema.json`, V2 schemas and shared fixtures; TS contract tests and Python `test_contract_fixtures.py`, `test_contract_v2.py`. |
| F2-03 Hard rules | Implemented; locally verified | `apps/solver/tests/test_solver.py`, `test_solver_properties.py`; leave, availability, overlap/rest, skills, rolling work caps, fixed assignments, capacity, overnight/DST and 10/20/50 synthetic cases. |
| F2-04 ScheduleRevision | Implemented; locally verified | `apps/api/test/schedule-revision.integration.test.cjs`, `apps/api/test/schedule-aggregate.test.cjs`; immutable published revision and stale-version conflict coverage. |
| F2-05 Immutable snapshot | Implemented; locally verified | `apps/api/test/solver-input-snapshot.integration.test.cjs`, `apps/api/test/solver-snapshot-cryptography-domain.test.cjs`; tenant-bound encrypted snapshot, canonical hash and retention. |
| F2-06 Generation jobs | Implemented; locally verified | Generation job domain/API tests, outbox publisher tests, `solver-input-snapshot.integration.test.cjs`; idempotency, cancellation, retry and stale revision checks. |
| F2-07 Python worker | Implemented; locally verified | `apps/api/src/modules/optimization/infrastructure/generation.worker.ts`, `apps/solver/tests/test_worker_protocol.py`, live-worker `solver-e2e.integration.test.cjs`; bounded subprocess and correlated protocol. |
| F2-08 Independent validator | Implemented; locally verified | `apps/api/test/independent-solver-result-domain.test.cjs`, worker integration coverage; mismatched tenant/revision/hash and hard-rule violations fail closed. |
| F2-09 Fairness | Implemented; locally verified | `apps/solver/tests/test_fairness.py`; stable seeded result, FTE targets, history, leave/eligibility denominator and weight changes. |
| F2-10 Scheduling API | Implemented; locally verified | Scheduling and optimization controllers, `docs/api/scheduling-openapi.yaml`, `apps/api/test/solver-e2e.integration.test.cjs`; workspace RBAC and job status/cancel/retry routes. |
| F2-11 E2E/security/performance | Implemented; locally verified | PostgreSQL + Redis + Python worker E2E; synthetic large workloads, concurrent tenants, isolation, no-name leakage, approved leave, missing skill, night shift, infeasible capacity and transient retry. Measurements are in the F2-12 report; CI is configured to archive them, but no artifact exists for the current local HEAD. |
| F2-12 Acceptance and delivery | Report prepared; release gate open | See [`F2-12-ACCEPTANCE.md`](F2-12-ACCEPTANCE.md). Local clean install/tests passed; GitHub CI, performance target, dependency remediation and production operations remain open. |

## Contract and trust boundary

The API owns the tenant-scoped source data, `RuleSetVersion`, immutable solver snapshot, audit/outbox transactions and final independent validation. The Python process receives only a verified snapshot over the private worker protocol and has no database credentials. Solver output can only become a validated job result; it does not automatically persist assignments or publish a schedule. `UNKNOWN`, `INFEASIBLE`, cancellation, malformed contracts, stale revisions and hard-rule failures are not publishable results.

V1 remains available for the initial contract subset. V2 adds FTE-weighted total/night/weekend/holiday fairness, 90-day history and preferences. Policy limits and weights are workspace configuration, not universal legal rules. Under ADR-009, external temporary staff remain locally scoped and explicitly `UNVERIFIED`; source-unit approval and cross-unit conflicts are not checked.

## Operational boundary

The current repository has no production container/deployment pipeline, staging smoke run, verified PostgreSQL restore/PITR exercise, production alerting or enforced PR branch protection. The workflow runs npm audit at `critical` threshold; high advisories remain visible but do not block it. See the open acceptance items in [`F2-12-ACCEPTANCE.md`](F2-12-ACCEPTANCE.md) before describing this as pilot or production ready.
