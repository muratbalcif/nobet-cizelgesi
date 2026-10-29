# F1-08 Shift Types and Staffing Needs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Create tenant-scoped day/night shift types, recurring staffing rules, workspace holiday dates, and a daily needs read model with responsive web UI.

**Architecture:** Add a scheduling bounded-context API using domain policy, application port/service, Prisma persistence, guarded controller and audit/outbox transactions. Store reusable rules and explicit workspace holiday dates; calculate daily needs on read and leave schedule revisions/actual solver runs for later work.

**Tech Stack:** Node 22, NestJS, Prisma/PostgreSQL, class-validator, Next.js App Router, React, Tailwind, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f1-08-shift-types-needs-design.md`

## Global Constraints

- Preserve `feat/healthcare-mvp-foundation`, ADR-001/002/003/004/005/008/009, existing F1-07 local changes, and the unrelated existing edit in `apps/web/test/e2e/auth-workspace.spec.ts`.
- Do not use request body/JWT for tenant authority; use central DB membership guard and tenant-filtered persistence.
- Do not drop/delete or rewrite existing data in the Prisma migration.
- Use `schedule:read` for GET and `schedule:edit` for mutations; audit/outbox shares each write transaction.
- Reject ranges over 93 days, invalid local dates, invalid times/durations/counts, unknown fields, and cross-tenant identifiers.
- Web requests go through the same-origin HttpOnly-session backend proxy with its explicit method/path allowlist.

## Review Focus

- Existing ShiftType rows have no period classification: migration keeps it nullable and shows legacy types as unclassified; test migration/model behavior.
- Weekday-specific need overrides may accidentally stack with generic rules: test exact precedence.
- Workspace holiday matches normal weekday/weekend rules: test holiday override and fallback behavior.
- Concurrent duplicate rules or holiday dates may race: enforce transaction serialization/unique constraints and test conflict response.
- Workspace ID may be valid but unauthorized and passed through the Next proxy: test backend RBAC and proxy only forwards the intended methods/paths.

---

### Task 1: Scheduling domain and additive persistence schema

**Files:**
- Create `apps/api/src/modules/scheduling/domain/shift-plan-policy.ts`
- Modify `apps/api/prisma/schema.prisma`
- Create `apps/api/prisma/migrations/20261029170000_shift_needs/migration.sql`
- Create `apps/api/test/shift-plan-domain.test.cjs`
- Modify `apps/api/src/app.module.ts`

**Interfaces:**
- `ShiftPeriod = 'DAY' | 'NIGHT'`, `NeedDayType = 'WEEKDAY' | 'WEEKEND' | 'HOLIDAY'`.
- `validateShiftType({startMinute,durationMinutes})`, `validateNeedRule(rule)`, `dailyNeedRules(rules, holidays, from, to)`.
- `Organization` relates to `WorkspaceHoliday` and `ShiftNeedRule`; `ShiftType` adds nullable `period` and `active` and relates to rules.

- [ ] Write failing policy tests for exact 60/1440-minute boundaries, bad start/count/weekday/skill code, weekday-specific override, holiday precedence, and normal-day fallback.
- [ ] Build API and run `node --test apps/api/test/shift-plan-domain.test.cjs`; confirm expected missing policy export/failure.
- [ ] Implement pure policy functions and add Prisma enum/models/relations. Keep legacy ShiftType.period nullable and active default true. Add restrictive composite organization FK for need rule -> shift type; holidays unique by `(organizationId,date)`.
- [ ] Create additive SQL migration; inspect SQL for no DROP/DELETE/data rewrites. Generate Prisma Client and apply migration to loopback PostgreSQL (`localhost:55434`) without reset.
- [ ] Run API build and policy tests; inspect `prisma migrate status` and `prisma migrate diff --exit-code`.

### Task 2: Tenant-safe scheduling API and daily needs projection

**Files:**
- Create scheduling application port/service, Prisma persistence, DTO, controller and module under `apps/api/src/modules/scheduling/`
- Modify `apps/api/src/app.module.ts`
- Create `apps/api/test/shift-plan-api-domain.test.cjs` and `apps/api/test/shift-plan.integration.test.cjs`

**Interfaces:**
- `GET/POST/PATCH /workspaces/:workspaceId/shift-types`, `PATCH .../shift-types/:id/active`
- `GET/POST/PATCH /workspaces/:workspaceId/shift-needs/rules`, `PATCH .../shift-needs/rules/:id/active`
- `GET/POST/PATCH /workspaces/:workspaceId/holidays`, `PATCH .../holidays/:id/active`
- `GET /workspaces/:workspaceId/shift-plan/daily-needs?from=YYYY-MM-DD&to=YYYY-MM-DD`
- Daily rows contain `localDate`, `timezone`, shift type id/code/name/period/startMinute/durationMinutes, `requiredCount`, `profession`, `requiredSkillCode`, and source rule id.

- [ ] Write failing API DTO/policy tests for boundaries, role permissions, legacy type update, invalid IDs and date range.
- [ ] Write real PostgreSQL integration tests: owner/scheduler manage own types/rules/holidays; viewer cannot mutate; unauthorized workspace IDs return denied/not found; daily requirements distinguish weekdays/weekends/holidays and respect inactive configs; duplicate rule/holiday returns conflict; audit writer failure rolls back mutation.
- [ ] Build to verify tests fail for missing DTO/service/module/endpoints.
- [ ] Implement DTO validation, service/domain validation, tenant-scoped transaction persistence, advisory workspace lock for duplicate checks, audit/outbox append and deterministic daily rule projection. Keep update/deactivate tenant filtered; no delete.
- [ ] Build, run focused domain/API tests and full PostgreSQL integration tests; apply no destructive DB setup.

### Task 3: Web proxy, responsive shift planner and E2E

**Files:**
- Modify `apps/web/src/server/request-security.ts` and its tests
- Modify `apps/web/app/(protected)/app/layout.tsx`
- Create `apps/web/app/(protected)/app/vardiyalar/page.tsx`
- Create `apps/web/src/components/scheduling/shift-planner.tsx`, types/helpers and unit tests
- Modify `apps/web/test/e2e/mock-api.ts`
- Create `apps/web/test/e2e/shift-planner.spec.ts`

**Interfaces:**
- `workspaceApiPath` forwards only exact F1-08 GET/POST/PATCH paths, with UUID guards for resource routes.
- Active workspace `OWNER`/`SCHEDULER` may edit; `VIEWER` sees read-only configuration and daily need projection.
- Date range picker fetches real daily needs and config lists; no production mock fallback.

- [ ] Add failing proxy allowlist and pure date/category display tests; verify red.
- [ ] Add Playwright cases for creating a 12-hour night shift, weekday/weekend/holiday needs, daily projection, cross-tenant denied access and viewer read-only behavior.
- [ ] Add mock routes to exercise full UI states and verify failures before implementation.
- [ ] Implement allowlist, protected nav and Turkish responsive UI with loading/error/empty states, safe form validation and API error display.
- [ ] Run web typecheck, build, unit tests and focused Playwright E2E tests.

### Task 4: Full verification and review

**Files:**
- Update `.superpowers/sdd/2026-10-29-f1-08-shift-types-needs/progress.md`

- [ ] Run root `npm run check` under Node 22 (API/web typecheck/build/unit/E2E).
- [ ] Run all API PostgreSQL integration tests with `.env` and loopback port 55434.
- [ ] Verify migration status, Prisma schema drift, `git diff --check`, and migration has no destructive SQL.
- [ ] Perform a separate whole-change review; fix Critical/Important findings with a failing test first. Report any unverified items and existing user edits unchanged.
