# F3-06 Revision History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan. Keep the user's requested branch and follow the project ADRs.

**Goal:** Provide tenant-scoped schedule revision history, comparison, publication copy, metadata, and a usable Turkish history panel without mutating published revisions.

**Architecture:** NestJS Scheduling application/persistence/domain layers remain authoritative. Diff is calculated from two revision snapshots inside one tenant-scoped read model. Existing audit, solver snapshot, generation job, and RuleSetVersion records supply revision metadata. Next.js reads and writes only through the existing same-origin API proxy.

**Tech Stack:** NestJS, Prisma/PostgreSQL, Next.js App Router, TypeScript, Node test runner, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-06-revision-history-design.md`

## Global Constraints

- Work on `feat/healthcare-mvp-foundation`; preserve Clean Architecture, DDD, ADR-002/003/006/009.
- Keep published revision and assignment rows immutable; comparison is read-only.
- Scope all reads/writes by authenticated workspace membership and resource identifiers.
- Do not return solver snapshot contents or source-unit personnel data.
- No destructive migration; add `ShiftInstance.logicalShiftId` with an existing-ID backfill so cloned shifts compare as the same logical shift.
- Write synthetic fixtures only; never use real employee data in tests.

## Review Focus

- Cross-workspace revision IDs → integration test returns 404/403 without metadata leakage.
- Identical/missing revisions and invalid pair → DTO/API tests reject deterministically.
- Duplicate/changed shifts and assignments → unit comparison tests cover all diff classes.
- Legacy revisions without audit/snapshot/job metadata → API emits null metadata safely.
- Fork under concurrency or stale schedule version → existing 409 semantics and publication immutability remain covered.

## File Map

- Modify `apps/api/src/modules/scheduling/application/schedule-revision-persistence.port.ts`: compare input/result contract.
- Modify `apps/api/src/modules/scheduling/application/schedule-revision.service.ts`: validate and call comparison query.
- Modify `apps/api/src/modules/scheduling/domain/schedule-revision-diff.ts`: pure stable diff and summary keyed by logical shift ID.
- Modify `apps/api/prisma/schema.prisma` and add an additive migration for `ShiftInstance.logicalShiftId`; preserve it when a published shift is copied.
- Modify `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-revision-persistence.ts`: scoped reads, metadata and parent summaries.
- Modify `apps/api/src/modules/scheduling/presentation/schedule-revision.dto.ts` and `schedule-revisions.controller.ts`: validation and compare GET.
- Modify `apps/api/test/schedule-revision-api-domain.test.cjs`, `schedule-revision.integration.test.cjs`; add `schedule-revision-diff.test.cjs`.
- Add `apps/web/src/components/scheduling/revision-history.tsx` with a focused unit test; integrate it into `schedule-calendar.tsx`.
- Add/extend Playwright coverage in existing schedule calendar E2E spec.
- Update OpenAPI/API documentation if an existing API reference is maintained.

## Task 1: Typed revision comparison domain

**Files:** create domain diff module and unit tests.

- [x] Write failing tests for added/removed/changed shifts, assignment changes, deterministic summary, and empty diff.
- [x] Confirm initial missing module failure, then implement pure diff keyed by `logicalShiftId ?? id`, comparing shift fields and assignments with sorted results.
- [x] Add logical shift lineage migration and preserve it when fork copies published rows.
- [x] Build API and run `node --test apps/api/test/schedule-revision-diff.test.cjs`.

## Task 2: Tenant-scoped comparison and metadata API

**Files:** persistence port/service/controller/DTO and integration/domain tests.

- [x] Add DTO requiring two UUID revision IDs; reject unknown fields and identical IDs.
- [x] Add `GET /v1/workspaces/:workspaceId/schedules/:scheduleId/revisions/compare` with `schedule:read` policy.
- [x] Query both revisions using `organizationId + scheduleId + id`; foreign/missing revisions return 404 without leaking metadata.
- [x] Project ruleset, timestamps, snapshot hash, job, audit actors, and parent change summary; tolerate missing legacy data.
- [x] Add PostgreSQL tests for revision diff, cross-workspace IDs, viewer read/edit denial, immutable publication, and null metadata.
- [x] Add initial revision audit/outbox event in schedule creation transaction and verify rollback if that append fails.
- [x] API build/typecheck/unit and PostgreSQL integration passed under Node 22.

## Task 3: Revision history panel

**Files:** new component, calendar integration, component tests and E2E.

- [x] Add unit coverage for Turkish summaries and safe empty diff labels.
- [x] Implement schedule-aware revision history, compare selection, metadata, and role-gated fork with server refresh.
- [x] Add and run Playwright coverage for publication copy, comparison, viewer read-only behavior, and existing calendar edit regression paths.
- [x] Web typecheck/build/unit and the full schedule-calendar Playwright spec passed under Node 22.

## Task 4: Final verification

- [x] Run API and web typecheck/build/unit; API schedule revision PostgreSQL integration; full schedule-calendar Playwright E2E.
- [x] Verify `git diff --check`, apply the additive Prisma migration to loopback PostgreSQL, and confirm `prisma migrate status` is up to date and schema diff empty.
- [x] Reported all verification and runtime caveats in delivery response; no commit created because none was requested.
