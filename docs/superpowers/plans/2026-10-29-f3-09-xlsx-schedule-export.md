# F3-09 XLSX Schedule Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add an audited, tenant-authorized XLSX download for a specific immutable schedule revision.

**Architecture:** Reuse scheduling's explicit-revision `ScheduleExportSnapshotQuery`; add an ExcelJS renderer and application service; record format-specific PII-free audit/outbox metadata; expose a UUID-bound API route; allowlist and stream it through Next.js; add download controls to the calendar and revision history.

**Tech Stack:** NestJS, Prisma, ExcelJS (already installed), Next.js App Router, node:test, PostgreSQL integration, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-09-xlsx-schedule-export-design.md`

## Global Constraints

- Preserve ADR-003/004/005/006/008/009, Clean Architecture, DDD, workspace scoping and DB-membership RBAC.
- Export an explicit revision only; do not mutate published data or resolve "latest" in the API.
- Keep temporary people separate from shift assignments; retain UNVERIFIED warnings and never expose another workspace's source data.
- No formulas in cells; sanitize untrusted text; do not include secrets, leave reasons or unnecessary personal data.
- Do not add a migration unless required; no commit is planned because this shared branch already contains other requested work.

## Task 1: Workbook renderer and formula-safe cell values

**Files:**
- Create `apps/api/src/modules/scheduling/infrastructure/schedule-xlsx-renderer.ts`
- Create `apps/api/test/schedule-xlsx-renderer.test.cjs`
- Modify `apps/api/src/modules/scheduling/application/schedule-export.port.ts` only for shared format/result types if needed.

- [x] Add tests first: parse generated buffer with ExcelJS; assert four named sheets, month data, shift details, correct assignment totals, distinct temporary notes, revision metadata, filters/frozen rows/print area, no formula cells, and sanitized values starting with formula/control characters.
- [x] Run focused test and observe the missing renderer/export behavior.
- [x] Implement deterministic workbook rows and formatting using the explicit snapshot shape. Formula-like source text must serialize as safe text.
- [x] Test UNVERIFIED_EXTERNAL vs MANUALLY_CONFIRMED in the workbook renderer. CANCELLED filtering is a snapshot-query responsibility, so its integration check is moved to Task 2.
- [x] Build API and rerun renderer tests.

## Task 2: Application service, API endpoint, audit and PostgreSQL integration

**Files:**
- Create `apps/api/src/modules/scheduling/application/schedule-xlsx-export.service.ts`
- Create `apps/api/src/modules/scheduling/presentation/schedule-xlsx-export.controller.ts` and DTO only if required.
- Modify `apps/api/src/modules/scheduling/application/schedule-export.port.ts`, `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-export.ts`, `apps/api/src/modules/scheduling/scheduling.module.ts`, `apps/api/package.json` only if tests establish required wiring/script changes, and `docs/api/scheduling-openapi.yaml`.
- Create `apps/api/test/schedule-xlsx-export-domain.test.cjs`; extend `apps/api/test/schedule-export.integration.test.cjs` to reuse its existing PostgreSQL fixture and prove XLSX access/data.

- [x] Write failing service/controller tests for explicit revision propagation, render-before-audit, no audit on render failure, invalid workbook result, and format-specific audit metadata.
- [x] Add focused PostgreSQL integration assertions for owner success, viewer and unauthenticated denial, cross-workspace denial, old published revision export while newer draft exists, openable XLSX buffer, PII-free audit/outbox, cancelled temporary request filtering, and unchanged published revision.
- [x] Run new tests before implementation and record expected failures.
- [x] Implement `schedule:export` guarded XLSX endpoint with safe `.xlsx` headers and revision-pinned snapshot query.
- [x] Extend audit port to record format without changing existing PDF audit semantics; write XLSX event action/payload after successful rendering only.
- [x] Update OpenAPI and run API build/typecheck plus focused API tests.

## Task 3: Safe Next.js proxy and revision-aware UI

**Files:**
- Modify `apps/web/src/server/request-security.ts`, its tests, `apps/web/src/server/safe-response.ts` and tests.
- Modify `apps/web/src/components/scheduling/schedule-calendar.tsx`, `apps/web/src/components/scheduling/revision-history.tsx`.
- Modify `apps/web/test/e2e/mock-api.ts` and `apps/web/test/e2e/schedule-calendar.spec.ts`.

- [x] Add failing proxy tests for only explicit UUID-bound XLSX GET allowed, MIME/filename validation and byte-for-byte content preservation.
- [x] Run tests before proxy/UI implementation and confirm missing route/control behavior.
- [x] Implement allowlisted proxy route and safe XLSX response headers.
- [x] Add calendar and per-revision history XLSX download controls, disabled while export is running and hidden for VIEWER.
- [x] Run web typecheck, unit tests, build and full Playwright suite.

## Task 4: Final verification and handoff

- [x] API unit tests; focused XLSX PostgreSQL integration; API build and typecheck.
- [x] Web unit, typecheck, build, full Playwright suite.
- [x] Boundary scan, diff check, XLSX parse/print/layout/formula checks; record any unrelated pre-existing suite failures without claiming overall CI green.
- [x] Review tenant predicates, audit metadata, revision immutability, temporary staff labeling, filename/path validation and workbook formula injection.
- [x] Update this plan and `.superpowers/sdd/2026-10-29-f3-09-xlsx-schedule-export/progress.md`; report changed files, exact tests, remaining failures and commit state.
