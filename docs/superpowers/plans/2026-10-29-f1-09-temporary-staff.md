# F1-09 — Temporary staff implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Let a destination workspace record minimally identified external temporary staff and dated cover requests, clearly labeled unverified, without exposing or linking source-workspace data.

**Architecture:** Add a `temporary-staffing` NestJS bounded context with pure domain validation, an application port/service, Prisma persistence, and controller routes protected by the central workspace DB-membership guard. A same-origin allowlisted web client displays temporary people separately from employees and carries warning/status labels throughout the flow. A safe additive migration uses composite tenant foreign keys and all mutations write audit/outbox atomically.

**Tech Stack:** Node.js 22, npm workspaces, NestJS, Prisma, PostgreSQL, Next.js App Router, TypeScript, Tailwind CSS, Node test runner, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f1-09-temporary-staff-design.md`

## Global Constraints

- Keep work on `feat/healthcare-mvp-foundation` and preserve all existing/uncommitted F1-07/F1-08 changes and user edits.
- Never reset, truncate, delete, or rewrite existing user data; migration is additive only.
- No cross-tenant FK, source-workspace join, source employee lookup, or name-based deduplication.
- Central DB membership and `schedule:read` / `schedule:edit` guard decides access; never trust a role or workspace from a body.
- Any response or UI view of an unconfirmed request says `UNVERIFIED_EXTERNAL` and explains source approval, skill, rest, and external conflict checks are not verified.
- Manual confirmation is per request and is not source-unit approval.
- Do not connect external people to home Employee, ShiftInstance, Assignment, solver, or export paths in this feature.
- Commands and verification run with Node.js 22; migration target is the configured local PostgreSQL on port 55434.

## Review Focus

1. Guessed request or person IDs from another workspace must return not found; guessed workspace IDs must be rejected by central membership authorization. Pin in Task 3 and Task 5.
2. Same hospital/unit labels never link records or expose a source workspace. Pin in Task 5 E2E and integration.
3. Date/time values without offsets, invalid intervals, and daylight/time edge cases must be rejected or normalized correctly. Pin in Task 1 and Task 3.
4. Manual confirmation must record only a destination-side attestation and retain the source-approval/conflict warning. Pin in Task 1, Task 3, and Task 5.
5. Audit/outbox failure must roll back the request/person mutation; cancellation preserves the historical record. Pin in Task 3 PostgreSQL integration.

---

### Task 1: Pure domain validation and status policy

**Files:**
- Create: `apps/api/src/modules/temporary-staffing/domain/temporary-staffing-policy.ts`
- Create: `apps/api/test/temporary-staffing-domain.test.cjs`

**Interfaces:**
- `validateTemporaryPeriod(startsAt: string, endsAt: string): { startsAt: Date; endsAt: Date }` validates explicit UTC offsets and a positive bounded interval (maximum 93 days) and returns normalized instants.
- `canTransitionTemporaryRequest(current: TemporaryStaffingStatus, next: TemporaryStaffingStatus): boolean` allows only `UNVERIFIED_EXTERNAL -> MANUALLY_CONFIRMED | CANCELLED` and `MANUALLY_CONFIRMED -> CANCELLED` in this MVP.
- `temporaryVerificationWarning(status: TemporaryStaffingStatus): string` returns a stable warning for unverified requests; all statuses include no claim of source-unit checks.

- [x] **Step 1: Write failing tests** for offset-required timestamps, invalid/nonpositive/over-93-day ranges, valid offset normalization, allowed and rejected transitions, and stable UNVERIFIED wording.
- [x] **Step 2: Run** `npx --yes -p node@22 -c 'node --test apps/api/test/temporary-staffing-domain.test.cjs'`; confirm failures are due to the missing policy module/functions.
- [x] **Step 3: Implement** the pure TypeScript policy without NestJS or Prisma dependencies.
- [x] **Step 4: Run the same test** and confirm all cases pass.

### Task 2: Additive tenant-scoped schema and migration

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261029180000_temporary_staffing/migration.sql`
- Create if required by Prisma drift check: `apps/api/prisma/migrations/20261029183000_temporary_staffing_index_names/migration.sql`
- Create: `apps/api/test/temporary-staffing-migration.test.cjs`

