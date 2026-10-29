# F1-10 — Rule settings design

## Intent

Give a workspace owner or scheduler a safe place to configure planning policies while keeping every saved configuration immutable and reviewable. The screen must make clear that configured values are local planning policies and do not automatically establish compliance with labor law or any healthcare regulation.

## Goals

- Configure minimum rest, maximum work, maximum consecutive shift days, weekend/night fairness weights, and required qualifications.
- Validate every configuration with a typed versioned contract; reject unrecognized fields and invalid ranges.
- Save every change as a new immutable, monotonically numbered `RuleSetVersion` with a deterministic checksum.
- Let authorized workspace members read the current version and history; only owners and schedulers can create versions.
- Preserve tenant isolation, transactionally audit/outbox each saved version, and leave existing `RuleConfiguration` records unchanged.
- Add a responsive Turkish web screen using real same-origin API calls, with load/error/empty/read-only states and tests.

## Non-goals

- Claiming universal legal compliance, providing legal defaults, or deciding which values a facility should choose.
- Implementing solver execution, assignment validation, or linking an existing `Schedule` or generation job to a version; those contracts are not present yet.
- Mutating, deleting, or converting existing `RuleConfiguration` data.
- Creating multiple named rule sets or sector/jurisdiction templates in this MVP.
- Treating fairness weights as a computed fairness score; the solver/score report is future work.

## Approaches considered

1. Keep the mutable `RuleConfiguration` JSON and add a screen around it. This has the smallest change but does not preserve history and conflicts with ADR-005's explicit immutability and schema-validation decisions.
2. Add a `policies` bounded context with a workspace-owned `RuleSet`, append-only `RuleSetVersion` snapshots, typed domain validation, and a history screen. This follows ADR-005 and keeps policies out of the scheduling persistence implementation. **Selected.**
3. Build jurisdiction-specific catalogs, multiple concurrent rule sets, publication workflow, and solver references in the same release. This is not supported by current domain contracts and would imply legal/solver behavior the application cannot verify.

## Rule version contract

Each version stores a schema version, sequential version number, SHA-256 checksum, creator, creation time, and a validated immutable snapshot with:

- `minimumRestMinutes` — allowed range 0–4,320.
- `maximumWorkMinutesPerRolling7Days` — allowed range 60–10,080; the UI labels the rolling seven-day window explicitly.
- `maximumConsecutiveShiftDays` — allowed range 1–14.
- `fairnessWeights.weekend` and `.night` — integer weights 0–100, with the UI explaining that larger values mean higher solver priority; they do not change hard limits.
- `requiredQualifications` — distinct pairs of profession (`DOCTOR`, `NURSE`, `MIDWIFE`, `TECHNICIAN`, `OTHER`) and a normalized skill code (1–64 characters matching the existing skill-code alphabet). These values express a required assignment qualification policy and are not credential verification.

An organization may have one MVP `RuleSet`, created with its first saved version. A save appends the next version; there is no update/delete API for versions. The prior version and its snapshot/checksum remain queryable. A deterministic serializer normalizes field/array order before hashing. Concurrent saves serialize under the existing organization advisory transaction lock.

The API will expose workspace-scoped read-current/read-history endpoints and one create-version command. DB constraints will enforce the workspace/RuleSet composite relationship, positive sequential version number, and checksum format. Application behavior and tests enforce append-only version semantics; no PostgreSQL trigger is added so workspace cascade lifecycle is not blocked.

## Architecture and authorization

- Add the `policies` bounded context with a pure domain policy, application persistence port/service, Prisma adapter, DTO/controller, and module.
- Controllers call application services only. Prisma lives in the infrastructure adapter.
- Every query/command scopes on `organizationId`; the central DB-membership guard applies `schedule:read` to reads and `schedule:edit` to saves.
- New version insertion, current-version pointer update, audit event, and outbox event share one PostgreSQL transaction.
- Audit/outbox payloads record rule set/version identifiers, checksum, and schema version, not personnel data.
- Add a new additive migration. Keep legacy `RuleConfiguration` rows and their existing dashboard behavior untouched.

## Web experience

- Add `/app/kurallar` and a protected navigation link.
- Present current version number, save timestamp, all configured values, and previous versions in a history list.
- Owners/schedulers can edit a draft form and save a new version. Viewers can inspect history but cannot submit changes.
- Start with an empty-state form rather than implying legal defaults. Validate client-side for usability and always repeat validation in the API.
- Show a persistent notice that user-entered values are planning policies and legal/regulatory compliance is not automatically guaranteed. Explain skill codes are requirements, not verified credentials.
- Use the existing API client and loading/error/empty state conventions. Do not use production mock data.

## Data safety

- Add tables/enums/constraints only; do not drop, rewrite, or delete existing data.
- No cross-workspace references or reads. RuleSet, version, and workspace relations use composite tenant keys.
- Versions are created only; corrections require a later version.
- Old `RuleConfiguration` remains in place to avoid an unreviewed data conversion and preserve existing consumers.

## Validation plan

- Domain tests cover boundary values, malformed and duplicate qualifications, weight bounds, canonical checksum stability, and immutability expectations.
- API tests cover DTO validation, DB-backed read/write permission, tenant IDOR, version sequencing, unchanged historical snapshots, audit/outbox atomicity, and transaction rollback.
- PostgreSQL migration-contract test checks additive tables/keys/indexes and absence of destructive SQL; apply migration on port 55434 and require zero schema drift.
- Web unit tests cover value normalization, display of legal-compliance disclaimer and history formatting.
- Playwright E2E covers owner/scheduler save creating a second version without mutating version one, viewer read-only behavior, and another workspace being denied access.
- Run Node 22 boundaries, API/web typecheck, build, unit tests, API PostgreSQL integration tests, Playwright, Prisma validate/status/diff, and `git diff --check`.

## Implementation choices left to the builder

- Exact Prisma field names and indexes, deterministic JSON serialization details, and specific user-facing validation messages.
- The UI may use hour inputs and convert to integer minutes for the API, provided exact limits remain unambiguous.
- Existing schedules are not implicitly assigned the latest version; a future scheduling revision contract must pin a `RuleSetVersion` explicitly.
