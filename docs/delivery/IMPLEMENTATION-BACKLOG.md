# Implementation Backlog — Healthcare MVP
Version 1.2 | 2026-10-28 | Scope and acceptance definitions; not a live status dashboard. See [F2 delivery status](F2-SOLVER-STATUS.md) and [F2-12 acceptance report](F2-12-ACCEPTANCE.md) for verified implementation evidence.
Priority P0 critical foundation, P1 MVP capability, P2 pilot launch/quality, P3 post-MVP. Dependencies refer to IDs. Estimates are **relative points** for prioritization, not delivery promises. Acceptance is required before moving to Done.

## Phase F0 — Architecture, reproducible bootstrap, security foundations
| ID | P | SP | Task | Depends on | Acceptance evidence |
|---|---|---:|---|---|---|
| ARCH-001 | P0 | 3 | Monorepo, workspace package manager, pinned runtimes and lockfiles | — | clean install + build in CI |
| ARCH-002 | P0 | 5 | Modular Clean Architecture skeleton and import boundary lint | ARCH-001 | forbidden domain -> Prisma import fails check |
| ARCH-003 | P0 | 3 | Shared API error/validation/clock/ID primitives, OpenAPI setup | ARCH-001 | invalid DTO yields defined error contract |
| SEC-001 | P0 | 8 | Identity, secure sessions, token rotation, password reset | ARCH-002 | auth E2E, revoked session denied |
| SEC-002 | P0 | 8 | Organization membership, scoped RBAC, policy guards | SEC-001 | tenant A cannot read/write tenant B resources |
| SEC-003 | P0 | 5 | Composite tenant FKs, indexes, migration review, baseline data | SEC-002 | wrong-tenant DB insert rejected |
| OPS-001 | P0 | 5 | CI: typecheck/lint/tests/schema/migrations/security scans | ARCH-001 | required checks block merge on failure |
| TEST-001 | P0 | 3 | Unit/integration/E2E harness with temporary Postgres/Redis | ARCH-001 | green sample for each level |

## Phase F1 — Hospital and workforce master data
| ID | P | SP | Task | Depends on | Acceptance evidence |
|---|---|---:|---|---|---|
| ORG-001 | P1 | 5 | Self-service single-unit workspace creation and edit, optional hospital display name | SEC-002 | creator can start without hospital admin; duplicate hospital names isolated |
| STAFF-001 | P1 | 8 | Employee, profession, skill, team, active status, FTE | ORG-001 | invalid skill and tenant errors tested |
| STAFF-002 | P1 | 5 | CSV bulk preview/commit; XLSX optional | STAFF-001 | duplicate and bad row diagnostics; no partial untracked import |
| AVAIL-001 | P1 | 5 | Approved leave and unavailability; availability preferences | STAFF-001 | approved absence blocks assignment |
| SHIFT-001 | P1 | 8 | Shift types and coverage demand for actual dates | ORG-001 | overnight intervals and qualified coverage validated |
| WEB-001 | P1 | 8 | Web app shell, signup, unit-first onboarding, workspace switcher | SEC-002,ORG-001 | manager creates own roster without hospital admin or employee logins |
| WEB-002 | P1 | 8 | Staff roster/import, absence, shift and coverage screens | STAFF-002,AVAIL-001,SHIFT-001 | forms validated, accessible and responsive |

## Emergency temporary staffing (included in MVP; future linked collaboration is out of MVP)
| ID | P | SP | Task | Depends on | Acceptance evidence |
|---|---|---:|---|---|---|
| STAFF-003 | P1 | 5 | Tenant-local minimal external person record, source-unit label and temporary time interval | STAFF-001,SEC-002 | own staff unaffected; another workspace data never queried |
| COVER-001 | P1 | 8 | Manually confirmed emergency cover state machine and audit trail | STAFF-003,AVAIL-001 | bounded dated cover, cancellation and authorization tested |
| COVER-002 | P1 | 5 | Mark external cover and UNVERIFIED cross-unit checks in schedule/editor/export | COVER-001,WEB-004,EXPORT-001 | source approval/overlap cannot be falsely shown as verified |
| COVER-003 | P3 | 13 | Future verified linked-unit release/accept and shared overlap checks | SEC-002,COVER-001 | scoped grants, source sign-off and no data leakage |