**Interfaces:**
- Prisma enums: `TemporaryStaffingStatus` (`UNVERIFIED_EXTERNAL`, `MANUALLY_CONFIRMED`, `CANCELLED`) and `TemporaryStaffingReason` (`EMERGENCY_COVER`, `SURGE_COVER`, `OTHER`).
- `ExternalPerson`: UUID id, organizationId, displayName, createdAt, updatedAt; composite unique `[id, organizationId]`.
- `TemporaryStaffingRequest`: UUID id, organizationId, externalPersonId, sourceUnitLabel, startsAt, endsAt, reason, status default `UNVERIFIED_EXTERNAL`, requestedBy, nullable manuallyConfirmedBy/manuallyConfirmedAt, timestamps; composite FK to local external person and organization.

- [x] **Step 1: Write failing migration-contract tests** that assert the new tables/enums/constraints exist in the SQL and it contains no `DROP`, `DELETE`, `TRUNCATE`, or destructive `UPDATE` statements.
- [x] **Step 2: Run** `npx --yes -p node@22 -c 'node --test apps/api/test/temporary-staffing-migration.test.cjs'`; verify it fails before the migration exists.
- [x] **Step 3: Add Prisma models and an additive SQL migration** with date/status checks, tenant-composite FKs, indexes for workspace and period queries, and no source tenant identifiers or cross-tenant references.
- [x] **Step 4: Run** `npx prisma validate --schema apps/api/prisma/schema.prisma` and the migration-contract test.
- [x] **Step 5: Apply migrations safely** using `prisma migrate deploy --schema apps/api/prisma/schema.prisma` with `.env`; if schema diff reveals generated physical-name mismatch, preserve the applied migration and add an additive correction migration. Verify migration status and zero schema diff against `DATABASE_URL`.

### Task 3: Application use cases, persistence, controller, and integration coverage

