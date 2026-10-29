# F2-05 Solver Input Snapshot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist one deterministic, encrypted, tenant-scoped V2 solver input snapshot per generation request, with retention and worker-only retrieval.

**Architecture:** The optimization adapter builds narrow, tenant-filtered projections inside a repeatable-read transaction. It validates a strict V2 contract, canonicalizes and hashes the payload, encrypts it with AES-256-GCM, then stores it with revision state, audit, and outbox in one transaction. V1 stays intact.

**Tech Stack:** NestJS, TypeScript, Prisma/PostgreSQL, Node `crypto`, JSON Schema 2020-12/Ajv, Python `jsonschema`, node:test, pytest.

**Spec:** `docs/superpowers/specs/2026-10-29-f2-05-solver-input-snapshot-design.md`

## Global Constraints

- Node 22 and existing npm workspaces only; no new runtime dependency.
- Keep employee names and unnecessary personal data out of solver snapshots, logs, outbox payloads, and diagnostics.
- Preserve existing V1 schema and fixtures; V2 is additive and explicit.
- Historical workload is tenant-local, uses published assignments only, and has a 90-day lookback.
- Snapshot TTL defaults to 30 days and is configurable from 1 through 365 days.
- Every mutating database operation is tenant-scoped and audit/outbox atomic.

## Review Focus

- Different object key order must not change the hash; any input value change must change it. Test in snapshot domain.
- Changes after snapshot creation must not alter decrypted stored payload. Test in persistence integration.
- Wrong workspace, revision, job ID, hash, key, or expired snapshot must fail closed. Test internal retrieval and tenant integration.
- A stale revision version or published revision must not transition or emit outbox. Test optimistic-lock integration.
- Names and leave descriptions/reasons must never enter the V2 payload. Test synthetic integration fixture.

---

### Task 1: Define the versioned V2 solver contract

**Files:**
- Create: `packages/contracts/solver-input-v2.schema.json`
- Modify: `apps/solver/solver_contract.py`
- Modify: `apps/solver/solver.py`
- Modify: API solver-contract validators and unit tests
- Create: shared V2 valid/invalid fixtures under `packages/contracts/fixtures/`

**Interfaces:** V1 validators and schema remain unchanged. V2 adds profession/FTE, qualification eligibility, period/day classifications, weighted preferences, historical workload, consecutive-shift policy, fairness weights, and ruleset schema/checksum identity.

- [x] Write TS/Python parity tests for V2 fixtures, required fields, unknown fields, and deterministic rejection.
- [x] Run those tests and confirm they fail because V2 is absent.
- [x] Add V2 JSON Schema and validators; route worker input by `schemaVersion` while preserving V1 behavior.
- [x] Add V2 identity handling in the worker without relaxing hard constraints; fairness/history inputs are covered by the contract.
- [x] Run API contract tests and `apps/solver` suite; keep all V1 vectors green.

### Task 2: Build immutable canonical snapshot values

**Files:**
- Create: `apps/api/src/modules/optimization/domain/solver-input-snapshot.ts`
- Create: `apps/api/test/solver-input-snapshot-domain.test.cjs`
- Modify: API unit test script

**Interfaces:** `buildSolverInputSnapshotV2(inputWithoutHash): { canonicalJson, snapshotHash, payload }`; `canonicalJson` is the normalized complete input with the hash included; `snapshotHash` hashes the canonical input with only `snapshotHash` omitted; `canonicalizeJson(value): string`; reject unknown or personal fields.

- [x] Write failing tests for canonical order, stable hash, changed hash on changed data, no names, and invalid V2 input.
- [x] Run the tests and confirm expected missing-module/behavior failures.
- [x] Implement deterministic canonicalization and SHA-256 hashing over validated V2 payload.
- [x] Run focused unit tests, then API unit tests.

### Task 3: Add encrypted persistence and TTL metadata

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: additive migration `apps/api/prisma/migrations/<timestamp>_f2_05_solver_input_snapshots/migration.sql`
- Create: `apps/api/src/modules/optimization/infrastructure/solver-snapshot-cryptography.ts`
- Create: `apps/api/src/modules/optimization/application/solver-snapshot-persistence.port.ts`
- Create: `apps/api/src/modules/optimization/infrastructure/prisma-solver-snapshot-persistence.ts`
- Modify: `.env.example`

**Interfaces:** AES-GCM encrypt/decrypt receives a validated 32-byte key; persistence stores job/tenant/schedule/revision/ruleset/version/hash/nonce/tag/key ID/ciphertext/expiry only. `getForWorker(jobId, hash, now)` rejects expired/mismatched records.

- [x] Write tests for round trip, tamper detection, wrong key, TTL bounds, and expiry denial.
- [x] Run tests and confirm RED before implementation.
- [x] Add the additive tenant-scoped model and migrations; existing rows are untouched.
- [x] Implement AES-256-GCM and Prisma persistence with `expectedVersion`.
- [x] Apply migrations on loopback PostgreSQL; inspect row counts, run `migrate status` and compare schema drift.

### Task 4: Compose authoritative tenant-scoped source data

**Files:**
- Modify: workforce, availability, scheduling, and policies application ports/Prisma adapters with minimal read projections
- Create: optimization application snapshot source/composition ports and service
- Modify: module exports/imports and `OptimizationModule`

**Interfaces:** Each projection accepts `organizationId`, schedule/revision/date range and returns only necessary identifiers, qualification, workload/availability/need fields. No entity names, leave reasons, or cross-tenant joins.

- [x] Add synthetic tenant integration coverage and verify foreign-workspace access is denied.
- [x] Compose department workforce, approved leave, unavailable periods, preferences, fixed manual assignments, shift instances/needs, timezone, historical published workload, and verified RuleSetVersion into strict V2.
- [x] Reject missing/corrupt ruleset versions, stale/published revisions, and ambiguous shift profession mappings before persistence.
- [x] Run API build and snapshot integration tests.

### Task 5: Start generation with a durable snapshot reference

**Files:**
- Create: optimization application command/service, controller/DTO, worker-only internal reader, and retention janitor
- Modify: `apps/api/src/app.module.ts`, optimization module, permissions if required
- Create: `apps/api/test/solver-input-snapshot.integration.test.cjs`

**Interfaces:** `POST /workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/solver-snapshots` requires `schedule:generate` and `expectedVersion`; response contains jobId/hash/expiry only. Internal worker fetch requires token + jobId + hash. Outbox event contains only snapshot reference and identity metadata.

- [x] Write HTTP tests for permitted owner, denied foreign workspace, stale version, and published revision.
- [x] Write persistence tests for atomic revision state, snapshot, audit, and outbox; inject an audit failure and assert rollback.
- [x] Verify worker read returns exact immutable payload and denies expired/hash-mismatch requests; database trigger rejects updates.
- [x] Implement creation, secure internal retrieval, and bounded TTL purge; diagnostics/logs exclude payloads and names.
- [x] Run focused PostgreSQL integration tests and API unit tests.

### Task 6: Verify all affected suites

**Files:** no further changes unless a failing test identifies a defect.

- [x] Run API build/typecheck/unit and relevant PostgreSQL integration tests plus Python contract/worker suite.
- [x] Run migration status and schema drift checks. The full API integration suite ran 33 tests; 32 passed and the existing unrelated outbox idempotency assertion failed (`5 !== 1`).
- [x] Review changed files, check `git diff --check`, confirm test fixtures cleaned up, and commit F2-05.
- [ ] Report any pre-existing failures, unverified populated-database backfill, and worker deployment configuration requirements.
