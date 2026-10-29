# F3-02 Responsive Schedule Calendar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Present the workspace roster as an accessible month calendar and personnel matrix on larger screens and as readable daily cards on mobile.

**Architecture:** Extend Scheduling's existing read-only calendar response with configured holidays and an explicit, minimal Workforce roster read port authorized through the existing `schedule:read` endpoint. Keep responsive presentation in focused Next.js components using the same tenant-scoped response; do not infer unlinked temporary assignments.

**Tech Stack:** NestJS, Prisma, TypeScript, Next.js App Router, React, Tailwind CSS, node:test, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-02-responsive-schedule-calendar-design.md`

## Global Constraints

- Preserve Clean Architecture/DDD module boundaries and ADR-001/002/003/006/008/009.
- Read calendar/roster data only through workspace membership and `schedule:read`; scope every persistence read by organizationId.
- Return only minimum roster fields (`id`, `fullName`, `active`) and active configured workspace holiday (`date`, `name`) data.
- Do not expose another workspace's employees or holidays; do not claim source-unit approval or global conflict checks.
- Do not mutate assignments or published revisions. No Prisma migration is expected.
- Use existing React/Tailwind stack; add no UI dependency.
- Show weekend, configured holiday, night shift and unverified external status with readable text/icon and accessible contrast; never rely on color alone.

## Review Focus

- `schedule:read` viewers can read the minimal calendar roster while `staff:manage` routes remain protected; test through the calendar endpoint with a viewer and an unrelated workspace.
- Empty/inactive staff and dates with no assignments remain legible in matrix and mobile daily list; include a zero-assignment employee fixture.
- Inactive holidays are omitted and adjacent-month/week request aggregation does not duplicate holiday labels; test month boundaries.
- Night and `UNVERIFIED_EXTERNAL` indicators remain textual in desktop and mobile presentations; test both responsive variants.
- A mobile date without shifts and a day with several shifts remain navigable without page-level horizontal scrolling; test at 360px and tablet width.

---

### Task 1: Workforce calendar roster read port

**Files:**
- Create: `apps/api/src/modules/workforce/application/workforce-calendar-directory.port.ts`
- Create: `apps/api/src/modules/workforce/infrastructure/prisma-workforce-calendar-directory.ts`
- Modify: `apps/api/src/modules/workforce/workforce.module.ts`
- Modify: `apps/api/src/modules/scheduling/scheduling.module.ts`
- Modify: `apps/api/src/modules/scheduling/application/schedule-calendar-query.port.ts`
- Modify: `apps/api/src/modules/scheduling/application/schedule-calendar.service.ts`
- Test: `apps/api/test/schedule-calendar-domain.test.cjs`
- Test: `apps/api/test/schedule-calendar.integration.test.cjs`

**Interfaces:**
- Produces `WORKFORCE_CALENDAR_DIRECTORY`; `listActive(organizationId: string): Promise<Array<{id: string; fullName: string; active: true}>>`.
- WorkforceModule exports only the directory port. The Prisma adapter selects only `id`, `fullName`, `active` and always filters by `organizationId` and `active: true`.
- Scheduling's calendar service combines this directory with the Scheduling calendar query after its controller's existing centralized `schedule:read` guard; the Workforce CRUD permission remains unchanged.

- [x] **Step 1: Write failing integration coverage** proving a VIEWER can receive active roster entries through schedule calendar, inactive staff are excluded from the matrix directory, and a foreign workspace's person is absent.
- [x] **Step 2: Run `npm run build --workspace @nobet/api && node --test test/schedule-calendar.integration.test.cjs` from `apps/api`; confirm the response is missing the roster or access contract.**
- [x] **Step 3: Add and export the narrow Workforce calendar directory port/adapter; import WorkforceModule in SchedulingModule and compose the roster in ScheduleCalendarService.**
- [x] **Step 4: Rebuild API and run the focused integration test; verify Viewer schedule access, tenant isolation, and existing staff CRUD guard tests.**
- [x] **Step 5: Commit `feat(workforce): expose minimal roster to calendar projection`.**

### Task 2: Workspace holiday data in the calendar projection

**Files:**
- Modify: `apps/api/src/modules/scheduling/application/schedule-calendar-query.port.ts`
- Modify: `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-calendar-query.ts`
- Modify: `apps/api/test/schedule-calendar-domain.test.cjs`
- Modify: `apps/api/test/schedule-calendar.integration.test.cjs`
- Modify: `docs/api/scheduling-openapi.yaml`

**Interfaces:**
- `ScheduleCalendarResponse` gains `personnel: CalendarPersonnel[]` and `holidays: Array<{date: string; name: string}>`.
- Calendar month query reads only active WorkspaceHoliday records whose local calendar date falls in the requested month; dates are serialized as `YYYY-MM-DD` without timezone shifting.
- Assignment-level temporary status is only represented by existing explicit `UNVERIFIED_EXTERNAL` warning codes; no synthetic assignment link is added.

- [x] **Step 1: Add integration assertions** for configured holiday date/name, inactive holiday exclusion, exact month range, roster identity, and unchanged published revision/assignment counts.
- [x] **Step 2: Run the focused API integration test and confirm the new response assertions fail.**
- [x] **Step 3: Add the workspace-scoped holiday read to the calendar query and document the expanded response in OpenAPI.**
- [x] **Step 4: Run API typecheck/build, calendar domain and integration tests; inspect query scopes for `organizationId`.**
- [x] **Step 5: Commit `feat(scheduling): include roster holidays in calendar projection`.**

### Task 3: Responsive desktop calendar and personnel matrix

**Files:**
- Create: `apps/web/src/components/scheduling/schedule-calendar-presenters.ts`
- Create: `apps/web/src/components/scheduling/schedule-personnel-matrix.tsx`
- Create: `apps/web/src/components/scheduling/schedule-calendar-mobile.tsx`
- Modify: `apps/web/src/components/scheduling/schedule-calendar-types.ts`
- Modify: `apps/web/src/components/scheduling/schedule-calendar.tsx`
- Test: `apps/web/src/components/scheduling/schedule-calendar-types.test.ts`
- Test: `apps/web/src/components/scheduling/schedule-calendar-presenters.test.ts`

**Interfaces:**
- Calendar response types include minimum roster entries and configured holidays.
- Presenter helpers expose weekend/holiday labels and group assignments by employee/date without inventing external-person identity.
- Desktop matrix is a semantic table with employee row headers and date column headers; its own bounded `overflow-x-auto` container cannot widen the page.
- Mobile view uses selected local date with previous/next-day and date picker controls; cards expose shift period, times, revision, open count and explicit external warning.

- [x] **Step 1: Write failing helper tests** for weekend/holiday label composition, correct local-date grouping, night designation and unverified warning preservation.
- [x] **Step 2: Run `npm run test:unit --workspace @nobet/web` and confirm the missing helper module or expected labels fail.**
- [x] **Step 3: Implement shared presentation helpers and types; keep weekend, configured-holiday, night and unverified labels textual with contrast-safe palette classes.**
- [x] **Step 4: Build separate responsive month/week, desktop matrix, and mobile daily-card presentations around the existing calendar state and data fetch.**
- [x] **Step 5: Run web typecheck, unit tests, and Next production build; verify the matrix's semantic headers and the mobile list's labelled controls.**
- [x] **Step 6: Commit `feat(web): add responsive roster matrix and daily calendar`.**

### Task 4: Responsive, accessibility and security E2E verification

**Files:**
- Modify: `apps/web/test/e2e/mock-api.ts`
- Modify: `apps/web/test/e2e/schedule-calendar.spec.ts`
- Modify: `docs/delivery/F3-01-CALENDAR.md`
- Modify: `docs/api/scheduling-openapi.yaml` if implementation response details require final alignment.

**Interfaces:**
- E2E mock calendar supplies workspace-local synthetic employees, configured holidays, weekend/night shifts, and an explicit `UNVERIFIED_EXTERNAL` shift warning. It must return rows only for the requested workspace and month.
- Desktop, tablet and 360px mobile assertions target visible behavior and accessible labels rather than styling internals.

- [x] **Step 1: Write Playwright assertions** for desktop month grid/matrix, tablet internal scroll behavior, mobile daily list and day navigation, weekend/holiday/night/external labels, keyboard focus, tenant switching, and no document-level horizontal overflow.
- [x] **Step 2: Run the focused Playwright file and confirm failures on missing matrix/mobile states.** Review-driven regression fixtures exposed the missing generic night-period label and mobile matrix selected-day control before the fixes.
- [x] **Step 3: Extend deterministic E2E fixtures and adjust responsive behavior only as required by the tests.**
- [x] **Step 4: Run full Node 22 root `npm run check`; run API integration suite on the disposable loopback DB/Redis setup if available.**
- [x] **Step 5: Update delivery report with exact verification results and remaining limits; run `git diff --check` and confirm no Prisma migration or write behavior was introduced.**
- [ ] **Step 6: Commit verification/docs and report commit(s), tests, files, and limitations.**
