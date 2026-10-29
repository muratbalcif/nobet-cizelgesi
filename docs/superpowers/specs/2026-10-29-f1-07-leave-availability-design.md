# F1-07 — Leave and Availability Management Design

**Status:** Approved and implemented  
**Date:** 2026-10-29

## Goal

Let a workspace owner or scheduler manage staff leave requests and availability records, review leave status, detect conflicting periods, and provide a tenant-scoped, bounded solver input read model. Present the records in a responsive calendar-oriented web page.

## Product and architecture decisions

- Keep leave requests and availability as separate concepts and persistence models.
- Extend the existing `LeaveRequest` with a non-medical leave category, status-change metadata, timestamps, and audit/outbox events. Categories are `ANNUAL`, `PERSONAL`, `UNPAID`, and `OTHER`; do not collect diagnoses or free-text reasons.
- Creating a leave always creates `REQUESTED`. A workspace owner/scheduler can approve or reject it through a separate action. Only `APPROVED` leave is a hard solver constraint.
- Add `Availability` records with `UNAVAILABLE` and `PREFERENCE` kinds. Unavailable periods are hard solver constraints. Preferences use a validated code and integer weight from 1 to 5; they are soft objectives. No free-text preference/reason is stored.
- Periods are UTC instants with inclusive start and exclusive end (`startsAt < endsAt`). A request must refer to an active employee in the same workspace. Cross-workspace staff IDs fail closed.
- Reject overlapping non-rejected leave requests for the same employee and overlapping records of the same availability kind/code where ambiguity would duplicate a constraint. Leave and availability may overlap; solver input deduplicates hard blocks by employee/period without exposing leave categories.
- All writes are workspace-scoped, require `staff:manage`, validate DTOs, and persist audit/outbox entries in the same database transaction. Reads and the solver data endpoint require `schedule:read`. The caller's DB membership is the authority; IDs in bodies never set tenant scope.
- The solver read endpoint accepts a bounded interval and returns active employee IDs, approved leave blocks, unavailable periods, and preferences under a versioned, minimal response. It does not claim to run a solver; no solver module/worker exists in this branch yet.
- Availability UI shows a month calendar with leave status and unavailability/preference indicators, lets an authorized manager create leave/availability records and approve/reject requests, and never displays records from another workspace.
- No separate department scope or cross-workspace linkage is introduced. This preserves ADR-008 tenant isolation and ADR-009's rule that matching unit labels do not confer shared availability.

## API shape

- `GET /workspaces/:workspaceId/leave-requests?from&to&employeeId&status`
- `POST /workspaces/:workspaceId/leave-requests`
- `PATCH /workspaces/:workspaceId/leave-requests/:leaveRequestId/decision` with `APPROVED | REJECTED`
- `GET /workspaces/:workspaceId/availability?from&to&employeeId&kind`
- `POST /workspaces/:workspaceId/availability`
- `DELETE /workspaces/:workspaceId/availability/:availabilityId`
- `GET /workspaces/:workspaceId/availability/solver-input?from&to`

Date filters require valid ISO instants and a range no longer than 93 days. Empty or inverted ranges are rejected. Create and status endpoints return safe DTOs without employee names beyond same-tenant UI read needs; solver input contains IDs only.

## Persistence and migration

- Add an `AvailabilityKind` enum and an `Availability` model with organization/employee composite relation, period, preference code/weight, and timestamps. Leave optional fields null by kind and validated by application code.
- Add `LeaveType`, and extend `LeaveRequest` with category and timestamps plus optional decision actor/time fields. Existing leave rows migrate to `OTHER`; existing statuses and dates remain unchanged.
- Migration is additive and backfills a required leave type without deleting data. New indexes cover organization + period and employee + period.

## Web behavior

- Add `/app/izinler` calendar page integrated with the selected workspace/session.
- Fetch only through same-origin `webApi`; use existing error/empty/loading UI states.
- Month navigation requests a bounded month range. Calendar cells summarize records and a side/list view provides full dates, status, and authorized actions.
- Creation forms validate before submit and display API conflict/validation codes in Turkish. Viewers are read-only.

## Verification

- Domain unit tests: interval validity/overlap, conflict policy, preference weights and solver-input normalization.
- API integration tests on the configured loopback PostgreSQL: create/list/decision CRUD; overlap conflict; active employee and tenant checks; viewer mutation denied; audit/outbox transaction behavior; bounded solver input includes approved leaves and unavailable periods but not pending/rejected leave as hard blocks.
- Web unit tests for calendar/date helpers and API conflict states.
- Playwright E2E against the mock API: selected workspace calendar loads; manager creates and reviews a leave and records unavailable days; viewer sees read-only UI; errors render safely.
- Run API typecheck/build/unit/integration plus web typecheck/build/unit/E2E using Node 22. Validate Prisma migration and schema drift without resetting or deleting existing database data.

## Out of scope

- Employee self-service accounts or direct requests from staff users.
- Medical reasons or diagnoses, cross-tenant availability lookup, facility linking, external temporary staff, schedule generation, or automated solver execution.
- Changing published schedule revisions when availability changes; scheduling/revision flows are not implemented yet.
