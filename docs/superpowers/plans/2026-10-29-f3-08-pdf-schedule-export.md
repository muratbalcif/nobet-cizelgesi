# F3-08 PDF Schedule Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provide a tenant-authorized, revision-pinned PDF schedule export with A4/A3 landscape detail and matrix layouts.

**Architecture:** Scheduling application orchestrates a snapshot query, PDF renderer, and export audit/outbox write. Prisma infrastructure loads one explicit revision within the workspace; a PDF renderer creates bytes; the Next.js proxy streams those bytes to an authorized UI control.

**Tech Stack:** NestJS, Prisma, PostgreSQL, PDFKit, Noto Sans, Next.js App Router, Jest, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-08-pdf-export-design.md`

## Global Constraints

- Preserve Clean Architecture, DDD module boundaries and ADR-003/004/005/006/008/009.
- Never mutate a published revision or export a revision selected implicitly as “latest”.
- Enforce workspace membership and `schedule:export` permission server-side.
- Temporary staffing stays distinct and visibly UNVERIFIED; no source-unit data leakage.
- Do not add a destructive migration or real-person test data.

## Review Focus

- Cross-workspace schedule/revision identifiers: integration test returns not found/forbidden and no PDF.
- Revision with no materialized assignments or stale solver result: PDF never accepts stale assignments.
- Overnight shift and workspace timezone boundary: unit test confirms local start/end date and time.
- Temporary request without shift linkage: render only as a warning footnote, not an assignment.
- PDF proxy content handling: integration/unit test confirms bytes and PDF content type survive the allowlisted proxy.

---

### Task 1: PDF export application contract and renderer tests

**Files:**
- Create `apps/api/src/modules/scheduling/application/schedule-export.port.ts`
- Create `apps/api/src/modules/scheduling/application/schedule-export.service.ts`
- Test `apps/api/test/schedule-export-domain.test.cjs`

**Interfaces:**
- `ScheduleExportSnapshotQuery.load(workspaceId, scheduleId, revisionId)` returns immutable projection or not-found.
- `SchedulePdfRenderer.render(snapshot, { paper: 'A4'|'A3', layout: 'detail'|'matrix' })` returns `Promise<Buffer>`.
- `ScheduleExportAudit.record(actor, snapshot, options, request)` records metadata after successful rendering.

- [x] Write tests for invalid paper/layout rejection, revision identity propagation, render-before-audit order and renderer failure not recording export.
- [x] Run `node --test apps/api/test/schedule-export-domain.test.cjs`; verified the expected missing-module failure before implementation.
- [x] Implement minimal application ports and orchestration; validate supported options and avoid logging PII.
- [x] Re-run test and confirm pass.

### Task 2: Tenant-scoped immutable Prisma snapshot and PDF rendering

**Files:**
- Create `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-export.ts`
- Create `apps/api/src/modules/scheduling/infrastructure/schedule-pdf-renderer.ts`
- Modify `apps/api/src/modules/scheduling/scheduling.module.ts`
- Modify API package manifest and root lock for PDFKit and Noto Sans.
- Test `apps/api/test/schedule-export-renderer.test.cjs`

- [x] Add tests for workspace scope, exact revision, employee counts, verified solver result, overnight local display, temporary staffing footnotes and official-approval disclaimer.
- [x] Run renderer tests and confirm failure before implementation.
- [x] Query workspace, schedule, exact revision, shifts, assignments, schedule history metadata and overlapping temporary requests; use only workspace-scoped relations.
- [x] Render A4/A3 landscape detail and paginated readable matrix with embedded Noto Sans; format using workspace timezone and keep temporary staffing separate.
- [x] Add tests for byte signature (`%PDF`), Turkish characters extractable through PDF text parser if available, page size and pages; locally confirmed Poppler text extraction.
- [x] Run targeted renderer and API build tests.

### Task 3: Authorized API, audit/outbox and contract coverage

**Files:**
- Create `apps/api/src/modules/scheduling/presentation/schedule-export.controller.ts`
- Modify `apps/api/src/modules/scheduling/scheduling.module.ts`
- Modify `docs/api/scheduling-openapi.yaml`
- Test `apps/api/test/schedule-export.integration.test.cjs`

- [x] Write API integration tests: OWNER allowed, VIEWER rejected, cross-workspace IDs rejected, missing/invalid revisions and options rejected, audit after successful PDF, and published revision unchanged even with a newer revision present.
- [x] Run tests and confirm the route did not exist before wiring.
- [x] Add DTO validation for paper/layout, `@WorkspacePermission('schedule:export')`, PDF content headers and safe filename; audit/outbox without personal data.
- [x] Update OpenAPI response contract for `application/pdf` and query options.
- [x] Run targeted API integration tests.

### Task 4: Safe Next proxy and download UI

**Files:**
- Modify `apps/web/src/server/request-security.ts`
- Modify `apps/web/app/api/backend/[...path]/route.ts`
- Modify schedule calendar component/types as needed.
- Tests `apps/web/src/server/request-security.test.ts`, proxy tests and `apps/web/test/e2e/schedule-calendar.spec.ts`

- [x] Add tests for only the UUID-bound revision PDF GET path being allowed and for binary PDF passthrough.
- [x] Read current Next.js route handler/proxy guidance under `node_modules/next/dist/docs/` before implementation.
- [x] Implement byte-preserving proxy response with safe content type/disposition and no JSON parsing for PDF.
- [x] Add revision, paper and layout controls and browser Blob download; expose only when the active membership can export.
- [x] Add E2E for selected revision download and protected access; API integration verifies viewer/foreign-user denial.
- [x] Run focused web tests and E2E tests.

### Task 5: Full verification and delivery

- [x] Run API typecheck/build, targeted unit/integration suite, web typecheck/build, web tests, and relevant E2E. The complete API integration suite was also run; 33/36 passed and three unrelated existing failures are recorded in the delivery report.
- [x] Confirm no F3-08 migration was introduced and pre-existing working-tree changes remain intact.
- [x] Review diff for tenant leakage, PII in logs/audit, temporary staff labeling, immutable revisions and PDF injection/filename issues.
- [x] Report exact commands/results, changed files, unavailable checks, remaining issues, and commit state.

### Independent review follow-up

- [x] Measure wrapped detail and matrix rows at their actual font sizes and preserve all names and assignments instead of applying row ellipsis.
- [x] Reset PDFKit's horizontal cursor before footnotes; verify rendered A4 text stays inside page bounds.
- [x] Include local day offsets in matrix overnight times and omit cancelled temporary staffing requests.
- [x] Add a per-revision PDF download action in revision history and E2E coverage for exporting an older publication while a newer draft exists.
- [x] Split personnel lists taller than a page into measured continuation rows with repeated shift identity and table headings; test 50 synthetic assignments.