## Phase F2 — Rules, schedule aggregate and optimization
| ID | P | SP | Task | Depends on | Acceptance evidence |
|---|---|---:|---|---|---|
| RULE-001 | P0 | 8 | RuleCatalog typed schemas and immutable RuleSetVersion | SHIFT-001 | version history unchanged after edit |
| SCHED-001 | P0 | 8 | Schedule + immutable ScheduleRevision + states | RULE-001 | published history immutable; state tests |
| SCHED-002 | P0 | 5 | Publication transaction with CAS, overlap validation | SCHED-001,AVAIL-001 | stale 409, concurrent double-book cannot publish |
| AUDIT-001 | P0 | 5 | Atomic audit ledger and transactional outbox | SCHED-001 | rollback consistency and replay tests |
| SOLVER-001 | P1 | 5 | JSON Schema v1, TS/Python generated DTO and fixtures | RULE-001 | contract validation in CI |
| SOLVER-002 | P1 | 8 | Solver worker, CP-SAT hard constraints and timeouts | SOLVER-001,SHIFT-001,AVAIL-001 | fixtures no hard violations |
| SOLVER-003 | P1 | 8 | Weighted fairness/history, breakdown, infeasible diagnostics | SOLVER-002 | reproducible objective/score tests |
| GEN-001 | P1 | 8 | Immutable snapshot, queue job, cancellation/retry/idempotency | SOLVER-002,SCHED-001 | stale job cannot overwrite new revision |
| VALID-001 | P0 | 8 | Independent assignment validator, both auto and manual | SOLVER-001,SCHED-001 | malicious solver output rejected |
| WEB-003 | P1 | 8 | Plan setup, generation progress, diagnostics and fairness report | GEN-001,SOLVER-003 | infeasible and timeout states displayed |

## Phase F3 — Review, export and pilot readiness
| ID | P | SP | Task | Depends on | Acceptance evidence |
|---|---|---:|---|---|---|
| WEB-004 | P1 | 8 | Calendar editor, edit/revalidation, revision diff, publish | WEB-003,SCHED-002,VALID-001 | edit conflict and audit E2E |
| EXPORT-001 | P1 | 5 | Secure, authorized XLSX/PDF roster exports | WEB-004 | cross-tenant exports denied |
| OPS-002 | P2 | 8 | Staging deploy, secret hygiene, smoke/rollback runbook | OPS-001 | documented deploy and recovery demo |
| OPS-003 | P2 | 5 | Backup/PITR where supported, scheduled encrypted backup, restore drill | OPS-002 | isolated restoration and revision integrity |
| OBS-001 | P2 | 5 | JSON logs, OpenTelemetry, metrics, queue/solver dashboards, alerts | GEN-001 | correlated API-job trace + alert smoke |
| PERF-001 | P2 | 5 | 50 staff / 31 day benchmark and concurrent load tests | SOLVER-003,OBS-001 | reproducible report, thresholds assessed |
| SEC-004 | P2 | 5 | Threat model, IDOR regression, privacy/export and data retention review | SEC-002,EXPORT-001 | signed-off security checklist |
| PILOT-001 | P2 | 8 | Pilot datasets, UAT scripts, training and feedback triage | WEB-004,EXPORT-001,OPS-003,SEC-004 | pilot signoff incl infeasible scenario |

## Unit-first nonfunctional acceptance
- Two self-service managers entering identical hospital and unit names must have independent workspaces and strict tenant isolation.
- Creator workspace ownership and audit creation must be one atomic transaction.
- Schedule publish in app must never be displayed as institutional approval.
- No hospital administrator or employee login is required for first roster.

## Post-MVP
| ID | P | Work |
|---|---|---|
| MOBILE-001 | P3 | Android / iOS employee duty view and swaps |
| INT-001 | P3 | Payroll, HRIS/HIS integrations |
| AI-001 | P3 | Natural-language preference parsing (never unverified automatic compliance) |
| BILL-001 | P3 | Subscription, plans and invoices |
| MULTI-001 | P3 | Teacher/security/manufacturing template packs |

## Milestones / release gates
M0 Architecture approved: PRD/TDD/ADR reviewed, open decisions documented and issues assigned.
M1 Secure foundations: F0 passing CI, tenant E2E and migration test.
M2 Workforce ready: hospital/department/staff/import/leave/coverage usable in staging.
M3 Scheduler ready: revision, rules, solver, validation, audit/outbox verified.
M4 Pilot candidate: UI, export, metrics, security and restore drill.
M5 Commercial-ready decision: pilot evidence, data protection/legal review, performance and operations sign-off.

## Definition of Ready
Business scenario; permissions; tenant scope; acceptance criteria; expected API/contract; failure states; test data; dependencies; policy impact documented.

## Definition of Done
Implementation merged through reviewed PR, migration and rollback reviewed, strict typecheck + lint + unit + integration + E2E/contract tests pass, no high severity vulnerabilities, logs/metrics for critical flows, docs/API updated, staging smoke passed, accessible responsive UI when relevant.

## Change control
New requests after M0 classified as MVP-critical, pilot-dependent or post-MVP. Changes to schema, solver contract or healthcare policy require ADR/contract version update and regression fixtures.
