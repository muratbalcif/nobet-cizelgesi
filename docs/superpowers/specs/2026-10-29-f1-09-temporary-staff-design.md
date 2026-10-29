# F1-09 — Temporary staff management design

## Intent

Let an authorized destination-unit manager record an emergency temporary cover person and a dated staffing request without looking up or importing private information from the source unit. Keep the record visibly distinct from home employees and make the limited verification state clear wherever it is shown.

## Goals

- Store a minimal `ExternalPerson` owned only by the receiving workspace.
- Store each `TemporaryStaffingRequest` separately, with a bounded date/time interval, a free-text source-unit label, reason, status, and per-request manual confirmation metadata.
- Use `UNVERIFIED_EXTERNAL` until a receiving manager manually confirms the record; manual confirmation must never be described as source-unit approval or cross-unit validation.
- Display temporary people and requests separately from home employees, with a prominent UNVERIFIED warning.
- Enforce the central DB-backed workspace membership guard for reads and writes; another workspace ID, identical institution/unit labels, or a guessed record ID must not reveal data.
- Write changes with audit/outbox records in the same transaction, preserving the existing Clean Architecture + DDD boundaries.
- Add a safe, additive Prisma migration and unit, PostgreSQL integration, and Playwright E2E coverage.

## Non-goals

- Linking workspaces, contacting the source unit, approving/releasing a person on behalf of the source, or sharing source staff/leave/schedule/qualification data.
- Adding an external person to `Assignment` or changing the schedule/solver contract. ADR-009's export labeling is supported when an assignment/export flow exists; this feature records requests and shows their status without claiming roster assignment.
- Verifying credentials, clinical skills, rest compliance, cross-unit conflicts, or global identity. These remain explicitly unverified.
- Deduplicating external people across tenants or automatically merging a record with a home `Employee`.

## Approaches

1. Create a new `ExternalPerson` for every request. This keeps each request independent but duplicates the same local person's details and increases data-entry burden.
2. Keep a minimal workspace-local `ExternalPerson` and attach separate dated requests to it. This allows local reuse while preserving per-request confirmation and never resolves identity outside the tenant. **Recommended implementation choice**, aligned with ADR-009's locally scoped identity and no silent cross-tenant deduplication.
3. Implement linked-unit release/accept flow now. This requires verified facility linkage and scoped collaboration grants that do not exist; it conflicts with ADR-009's MVP boundary and is deferred.

## Domain and persistence

- Add `ExternalPerson` with `id`, `organizationId`, minimally necessary display name, optional profession/skill labels supplied by the receiving manager, and timestamps. The composite tenant key ensures it belongs to its receiving workspace. No source workspace foreign key or source employee reference is stored.
- Add `TemporaryStaffingRequest` with destination `organizationId`, `externalPersonId`, source unit label, start/end instants, `status` (`UNVERIFIED_EXTERNAL`, `MANUALLY_CONFIRMED`, `CANCELLED`, `COMPLETED`), a required reason category, `requestedBy`, nullable `manuallyConfirmedBy`/`manuallyConfirmedAt`, and timestamps. It has a composite foreign key to the local `ExternalPerson`.
- Use half-open intervals `[startsAt, endsAt)`, require explicit timezone offsets in API timestamps, and reject invalid or non-positive intervals. No schema-level overlap guarantee is claimed across independent units.
- Confirmation is a receiving-workspace manager attestation for the recorded request only. API responses include a stable verification label/warning that states source approval and external conflict checks were not verified.
- Keep changes soft through explicit cancellation; do not hard-delete people/requests or mutate existing employee affiliation.

## API and authorization

- Add a `temporary-staffing` bounded context with domain validation, application port/use cases, Prisma adapter, and presentation controller.
- Provide tenant-scoped list/create and manual-confirm/cancel endpoints under `/workspaces/:workspaceId/temporary-staffing`.
- `schedule:read` permits read access; `schedule:edit` permits mutations, resolved by the existing DB-membership guard. Never derive access from request-body roles or source labels.
- Every persistence query includes `organizationId`; foreign IDs resolve as not found and foreign workspace IDs are denied by the central guard.
- Create/update/confirm/cancel and corresponding audit/outbox events share one database transaction. Audit payloads contain IDs, changed field names, and status transitions, not sensitive personal details.

## Web experience

- Add `/app/gecici-personel` and a protected navigation link.
- Show records in a separate list from `/app/personel`; display source-unit label, requested interval, status, and an unmistakable `UNVERIFIED` warning for requests without manual confirmation.
- Managers may enter a minimal external-person record, date/time interval, source-unit label, and reason; they may manually confirm or cancel a request. Viewers can read but cannot mutate.
- Explain in the UI that manual confirmation does not verify source approval, qualifications, rest, or conflicts against the source unit's schedule.
- Use existing API loading/error/empty states and same-origin allow-listed proxy. No production mock data.

## Security and data safety constraints

- Migration is additive only; preserve existing workspace, employee, schedule, leave, and audit data.
- Do not create any cross-tenant foreign keys, joins, or lookups.
- Do not deduplicate based on person name, hospital name, or unit label.
- Never state or imply global identity, source approval, skill, rest, or conflict validation.
- Do not add a person into a solver/assignment/export path until that path can carry the unverified status and warning safely.

## Validation plan

- Domain/API unit tests: interval and timezone validation; manual confirmation only changes the receiving request; warning/status wording remains `UNVERIFIED_EXTERNAL` until explicitly confirmed; status transition rules; unknown fields rejected.
- PostgreSQL/Nest integration tests: workspace scoping, IDOR and same-label isolation, viewer denial on writes, audit/outbox atomicity, interval validation, manual confirmation audit, soft cancellation, and absence of reads against source employees or source schedules.
- Playwright E2E: manager creates an external person/request, sees prominent unverified status, confirms it manually while the limitation remains visible, viewer gets a read-only view, and another workspace cannot access the record.
- Run Node 22 typecheck/build, unit and integration suites, full relevant E2E, Prisma migration status/drift, and `git diff --check`. Never reset, truncate, delete, or rewrite existing user data.

## Decisions left to the implementation

- Exact reason-category enum and validation copy.
- Whether external-person profession and skill labels are collected in this release. They must be explicitly marked as manager-entered and unverified if included.
- Exact list/filter controls and date/time input layout.
