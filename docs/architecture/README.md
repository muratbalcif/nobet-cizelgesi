# Architecture baseline — healthcare MVP
Status: Proposed; architecture decisions accepted for implementation planning, not yet implemented.

## Bounded contexts and module ownership
- **Identity**: User, authentication, sessions, credentials.
- **Tenancy**: Organization, OrganizationMembership, RBAC/permissions.
- **Workforce**: Employee, Department membership, Skill qualification. Employee is not User.
- **Availability**: LeaveRequest, availability preference, approved absence.
- **ShiftCatalog**: ShiftType, location, role/coverage template.
- **Scheduling**: Schedule, ScheduleRevision, ShiftInstance, Assignment, publication, manual amendments.
- **Policies**: immutable RuleSetVersion, rule validation, fairness weights and compliance profiles.
- **Optimization**: GenerationJob, input snapshot, solver adapter, candidate result, diagnostics.
- **Audit**: immutable action ledger + outbox delivery tracking.
- **Billing**: subscription and entitlements, later MVP stage.

## Dependency rules
- Domain -> nothing external (pure TS, no Nest, Prisma, HTTP, queue).
- Application -> domain and outbound ports only; authorization checked at application boundary.
- Infrastructure -> application ports; Prisma/Redis/Python adapters only here.
- Presentation -> application use cases and DTO mapping, never Prisma directly.
- Cross-context: public application ports or integration events. NEVER import another context's entity or repository implementation.
- Shared contains only tiny technical primitives (TenantId, Result, Clock, CorrelationId); business policies belong to owning module.
- No circular module dependencies. Enforce with dependency-cruiser or equivalent CI boundary tests.

## Data classification
Staff names, shift schedules, contact details and leave dates are personal data. Do not store diagnoses or patients. Avoid leave reasons unless absolutely required; access and retention must be minimized. Security/logging must not disclose names and raw solver snapshots.

## Decision index
- ADR-001 modular monolith and boundaries
- ADR-002 tenancy, roles and access
- ADR-003 schedule lifecycle and revisions
- ADR-004 solver contract and diagnostics
- ADR-005 versioned policies and fairness
- ADR-006 transactions, outbox, concurrency and audit
- ADR-007 testing, CI/CD, migration, recovery and observability

## Current code review (2026-10-28)
**Present:** Nest bootstrap and GET /v1/health, Prisma organization/employee/leave/shift/schedule/assignment/rules schema, local PostgreSQL/Redis compose.
**Not present:** auth/permissions, tenant membership, row security, CRUD, dedicated revision/history, solver, queue worker, rule versioning, outbox, audit model, tests, lockfile, CI, migrations, backup, metrics/traces. Do not call the bootstrap production-ready.
**Schema issues:** RuleConfiguration JSON mutable and unique by organization/code; Schedule.version does not capture immutable releases; Assignment tied to mutable ShiftInstance; approved leave can change after generation; current uniqueness does not prevent temporal overlaps, duplicate coverage or stale publishes; organizationId in models alone is not a security boundary.
**Quality risks:** no validation pipe, exception policy, graceful shutdown, lockfile, integration test, CI gate; compose local credentials are development-only.
