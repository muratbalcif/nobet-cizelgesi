# F3-12 Phase 3 E2E Acceptance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Prove the Phase 3 schedule lifecycle across the real NestJS, PostgreSQL, Redis/BullMQ and Python solver stack, with Playwright coverage of the web conflict behavior.

**Architecture:** Extend the existing live solver integration fixture instead of duplicating its service harness. Keep Playwright on the existing Next.js + mock API arrangement because the UI does not expose generation/publish flows. The real backend lifecycle test will own the cross-service acceptance proof.

**Tech Stack:** Node 22 `node:test`, NestJS testing module, Prisma/PostgreSQL, Redis/BullMQ, Python 3.12/OR-Tools, Next.js, Playwright, ExcelJS.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-12-phase-3-e2e-acceptance-design.md`

## Global Constraints

- Preserve ADR-003/004/005/006/008/009, DDD boundaries, tenant DB membership, idempotency, audit/outbox, and published revision immutability.
- Use synthetic fixture data only. Never run migration/reset/integration cleanup against an existing user or production database.
- Only repair the discovered existing migration ordering defect; preserve all application rows and do not migrate a shared database.
- Don't mark remote GitHub CI green without inspecting its run.

## Task 1: Real worker-backed lifecycle integration

**Files:**
- Modify `apps/api/test/solver-e2e.integration.test.cjs`
- No API production changes unless a failing test reveals a real defect.

- [x] Add a focused test using the existing Nest app/Redis worker helpers and synthetic fixtures.
- [x] Run that test before further changes; it first exposed the V2 projection and manual-publication defects.
- [x] Drive `create schedule → add overnight need/shift → generate → poll actual Python worker → manual edit → validate/READY → publish`.
- [x] Race two manual edits with one expected version; one succeeds and one returns 409. Stale publish returns 409.
- [x] Fork the publication into a new draft and prove the old revision and assignments remain immutable.
- [x] Export the published revision through PDF/XLSX APIs; verify 401/403/404, temporary UNVERIFIED notes, XLSX sheets/counts, extracted PDF text, and audit digests.
- [x] Run the focused test against disposable PostgreSQL + Redis + Python; fix validated defects test-first.

## Task 2: Playwright stale edit rejection

**Files:**
- Modify `apps/web/test/e2e/mock-api.ts`
- Modify `apps/web/test/e2e/schedule-calendar.spec.ts`

- [x] Add a deterministic stale-version 409 mock case keyed by a synthetic workspace fixture.
- [x] Add a Playwright test that previews an edit, receives stale-version rejection, sees the proposal removed and the safe conflict message.
- [x] Run the targeted Playwright test and the full browser suite (33 passing).

## Task 3: Fresh database, migration, CI and delivery report

**Files:**
- Create/update `docs/delivery/F3-12-ACCEPTANCE.md`
- Modify the early logical-shift migration and add an additive migration after `20261030110000_f2_04_schedule_revisions` to create its revision-scoped unique index.
- Update `.github/workflows/quality.yml` only if the existing test command omits the new test.

- [ ] Provision an isolated, disposable PostgreSQL database and Redis service without touching existing local data.
- [x] Run the first fresh migration; document the failure where the logical-shift index references `revisionId` before F2-04 adds it.
- [x] Move the index creation to an additive migration after F2-04 without dropping or rewriting data.
- [x] Rerun Prisma generate, migrate deploy/status and schema drift parity against the fresh disposable database.
- [x] Run API/web build, typecheck, unit tests, all Playwright tests (33), API integrations (42), and solver tests (41).
- [x] Verify the workflow includes migration/drift, browser E2E, real API/solver tests, and PDF text extraction dependency; GitHub CLI has no authenticated session, so remote workflow status is unavailable.
- [x] Record outcomes, migrations, commit, CI limits, and remaining checksum compatibility risk in `docs/delivery/F3-12-ACCEPTANCE.md`.

## Review Focus

- Tests must wait for the real BullMQ worker and assert independently validated output, not insert a fabricated COMPLETED job.
- Publication must be pinned to the same workspace/schedule/revision and only publish current version after post-edit hard-rule validation.
- Export must read the published pointer and keep old revision bytes stable after forking; unauthorized and foreign-tenant download attempts must not reveal file bytes.
- Temporary cover remains separate from home assignments, labeled UNVERIFIED, and must not block a non-overlapping schedule by accident.
- All test-created records/queues and temporary process files must be cleaned within their dedicated fixture scope.
