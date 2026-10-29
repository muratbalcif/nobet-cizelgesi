# Technical Design Document — Healthcare MVP
Version 1.2 | 2026-10-28 | Proposed implementation design
Design authority: docs/architecture/adr/ADR-001..ADR-007. This document is a target design, NOT a claim of completed implementation.

## Primary tenancy/onboarding decision (ADR-008)
The first user is a hospital **unit manager**. Self-service signup atomically creates a single-unit workspace and grants its creator owner/scheduler/publish permissions, without institutional admin action. The free-text hospital display name is descriptive only: no automatic cross-workspace joining or hospital validation. In-app publish is distinct from official institutional approval. Staff accounts are not required. The Organization tenant in the bootstrap will be exposed as Workspace in the MVP application layer; institution-level structures remain future extensions. Independent workspaces cannot guarantee cross-unit scheduling collision detection.

## Cross-unit staffing design (ADR-009)
The same user can plan home-unit staff or temporary external emergency cover. Keep workspace as the isolation boundary, never use free-text hospital name to merge memberships or personnel. Extend Workforce with ExternalPerson (tenant-local, minimum details) and temporary source/home affiliation metadata; Scheduling includes TemporaryStaffingRequest and AssignmentKind (HOME, TEMPORARY_COVER), a finite request lifecycle and evidence/verification flags. MVP stores manually confirmed external coverage without reading another workspace. Validation distinguishes VERIFIED vs UNVERIFIED when other unit absences/assignments cannot be accessed; independent-workspace overlap must never appear as a passed check. Rule evaluation must still enforce all verifiable local hard constraints. Linked authorizations, source approval and shared checking will be separate future capability.
Proposed MVP endpoints: POST /v1/external-persons, POST /v1/temporary-cover-requests, POST /v1/temporary-cover-requests/:id/confirm, POST /v1/temporary-cover-requests/:id/cancel, GET /v1/temporary-cover-requests; all workspace-scoped, audited and revision-aware. Future linked workflow endpoints require explicit scoped grants.
Test: independently registered hospital names never share data; external cover warnings remain visible in editor/exports; cancellation revises draft; unauthorized cross-tenant request rejected.

## 1. Deployment topology
- Web: Next.js + TypeScript UI; server-side session handling where appropriate.
- API: NestJS modular monolith, REST /v1, OpenAPI contract and centrally validated DTOs.
- Source of truth: PostgreSQL 16 with Prisma; migrations versioned/reviewed.
- Queue: BullMQ/Redis, outbox relay; bounded concurrency per tenant and globally.
- Solver: Python/OR-Tools CP-SAT CPU-limited worker; no DB credentials or direct tenant reads; consumes immutable input snapshot.
- Infrastructure: isolated containers on VPS for pilot, staging/prod separation, HTTPS/reverse proxy, health/readiness, monitoring, backups. Horizontal scaling only after benchmark.

## 2. Source tree
```
apps/
  api/src/
    modules/{identity,tenancy,workforce,availability,shift-catalog,scheduling,policies,optimization,audit}/
       domain/{entities,value-objects,events,services}/
       application/{commands,queries,use-cases,ports}/
       infrastructure/{prisma,queue,adapters}/
       presentation/{controllers,dto}/
    shared/{auth,clock,logging,errors}
  web/                   # Next.js route, component, forms, API clients
  solver/                # Python worker, CP-SAT, rules, input/output validation
packages/
  contracts/             # OpenAPI + solver JSON Schema, generated types
  eslint-config/         # boundaries/import enforcement
infra/{docker,nginx,monitoring}
docs/{product,technical,delivery,architecture}
```
Dependencies point inward. Domain never imports NestJS/Prisma; cross-context use only public use-cases/ports/events, not repositories.

## 3. Domain aggregates and data ownership
- Identity: User, Credential, Session.
- Tenancy: Organization, Membership, PermissionGrant, DepartmentAccess.
- Workforce: Employee, EmployeeSkill, EmploymentCapacity, DepartmentAssignment. Employee is independent of User.
- Availability: LeaveRequest, ApprovedUnavailability, Preference.
- ShiftCatalog: ShiftType, ShiftDemand, Location, required skills.
- Policies: RuleCatalog, RuleSet, immutable RuleSetVersion, compliance profile metadata.
- Scheduling: Schedule (identity + published pointer), ScheduleRevision, ShiftInstance, Assignment.
- Optimization: GenerationJob, immutable InputSnapshot, CandidateResult and diagnostics.
- Audit: AuditEntry and OutboxEvent, written atomically with mutations.

Tenant-scoped data uses organizationId, compound FK/indexes and membership checks. RLS may be introduced after transaction-local connection-pooling correctness tests. PostgreSQL exclusion constraints or serialized employee/period advisory locks plus final revalidation are required for overlap conflicts; uniqueness by employee/shift alone is insufficient.

