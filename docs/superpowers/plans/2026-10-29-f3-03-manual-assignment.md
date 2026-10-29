# F3-03 Manual Schedule Assignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let authorized schedulers assign, remove, and replace workspace employees on schedule drafts with transaction-safe version checks and an auditable calendar UI.

**Architecture:** Keep assignment commands inside the Scheduling module and its existing revision persistence transaction. Reuse the central workspace permission guard, existing schedule lock/CAS and audit-outbox writer, and real calendar projection; do not add a new assignment aggregate or schema migration. A published revision stays immutable and is forked before edits.

**Tech Stack:** NestJS, TypeScript, Prisma/PostgreSQL, Next.js App Router, React, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-03-manual-schedule-assignment-design.md`

## Global Constraints

- Only active employees belonging to the same workspace may be assigned.
- Require `schedule:edit`; do not accept tenant or role authority from request bodies.
- Mutations apply only to DRAFT/READY revisions; READY becomes DRAFT, and PUBLISHED must first be forked.
- Every mutation requires `expectedVersion`; stale concurrent writes return HTTP 409 without partial changes.
- Assignment rows, revision/schedule versions, and audit/outbox event commit or roll back together.
- Keep `UNVERIFIED_EXTERNAL` visible and prevent edits/forks from silently discarding that solver warning.
- Preserve the existing rule that publication performs independent result validation.
- No destructive data operation; no Prisma migration is expected.

## Review Focus

- Two same-version requests racing: exactly one commits; the other returns 409. (Task 2 integration test.)
- Foreign/inactive employee, shift, schedule, or revision identifiers: no cross-workspace record is read or changed. (Tasks 1–2 tenant tests.)
- Solver output is the current verified source of assignments: only identity/hash/attestation-matched output is materialized before edit. (Task 2 integration tests.)
- Revision has an `UNVERIFIED_EXTERNAL` warning: no command or fork may erase it. (Tasks 1–2 API tests and Task 5 UI test.)
- Refresh or error after a mutation: UI displays the saved version or a clear conflict without optimistic false success. (Tasks 4–5 tests.)

---

### Task 1: Assignment command contract and validation

**Files:**
- Create: `apps/api/src/modules/scheduling/domain/schedule-assignment.ts`
- Modify: `apps/api/src/modules/scheduling/application/schedule-revision-persistence.port.ts`
- Modify: `apps/api/src/modules/scheduling/application/schedule-revision.service.ts`
- Test: `apps/api/test/schedule-revision-api-domain.test.cjs`

**Interfaces:**
- Produce `ScheduleAssignmentCommand` with `expectedVersion`, `operation: 'ASSIGN' | 'REMOVE' | 'REPLACE'`, `shiftId`, optional `employeeId`, optional `replacementEmployeeId`.
- Produce `assertAssignmentCommand(command)` and a typed operation-specific validation result/error codes for malformed operation fields.
- Add `changeAssignments(organizationId, scheduleId, revisionId, command, audit)` to `ScheduleRevisionPersistence` and the service facade.

- [ ] **Step 1: Write failing domain/service tests** for ASSIGN/REMOVE/REPLACE field requirements, unknown operation, expectedVersion bounds, and use of operation audit context.
- [ ] **Step 2: Run the focused API unit test** with `npm exec --yes --package=node@22 -- npm run test:unit --workspace @nobet/api`; confirm the new cases fail for missing command contract/validation.
- [ ] **Step 3: Implement the typed command validation** without database or HTTP concerns; wire the service to validate and pass one audit context to persistence.
- [ ] **Step 4: Re-run the focused API unit test** and confirm all command validation cases pass.

### Task 2: Transactional persistence, checks, and audit

**Files:**
- Modify: `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-revision-persistence.ts`
- Modify: `apps/api/src/modules/scheduling/domain/schedule-aggregate.ts` only if an existing state invariant needs a narrowly scoped helper
- Test: `apps/api/test/schedule-revision.integration.test.cjs`

**Interfaces:**
- Implement `changeAssignments(...)` on existing persistence adapter and return the changed revision with current `version` and assignment rows.
- Resolve the operation in the existing `lockSchedule` transaction; audit action names are `schedule.assignment.assigned`, `.removed`, `.replaced`.

- [ ] **Step 1: Add failing PostgreSQL integration tests** for adding into open capacity, removal, replacement, duplicate/capacity rejection, qualification and approved-leave rejection, overlap/rest rejection, wrong tenant/inactive employee rejection, READY-to-DRAFT, and PUBLISHED immutability.
- [ ] **Step 2: Add failing concurrency and rollback tests**: run two commands using the same `expectedVersion`; assert one success and one `SCHEDULE_REVISION_VERSION_CONFLICT`, unchanged loser effects, and audit/outbox rollback on injected persistence failure.
- [ ] **Step 3: Add failing solver/warning tests**: verified current solver output becomes draft Assignment rows before command; mismatched hash/attestation is not trusted; `UNVERIFIED_EXTERNAL` blocks fork and assignment mutations.
- [ ] **Step 4: Run only the focused integration file** with `npm exec --yes --package=node@22 -- npm run test:integration --workspace @nobet/api`; confirm expected failures against the current implementation.
- [ ] **Step 5: Implement tenant-scoped validation and mutation** using transaction reads for employee, shift, leave, assignment, and current published overlaps; apply one CAS version increment and audit/outbox append in the same transaction. Do not alter a PUBLISHED revision.
- [ ] **Step 6: Re-run `schedule-revision.integration.test.cjs`** and verify all new tests pass against the disposable integration database.

### Task 3: DTO, endpoint, guard, and API contract tests

**Files:**
- Modify: `apps/api/src/modules/scheduling/presentation/schedule-revision.dto.ts`
- Modify: `apps/api/src/modules/scheduling/presentation/schedule-revisions.controller.ts`
- Test: `apps/api/test/schedule-revision-api-domain.test.cjs`
- Test: `apps/api/test/schedule-revision.integration.test.cjs`

**Interfaces:**
- Add `PATCH /workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/assignments`.
- DTO accepts only `expectedVersion`, `operation`, `shiftId`, `employeeId`, `replacementEmployeeId`; forbid unknown fields and operation-inapplicable identifiers.
- Endpoint requires central `@WorkspacePermission('schedule:edit')` and uses actor/request context only for audit.

- [ ] **Step 1: Write failing controller/API tests** for valid payload forwarding, unknown field rejection, viewer forbidden, and tenant membership scope.
- [ ] **Step 2: Run focused API tests** and confirm route/DTO cases fail before implementation.
- [ ] **Step 3: Implement DTO and route** following the existing schedule revision controller patterns and global validation pipe.
- [ ] **Step 4: Re-run API unit and integration suites** and confirm the endpoint contract, guard, error codes, and request correlation behavior.

### Task 4: Same-origin proxy and calendar data version

**Files:**
- Modify: `apps/web/src/server/request-security.ts`
- Modify: `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-calendar-query.ts`
- Modify: `apps/api/src/modules/scheduling/presentation/schedule-calendar.dto.ts` only if the response DTO explicitly maps projection fields
- Test: `apps/web/src/server/request-security.test.ts` (or existing matching test file)
- Test: `apps/api/test/schedule-calendar.integration.test.cjs`

**Interfaces:**
- Allow the exact assignment PATCH path through `workspaceApiPath`, retaining UUID checks and same-origin mutation enforcement.
- Calendar projection returns current revision `version` and assignment/shift identifiers needed to issue edits and fork against fresh state.

- [ ] **Step 1: Add failing proxy tests** for the exact assignment path, malformed IDs, unrelated paths, and cross-origin rejection.
- [ ] **Step 2: Add failing calendar integration assertions** for revision version and stable identifiers needed by the UI.
- [ ] **Step 3: Implement the narrow allowlist and projection fields** without broadening proxy access or changing tenant query scope.
- [ ] **Step 4: Run the proxy unit test and calendar integration test** and confirm both pass.

### Task 5: Calendar assignment editor

**Files:**
- Modify: `apps/web/src/components/scheduling/schedule-calendar.tsx`
- Modify: `apps/web/src/components/scheduling/schedule-calendar-types.ts`
- Modify: `apps/web/src/components/scheduling/schedule-calendar-presenters.ts` only for error/status labels
- Create or modify: `apps/web/src/components/scheduling/schedule-assignment-editor.tsx` if the existing calendar component cannot keep the command form focused
- Test: `apps/web/src/components/scheduling/schedule-assignment-editor.test.tsx` (or existing scheduling component test)

**Interfaces:**
- Editor calls the same-origin `/api/backend/.../assignments` endpoint with the current revision version.
- Published revision shows a fork action; draft/ready shows own-workspace employee selection and ASSIGN/REMOVE/REPLACE actions; viewer has no mutation controls.
- On success reloads calendar; on 409 shows stale-version message and reload action; on unverified external warning shows locked explanation.

- [ ] **Step 1: Write failing component tests** for editor visibility by role/status, command payload, success refresh, 409 conflict and unverified warning lock.
- [ ] **Step 2: Run the focused web unit test** with `npm exec --yes --package=node@22 -- npm run test:unit --workspace @nobet/web`; verify new cases fail.
- [ ] **Step 3: Implement the editor and Turkish status/error messages** using the existing calendar design system and live API projection.
- [ ] **Step 4: Re-run the focused web test and web typecheck** and confirm both pass.

### Task 6: Playwright end-to-end and final verification

**Files:**
- Modify: `apps/web/test/e2e/schedule-calendar.spec.ts`
- Modify: `apps/api/test/schedule-revision.integration.test.cjs` as needed for reusable synthetic test setup only

- [ ] **Step 1: Add E2E coverage** for draft assign/remove/replace/open-slot fill, fork-then-edit of published revision, stale 409 UI recovery, viewer control absence, cross-workspace employee exclusion, and unverified-warning lock.
- [ ] **Step 2: Run the focused Playwright spec** with Node 22 and the configured test web server/API integration setup; capture any environment prerequisites or failures.
- [ ] **Step 3: Run full verification**: API typecheck/build/unit/integration, web typecheck/unit/E2E, and `npm run check:boundaries`.
- [ ] **Step 4: Review git diff and branch status**; confirm no schema migration, no destructive data commands, no production mock data, and no unverified behavior described as complete.
- [ ] **Step 5: Commit the verified implementation** with a focused conventional commit and report commit SHA, changed files, exact test results, and unresolved blockers.