**Files:**
- Create: `apps/api/src/modules/temporary-staffing/application/temporary-staffing-persistence.port.ts`
- Create: `apps/api/src/modules/temporary-staffing/application/temporary-staffing.service.ts`
- Create: `apps/api/src/modules/temporary-staffing/domain/temporary-staffing-policy.ts` (Task 1)
- Create: `apps/api/src/modules/temporary-staffing/infrastructure/prisma-temporary-staffing-persistence.ts`
- Create: `apps/api/src/modules/temporary-staffing/presentation/temporary-staffing.dto.ts`
- Create: `apps/api/src/modules/temporary-staffing/presentation/temporary-staffing.controller.ts`
- Create: `apps/api/src/modules/temporary-staffing/temporary-staffing.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Create: `apps/api/test/temporary-staffing-api-domain.test.cjs`
- Create: `apps/api/test/temporary-staffing.integration.test.cjs`

**Interfaces:**
- Routes under `/workspaces/:workspaceId/temporary-staffing`:
  - `GET /people` lists destination-workspace external people with their requests.
  - `POST /people` creates one minimal person and first request atomically.
  - `POST /people/:personId/requests` creates another request for a local person.
  - `POST /requests/:requestId/confirm` manually confirms only an unverified request.
  - `POST /requests/:requestId/cancel` cancels an uncompleted request without deletion.
- Reads require `schedule:read`; writes require `schedule:edit` via `@WorkspacePermission` and the existing central guard.
- Service responses include `verificationStatus` and the warning label; persistence always scopes by `organizationId` and returns foreign IDs as not found.

- [x] **Step 1: Write failing API/domain tests** for DTO unknown-field rejection, source workspace/employee IDs not accepted, required reason/source-unit label, and `schedule:read` versus `schedule:edit` decorator assignments.
- [x] **Step 2: Run** `npx --yes -p node@22 -c 'node --test apps/api/test/temporary-staffing-api-domain.test.cjs'`; verify expected failures.
- [x] **Step 3: Write PostgreSQL integration tests before the persistence implementation** for create/list/confirm/cancel, invalid period rejection, manager/viewer permissions, no membership denial, identical labels across workspaces, foreign person/request IDs returning 404, and presence of only destination-scoped records.
- [x] **Step 4: Implement** DTOs, service, controller, and module wiring. Use UUID path pipes, offset-aware period validation, per-request confirmation metadata, and explicitly safe warning text.
- [x] **Step 5: Verify audit atomicity** by forcing a duplicate audit/outbox event ID or database-side audit failure and asserting both person and request writes roll back; assert confirmation/cancel audit entries exclude display names/source labels.
- [x] **Step 6: Run focused API checks** with `.env`: `npm run build --workspace @nobet/api`, `node --test apps/api/test/temporary-staffing-domain.test.cjs apps/api/test/temporary-staffing-api-domain.test.cjs`, and `npm run test:integration --workspace @nobet/api`.

### Task 4: Allowlisted proxy and separate temporary-staff web experience

**Files:**
- Modify: `apps/web/src/server/request-security.ts`
- Modify: `apps/web/src/server/request-security.test.ts`
- Modify: `apps/web/app/(protected)/app/layout.tsx`
- Create: `apps/web/app/(protected)/app/gecici-personel/page.tsx`
- Create: `apps/web/src/components/temporary-staffing/temporary-staffing-types.ts`
- Create: `apps/web/src/components/temporary-staffing/temporary-staffing-list.tsx`
- Create: `apps/web/src/components/temporary-staffing/temporary-staffing-list.test.tsx`
- Modify: `apps/web/package.json`

**Interfaces:**
- `TemporaryStaffingPage` selects active workspace from `SessionProvider`; manages only OWNER/SCHEDULER.
- API client uses `/workspaces/{workspaceId}/temporary-staffing/...` allow-listed paths and same-origin proxy.
- UI uses a separate record list and form; each unverified card includes visible `UNVERIFIED_EXTERNAL` and the full safety limitation. Viewers see read-only lists and no mutation controls.

- [x] **Step 1: Add failing proxy/unit tests** for allowed GET/POST paths, confirmation/cancellation methods, rejection of arbitrary nested/foreign/non-UUID paths, and prominent unverified warning in returned presentation data.
- [x] **Step 2: Run** `npm run test:unit --workspace @nobet/web -- --test-name-pattern='temporary staffing'`; verify tests fail on missing allowlist/presentation.
- [x] **Step 3: Add exact route allowlist entries** and create typed UI data/helpers; test response warning rendering/status changes and read-only behavior.
- [x] **Step 4: Build the page** with real API loading/error/empty states, manager create/add-request/confirm/cancel flows, local-only source label, date/time input with offset, and prominent unverified limitation copy.
- [x] **Step 5: Add a protected navigation link** labeled `Geçici personel`; use only real API data in production.
- [x] **Step 6: Run** web typecheck, build, and unit suite; verify API proxy paths are constrained.

### Task 5: End-to-end security, full verification, and final review

**Files:**
- Create: `apps/web/test/e2e/temporary-staffing.spec.ts`
- Modify: `apps/web/test/e2e/mock-api.ts`
- Modify: `.superpowers/sdd/2026-10-29-f1-09-temporary-staff/progress.md`
- Create: `.superpowers/sdd/2026-10-29-f1-09-temporary-staff/verify.sh`

- [x] **Step 1: Add failing Playwright scenarios** for manager creating a request, seeing the persistent UNVERIFIED warning after manual confirmation, viewer read-only view, and a different same-label workspace unable to retrieve the request.
- [x] **Step 2: Run** `npm run test:e2e --workspace @nobet/web -- --grep 'temporary staff'`; confirm failures against the missing UI/API stub.
- [x] **Step 3: Extend only the E2E mock API** with isolated test records and status transitions, then pass the focused E2E.
- [x] **Step 4: Run the full verification script** under Node 22: root checks/builds/unit/full Playwright E2E; all PostgreSQL integration tests; Prisma validate/status/diff; `git diff --check`; scan migration for destructive statements.
- [x] **Step 5: Self-review** tenant query predicates/FKs, access permission, confirmation/cancellation transitions, logging/audit payloads, warning copy, data retention, and unrelated working-tree edits; record exact evidence in the SDD progress ledger.
- [x] **Step 6: Report** changed files, build/test/migration results, and any unverified future scope. Do not commit/stage unrelated work.