## 4. Schedule state machine
DRAFT -> GENERATING -> READY -> PUBLISHED.
GENERATING -> FAILED or DRAFT on cancellation; READY -> DRAFT after edits that invalidate verification.
Published revision immutable. New changes create successor draft; atomic publish updates currentPublishedRevisionId. FAILED is a generation state, not publication state. ARCHIVED hides a schedule without deleting revisions.
Optimistic version via expectedVersion; stale edits/publishes -> HTTP 409. Recheck source fingerprint before accepting solver output AND publication.

## 5. Solver contract
Contract JSON Schema V1, TS/Python generated decoders, jobId, tenantId, revisionId, schemaVersion, policyVersion, snapshotHash, seed/time budget. Input employee eligibility/skills/work capacity, actual shift windows/demand, approved unavailability, locked assignments, history and rule weights; no employee names required.
Status OPTIMAL | FEASIBLE | INFEASIBLE | UNKNOWN | CANCELLED | INVALID_INPUT | ENGINE_ERROR.
Output contains assignments, objective component breakdown, diagnostics, runtime and hashes; API independently validates hard constraints before applying result.
Immutable snapshots encrypted at rest, short TTL for sensitive raw data; digest and metadata retained per audit policy.

## 6. Commands, use cases, APIs
POST /v1/organizations; GET/POST /v1/departments; GET/POST/PATCH /v1/employees; POST /v1/employees/imports/preview; POST /v1/employees/imports/:id/commit; GET/POST /v1/leaves; GET/POST /v1/shift-types; GET/POST /v1/coverage; GET/POST /v1/rule-sets; POST /v1/rule-sets/:id/versions; GET/POST /v1/schedules; POST /v1/schedules/:id/generate; GET /v1/generation-jobs/:id; PATCH /v1/schedules/:id/draft/assignments; POST /v1/schedules/:id/publish; GET /v1/schedules/:id/revisions; GET /v1/schedules/:id/export.
Every command validates membership, department/resource scope and input DTO. Idempotency-Key required for mutation prone to retries (imports, generate, publish). Collection endpoints paginate, filter and enforce tenant scope. Prefer RFC 7807-style errors including machine code/correlationId with no secret data.

## 7. Security / privacy
Role permission matrix: owner, organization admin, scheduler, department manager, employee, auditor; support administrator tenant-data access specially approved/audited. Scoped grants, least privilege. Access tokens short-lived and refresh rotation; privilege escalation attempts audited. Rate limiting, generic auth errors, MFA for admins. Secrets outside Git; encryption TLS/in transit, DB backups encrypted. Never log raw staff names, absences or solver payload. Treat schedule and absence data as personal data; no patient, diagnosis or medical record data.

## 8. Transaction and events
Publication within a database transaction: validate version/state, revalidate assignments against current published conflicts and required skills/absence/rest, update revision/published pointer, append audit record, append outbox event. Outbox relay retries; dedupe consumers by eventId and idempotency keys; DLQ and replay process. Cross-module communications via explicit application contracts/domain events.

## 9. Reliability / operations
Probes /health/live and /health/ready (readiness checks DB and critical dependencies); global exception filter, graceful shutdown, sanitized JSON logs. OpenTelemetry request/queue/solver traces. Key metrics: API P95, error %, queue age, solver statuses/run time, outbox lag, rejected publications, restore lag/backup recency.
Deploy pinned images to staging; migrate via prisma migrate deploy; smoke checks; production promote with rollback release image and forward-safe migrations. Daily encrypted off-host DB backups with WAL/PITR if feasible; monthly restore rehearsal.

## 10. Test architecture
- Domain unit: rules, shift interval, overlap, revision invariants, fairness scoring.
- Application tests: permissions, stale job, expectedVersion, publish transition.
- Postgres integration: FKs, tenant isolation, transactions, outbox and concurrency.
- API E2E: authorization, input validation, schedule generation lifecycle and export.
- Solver deterministic fixtures, property/metamorphic tests for hard rules and infeasible cases; schema contract tests.
- Load test: 50 staff / month, concurrent orgs, queue saturation; bench hardware specified.
- Security: IDOR, role privilege changes, export links, unsafe import, sensitive log absence.
- Recovery: restore DB with published historical revisions intact.

## 11. Architecture risks and mitigations
- Multi-tenant leak -> scoped membership checks + composite FKs + E2E IDOR suite.
- Stale optimization -> immutable snapshots + fingerprint + compare-and-swap.
- Illegal/unfair shifts -> institution-approved rule profiles, independent hard-rule validator and fairness breakdown.
- High solver compute -> time limits, concurrency quotas, job cancellation, instrumentation.
- Publication overlap -> transactional employee-period conflict validation and concurrency tests.
- Data loss -> encryption, PITR where available, restore drills and immutable revision records.

## 12. Decisions still open
Hosting region/data retention, actual healthcare policy regimes, MVP pilot staffing volumes, optional institutional identity verification, future second-person publication approval and billing phase. Record selections in new ADRs instead of silently changing contracts.
