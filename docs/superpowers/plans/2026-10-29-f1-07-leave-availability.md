# F1-07 Leave and Availability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add tenant-safe leave requests and availability management, a calendar page, and a bounded solver-input read endpoint.

**Architecture:** Keep leave and availability in the `availability` bounded context. Application ports isolate domain/use cases from Prisma; controllers use existing DB-backed workspace guards; Prisma writes and audit/outbox events share a transaction. UI calls the same-origin API proxy and never supplies authority from client-controlled role or tenant data.

**Tech Stack:** Node 22, npm workspaces, NestJS, TypeScript, Prisma 6, PostgreSQL, Next.js App Router, React, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f1-07-leave-availability-design.md`

## Global Constraints

- Preserve ADR-008 independent workspace tenancy and ADR-009 prohibition on cross-tenant sharing by matching labels.
- Store no diagnosis, medical details, or free-text absence reasons.
- New leave rows default to `OTHER`; existing leave rows keep their dates and status.
- Only `APPROVED` leave and `UNAVAILABLE` periods are solver hard constraints; `PREFERENCE` records are soft objectives with weight 1–5.
- Write audit/outbox records in the same transaction as each leave or availability mutation.
- Do not delete/reset existing database data; migration must be additive and migration drift must be checked.
- Bound date ranges to 93 days and use UTC instants with `startsAt < endsAt`.

## Review Focus

- An employee ID from another workspace must fail closed; integration tests create foreign-tenant staff and assert no record is written.
- Adjacent intervals must not conflict while intersecting intervals must; domain tests pin both boundary cases.
- Invalid date range, preference weight, missing preference code, or kind-incompatible fields must return DTO/domain validation errors.
- Pending/rejected leave must not become a solver hard constraint; solver-input integration tests assert exact included statuses/kinds.
- A failure while writing audit/outbox must roll back the leave/availability mutation; integration tests force the audit writer to fail and verify no primary row remains.

---

### Task 1: Availability domain and additive persistence model

**Files:**
- Create: `apps/api/src/modules/availability/domain/availability-policy.ts`
- Create: `apps/api/test/availability-domain.test.cjs`
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261029150000_leave_availability/migration.sql`

**Interfaces:**
- Produce pure functions `assertValidPeriod(startsAt: Date, endsAt: Date): void`, `periodsOverlap(a, b): boolean`, `assertLeaveDoesNotConflict(candidate, existing): void`, and `buildSolverAvailability(approvedLeaves, availability): SolverAvailability`.
- Use leave types `ANNUAL | PERSONAL | UNPAID | OTHER`, leave statuses already in schema, availability kinds `UNAVAILABLE | PREFERENCE`, preference codes `DAY | NIGHT | WEEKEND`, and weight integers 1 through 5.

- [x] **Step 1: Write failing domain tests** for exclusive-end overlap boundaries, intersecting leave conflicts (excluding rejected leaves), valid/invalid preference weights, and solver projection that includes approved leave/unavailable only as hard blocks and preferences only as weighted objectives.
- [x] **Step 2: Run** `node --test apps/api/test/availability-domain.test.cjs`; confirm expected missing exports fail.
- [x] **Step 3: Implement** the pure policy in `availability-policy.ts`; keep Nest/Prisma/HTTP imports out of domain.
- [x] **Step 4: Extend Prisma schema** with `LeaveType`, required `LeaveRequest.leaveType` defaulting to `OTHER`, timestamps and nullable decision actor/time, plus `Availability` with composite employee/organization FK, kind, period, optional preference code/weight, and period indexes. Reuse existing `staff:manage` and `schedule:read` role grants.
- [x] **Step 5: Generate an additive SQL migration** that adds enum/columns/model/indexes, backfills old leaves to `OTHER`, preserves their status/date/IDs, and uses no destructive statements.
- [x] **Step 6: Run** domain tests, Prisma schema validation and client generation; expected all pass and migration contains no `DROP`, `DELETE`, or table recreation.

### Task 2: Application ports, Prisma transactions, API and DTOs

**Files:**
- Create: `apps/api/src/modules/availability/application/availability-persistence.port.ts`
- Create: `apps/api/src/modules/availability/application/availability.service.ts`
- Create: `apps/api/src/modules/availability/infrastructure/prisma-availability-persistence.ts`
- Create: `apps/api/src/modules/availability/presentation/availability.dto.ts`
- Create: `apps/api/src/modules/availability/presentation/availability.controller.ts`
- Create: `apps/api/src/modules/availability/availability.module.ts`
- Modify: `apps/api/src/app.module.ts`

**Interfaces:**
- `AvailabilityService` accepts an `ActorContext`, workspace ID, request context and validated command; it exposes list/create/decide leave, list/create/delete availability, and `solverInput(workspaceId, from, to)`.
- API routes: `GET/POST /workspaces/:workspaceId/leave-requests`, `PATCH /workspaces/:workspaceId/leave-requests/:id/decision`, `GET/POST /workspaces/:workspaceId/availability`, `DELETE /workspaces/:workspaceId/availability/:id`, `GET /workspaces/:workspaceId/availability/solver-input`.
- List and solver routes require `schedule:read`; mutations require `staff:manage`. All query/create/decision DTOs reject unknown fields, invalid ISO instants and intervals longer than 93 days.
- Solver response is `{schemaVersion:'1.0', tenantId, from, to, employees:[{employeeId}], approvedAbsences:[{employeeId, startsAt, endsAt}], unavailablePeriods:[{employeeId, startsAt, endsAt}], preferences:[{employeeId, code, startsAt, endsAt, weight}]}` with no names or reasons.

