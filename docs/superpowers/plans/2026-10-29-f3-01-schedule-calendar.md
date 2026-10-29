# F3-01 Nöbet Çizelgesi Ana Ekranı Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Birim yöneticisinin seçili ay ve haftanın kendi workspace’ine ait nöbetlerini, dolulukları ve revision durumlarını gerçek API verisiyle görebilmesi.

**Architecture:** Scheduling modülünde `schedule:read` guard’lı salt-okunur takvim projeksiyonu, `webApi` same-origin proxy’si üzerinden Next.js’e bağlanır. Her schedule için en yeni ve seçili ayla kesişen revision gösterilir; solver atamaları yalnızca job/revision kimliği ve bağımsız doğrulama kanıtı eşleşirse kullanılır. Mevcut revision, assignment veya published state değiştirilmez.

**Tech Stack:** NestJS, Prisma/PostgreSQL, `class-validator`, Next.js App Router, TypeScript, Tailwind, Node test runner ve Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f3-01-schedule-calendar-design.md`

## Global Constraints

- Çalışma dalı `feat/healthcare-mvp-foundation`; branch/ADR kararları korunacak.
- Tenant/rol yetkisi merkezi workspace permission guard ile DB üyeliğinden doğrulanacak.
- Published revision kayıtları salt-okunur kalacak; bu ekran mutasyon endpoint’i çağırmayacak.
- Solver assignments yalnızca kimlik/hash eşleşmesi ve `independentValidation.valid === true` olduğunda yansıtılacak.
- Cross-unit geçici personel verisi sorgulanmayacak; doğrulanamayan kapsam `UNVERIFIED_EXTERNAL` olarak etiketlenecek.
- Prisma migration yok; sentetik test personeli kullanılacak.

## Review Focus

- **Workspace takvim IDOR** — başka workspace ID ile endpoint 403/404 döndürmeli; integration ve E2E testlerinde doğrula.
- **Sonuç kimliği/checksum uyuşmazlığı** — hatalı solver assignments takvime girmemeli; API domain testinde job, tenant, revision, snapshot hash ve validator attestation varyantlarını reddet.
- **DST/overnight ve ay sınırı** — Europe/Istanbul dışındaki DST saat dilimleri dahil nöbet başlangıç günü workspace saat diliminde hesaplanmalı; API ve web tarih testlerinde doğrula.
- **Çoklu revision** — seçilen ayla kesişen en yüksek revisionNumber gösterilmeli; en yeni revision ayla kesişmiyorsa eski yayımlanmış revision takvimde onun yerine kullanılmamalı; unit/API integration testinde sabitle.
- **Eksik kadro ve dış personel** — boş kadro uyarısı sayısal farkla gösterilmeli, doğrulanmamış dış personel verified gibi işaretlenmemeli; unit/E2E testinde doğrula.

---

### Task 1: Workspace-scoped API calendar projection

**Files:**
- Create: `apps/api/src/modules/scheduling/domain/schedule-calendar.ts`
- Create: `apps/api/src/modules/scheduling/application/schedule-calendar-query.port.ts`
- Create: `apps/api/src/modules/scheduling/application/schedule-calendar.service.ts`
- Create: `apps/api/src/modules/scheduling/presentation/schedule-calendar.dto.ts`
- Create: `apps/api/src/modules/scheduling/presentation/schedule-calendar.controller.ts`
- Create: `apps/api/src/modules/scheduling/infrastructure/prisma-schedule-calendar-query.ts`
- Modify: `apps/api/src/modules/scheduling/scheduling.module.ts`
- Test: `apps/api/test/schedule-calendar-domain.test.cjs`
- Test: `apps/api/test/schedule-calendar.integration.test.cjs`

**Interfaces:**
- Request: `GET /v1/workspaces/:workspaceId/schedules/calendar?year=YYYY&month=MM`.
- Response: `{ workspaceId, timezone, year, month, items }`; each item has localDate, shift/schedule/revision IDs and names, revisionNumber/status, startsAt/endsAt, shift type, requiredCount, assignments (`employeeId`, `fullName`, `profession`, `source`, verification status), assignedCount, openCount and warning codes.
- Query DTO enforces integer year `2000..2100` and month `1..12`; endpoint uses `@WorkspacePermission('schedule:read')`.
- `ScheduleCalendarQuery.list(organizationId: string, year: number, month: number)` uses current workspace timezone; response limits employee data to assignments needed for this calendar.

- [x] **Step 1: Write failing domain tests** for timezone-local date, UTC month search bounds, overnight/month-end placement, DST, and verified solver assignment projection with matching/mismatching identity/hash/attestation.
- [x] **Step 2: Run domain tests and verify expected failures** because `schedule-calendar` domain exports do not exist.
- [x] **Step 3: Implement calendar domain projection helpers** in `schedule-calendar.ts`; accept only V1 `OPTIMAL`/`FEASIBLE`, exact job/tenant/schedule/revision/hash equality and independent validator attestation.
- [x] **Step 4: Run domain tests and verify pass.**
- [x] **Step 5: Write failing API integration tests** for workspace-scoped read, cross-workspace denial, newest revision selection, date overlap, assignment display, and immutability. Use synthetic fixtures.
- [x] **Step 6: Run the integration test and verify expected failures** because route/query is not registered yet (the static path initially matched the dynamic `:scheduleId` route and returned 400).
- [x] **Step 7: Implement query port, service, validated query DTO, controller and Prisma projection.** Use workspace-zone localDate, monthly overlap, highest revisionNumber per schedule, persisted assignments as fallback, and latest job result only through the verified domain helper. Register providers/controller in `SchedulingModule`.
- [x] **Step 8: Run the API domain + integration tests and verify pass** on a disposable PostgreSQL database.
- [x] **Step 9: Commit the backend projection.**

### Task 2: Calendar view/filter domain types and unit tests

**Files:**
- Create: `apps/web/src/components/scheduling/schedule-calendar-types.ts`
- Create: `apps/web/src/components/scheduling/schedule-calendar-types.test.ts`

**Interfaces:**
- `ScheduleCalendarResponse` matches Task 1 response contract.
- Export `calendarMonthDates(year, month, timeZone)`, `calendarWeekDates(date)`, `filterCalendarItems(items, employeeId, shiftTypeId)`, `groupCalendarItemsByLocalDate(items)` and Turkish revision/verification status label helpers.

- [x] **Step 1: Write failing unit tests** for six-row Monday-first month grid, week navigation, timezone display, both filters together, empty days, and `UNVERIFIED_EXTERNAL` status label.
- [x] **Step 2: Run the targeted web unit test and verify missing-export failures.**
- [x] **Step 3: Implement typed response and pure calendar/date/filter helpers.**
- [x] **Step 4: Run the targeted test and verify pass.**
- [x] **Step 5: Commit the calendar types and helpers.**

### Task 3: Secure same-origin proxy for calendar GET

**Files:**
- Modify: `apps/web/src/server/request-security.ts`
- Modify: `apps/web/src/server/request-security.test.ts`

- [x] **Step 1: Write failing proxy tests** allowing only valid workspace UUID + `schedules/calendar` + GET and rejecting POST, other methods, malformed UUIDs and adjacent unlisted routes.
- [x] **Step 2: Run targeted request-security tests and verify expected failures.**
- [x] **Step 3: Add the single GET route to `workspaceApiPath`; leave auth/session refresh and header filtering unchanged.**
- [x] **Step 4: Run targeted request-security tests and verify pass.**
- [x] **Step 5: Commit proxy allowlist and tests.**

### Task 4: Responsive calendar page and navigation

**Files:**
- Create: `apps/web/src/components/scheduling/schedule-calendar.tsx`
- Create: `apps/web/app/(protected)/app/cizelge/page.tsx`
- Modify: `apps/web/app/(protected)/app/layout.tsx`
- Test: `apps/web/test/e2e/mock-api.ts`
- Test: `apps/web/test/e2e/schedule-calendar.spec.ts`

**Interfaces:**
- Page resolves active workspace and role from `SessionProvider`; renders `ScheduleCalendar` with workspace ID/timezone and read-only capability.
- Component GETs `/workspaces/${workspaceId}/schedules/calendar?year=${year}&month=${month}` through `webApi`; filters loaded month in the client; aborts obsolete workspace/month requests.

- [x] **Step 1: Extend mock API with deterministic synthetic calendar fixture** containing multiple revision statuses, shifts on different days, a capacity gap, a temporary unverified warning and two isolated workspaces.
- [x] **Step 2: Write failing Playwright tests** for real app route flow: month/year selection, month/week toggle, employee and shift filtering, revision and gap badges, `UNVERIFIED_EXTERNAL` warning, empty/error/loading/retry, narrow viewport and foreign workspace isolation.
- [x] **Step 3: Run the focused Playwright spec and verify expected failures** because route and screen are absent.
- [x] **Step 4: Implement responsive read-only calendar UI** with previous/next and month/year controls, monthly/weekly grids, accessible filter labels, daily shift cards, open-seat warning, status badges, loading/empty/error states and prominent unverified warning.
- [x] **Step 5: Run the focused Playwright spec and verify pass.**
- [x] **Step 6: Commit the calendar page and E2E coverage.**

### Task 5: Full verification and handoff

**Files:**
- Review: `apps/api/src/modules/scheduling/**`, `apps/web/src/components/scheduling/**`, `apps/web/app/(protected)/app/**`, `apps/web/src/server/request-security.ts`, `apps/web/test/e2e/schedule-calendar.spec.ts`, `apps/api/test/schedule-calendar*.test.cjs`
- Update: `docs/api/scheduling-openapi.yaml`
- Update: `docs/delivery/F2-SOLVER-STATUS.md` or add F3-01 status note only after evidence exists.

- [x] **Step 1: Document the read-only calendar GET contract** including scoped parameters and response schema in OpenAPI.
- [x] **Step 2: Run formatting, API/web typecheck, boundary check, API/web unit tests, focused E2E and API integration tests** against isolated dependencies and record outputs. (No repository formatter is configured.)
- [x] **Step 3: Run repository build/check and complete web E2E suite; fix regressions and repeat.**
- [x] **Step 4: Run `git diff --check`, verify no migration or unsafe assignment writes were introduced, and confirm branch/working tree.**
- [x] **Step 5: Commit verification/docs updates and report exact test results and any blocked checks.**

#### Review follow-up

- [x] Fetch all API months intersecting a weekly view so adjacent-month days show their shifts.
- [x] Add calendar grid row/column semantics and keyboard navigation; verify both with Playwright.
- [x] Re-run `npm run check` under Node 22 after review fixes.