- [x] **Step 1: Write failing API unit tests** for DTO constraints, membership permission choice and service conflict delegation.
- [x] **Step 2: Run** focused API unit tests; confirm they fail on missing module/contracts.
- [x] **Step 3: Implement DTOs/controller/service** using existing `@WorkspacePermission`, `@CurrentActor`, request correlation fields, and application persistence token; do not read Prisma from controller.
- [x] **Step 4: Implement Prisma persistence** with every query scoped by `organizationId`; require an active same-tenant employee; reject intersecting non-rejected leave and ambiguous same-kind availability periods; serialize competing writes per workspace in a transaction; append audit/outbox records within that transaction.
- [x] **Step 5: Implement solver read projection** restricted to active employees and intersecting records in requested time bounds; exclude rejected/pending leaves from hard constraints, omit leave category from solver output, and keep preferences soft.
- [x] **Step 6: Register module** in `AppModule`; add the required `Availability` relation to employee/workspace schema outputs if needed.
- [x] **Step 7: Run** API typecheck, build, domain and focused unit tests; expected all pass.

### Task 3: PostgreSQL API integration and tenant/RBAC coverage

**Files:**
- Create: `apps/api/test/availability.integration.test.cjs`
- Modify: `apps/api/test/tenant-rbac.integration.test.cjs` (only if focused coverage cannot be kept in new suite)
- Modify: `apps/api/test/workforce.integration.test.cjs` teardown for availability rows if needed

- [x] **Step 1: Add integration scenarios** for owner create/request/approve/reject/list, scheduler access, viewer read-only behavior, overlap 409, invalid/inactive/foreign employee, cross-workspace request denial, audit/outbox write, solver-input filtering and a bounded-date rejection.
- [x] **Step 2: Run** `npm run build --workspace @nobet/api && node --test apps/api/test/availability.integration.test.cjs`; confirm new endpoint assertions fail before implementation is exercised.
- [x] **Step 3: Add a test-only failing audit writer override** and assert failed audit insert rolls back its leave/availability row; tests clean up only records created by their unique users/workspaces.
- [x] **Step 4: Run** the integration suite against loopback PostgreSQL on port 55434 after `prisma migrate deploy`; expected all scenarios pass without resetting the database.

### Task 4: Calendar UI, leave decisions and availability forms

**Files:**
- Create: `apps/web/app/(protected)/app/izinler/page.tsx`
- Create: `apps/web/src/components/availability/availability-calendar.tsx`
- Create: `apps/web/src/components/availability/availability-calendar.test.ts`
- Create: `apps/web/src/components/availability/availability-types.ts`
- Modify: `apps/web/app/(protected)/app/layout.tsx`
- Modify: `apps/web/test/e2e/mock-api.ts`
- Create: `apps/web/test/e2e/availability.spec.ts`

- [x] **Step 1: Write failing unit tests** for month range boundaries, date grouping, leave status labels, and API error translation for conflict responses.
- [x] **Step 2: Run** the focused web unit test; confirm it fails before calendar helpers/components exist.
- [x] **Step 3: Implement** `/app/izinler` as a responsive month calendar with bounded fetches through `webApi`, employee selector/list, leave category/date form, unavailable/preference form, and leave approve/reject actions shown only to `OWNER`/`SCHEDULER`. Reuse loading/error/empty components and show viewer read-only state.
- [x] **Step 4: Add a navigation link** in the protected shell and ensure workspace changes reload all displayed records.
- [x] **Step 5: Extend mock API and Playwright tests** for calendar loading, create and approve leave, unavailable-day creation, viewer read-only UI, and conflict/error display.
- [x] **Step 6: Run** web unit tests and focused Playwright E2E; expected all pass while preserving existing auth/import scenarios.

### Task 5: Migration and full verification

**Files:**
- Modify only implementation/test files above if verification finds defects.

- [x] **Step 1: Apply pending migration safely** with `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma` against the configured test DB; do not run `migrate reset` or delete existing application data.
- [x] **Step 2: Check migration drift** with Prisma migrate status and compare the schema to the database using the repository's documented drift procedure; record that existing F1-06 migration/data remain intact.
- [x] **Step 3: Run** Node 22 workspace checks (`npm run check`), API integration (`npm run test:integration --workspace @nobet/api`), and focused E2E if not included by check.
- [x] **Step 4: Inspect** `git diff --check`, migration SQL, changed-file list, and `git status`; leave the pre-existing user modification in `apps/web/test/e2e/auth-workspace.spec.ts` unstaged and untouched.
- [x] **Step 5: Report** build/test results, migration status, changed files, tenant/RBAC behavior, solver data contract, and any unverified limitation. Do not claim an unrun check passed.
