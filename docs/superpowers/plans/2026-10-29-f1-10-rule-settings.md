# F1-10 — Versioned rule settings implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let workspace managers configure validated planning rules and save each configuration as a new immutable `RuleSetVersion` with visible history.

**Architecture:** Add a `policies` bounded context that owns a single workspace `RuleSet` and append-only, tenant-scoped `RuleSetVersion` JSON snapshots. A pure domain policy normalizes and validates the typed snapshot and computes a deterministic SHA-256 checksum; the Prisma adapter writes the version, latest-version pointer, audit event, and outbox event in one transaction. A protected Next.js page reads the actual API and submits each save as a new version.

**Tech Stack:** Node.js 22, npm workspaces, NestJS, Prisma 6, PostgreSQL, Next.js App Router, TypeScript, Node test runner, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-29-f1-10-rule-settings-design.md`

## Global Constraints

- Keep changes on `feat/healthcare-mvp-foundation`; preserve existing F1-07/F1-08/F1-09 work and user edits.
- Use one `RuleSet` per workspace in this MVP; a save appends a numbered version and never updates/deletes old snapshots.
- Store `minimumRestMinutes` (0–4,320), `maximumWorkMinutesPerRolling7Days` (60–10,080), `maximumConsecutiveShiftDays` (1–14), weekend/night weights (0–100), and distinct profession/skill-code requirements.
- The API rejects unknown request fields and validates every value independently of client validation.
- Workspace access uses the existing central DB-backed guard: `schedule:read` for reads and `schedule:edit` for version creation.
- Every database access scopes by `organizationId`; workspace-owned RuleSet/version use a composite tenant foreign key.
- Existing mutable `RuleConfiguration` rows and consumers remain unchanged; no data conversion or deletion.
- A persistent UI notice states that user-entered values are policies and do not automatically guarantee legal/regulatory compliance; skill codes are not credential verification.
- Run migration and PostgreSQL integration checks against the configured local DB on port `55434`; preserve all user data.

## Review Focus

1. Attempts to update or delete a version must have no API route and historical snapshot/checksum must remain unchanged after later saves.
2. Concurrent saves must produce unique sequential versions by using the existing organization advisory transaction lock.
3. A different workspace ID or foreign RuleSet/version ID must not expose data; viewers can read but cannot save.
4. Snapshot canonicalization must make semantically equal qualification arrays hash identically and keep ordering deterministic.
5. Audit/outbox failure must roll back RuleSet creation/current-version movement and the inserted version together.
6. UI must not describe these values as legal guarantees or verified qualifications.

---

### Task 1: Typed rule policy, validation, and canonical checksum

**Files:**
- Create: `apps/api/src/modules/policies/domain/rule-set-policy.ts`
- Create: `apps/api/test/rule-set-domain.test.cjs`

**Interfaces:**
- `RuleSetSnapshot` contains hard limits, fairness weights, and a sorted array of `{ profession, skillCode }` requirements.
- `validateRuleSetSnapshot(input: unknown): RuleSetSnapshot` validates exact fields/ranges and returns normalized data.
- `canonicalRuleSetSnapshot(snapshot): string` emits stable JSON; `checksumRuleSetSnapshot(snapshot): string` returns SHA-256 hex.

- [ ] **Step 1: Write failing tests** for each minimum/maximum boundary, invalid types and unknown fields, malformed profession/skill code, duplicate qualifications, normalization, canonical ordering, and checksum stability/difference.
- [ ] **Step 2: Run** `npx --yes -p node@22 -c 'node --test apps/api/test/rule-set-domain.test.cjs'`; verify failures are caused by the absent policy.
- [ ] **Step 3: Implement** pure TypeScript validation/canonicalization with no NestJS, Prisma, HTTP, or filesystem imports.
- [ ] **Step 4: Run** the same focused test and `npm run build --workspace @nobet/api` under Node 22.

### Task 2: Additive versioned policy schema and migration

**Files:**
- Modify: `apps/api/prisma/schema.prisma`
- Create: `apps/api/prisma/migrations/20261029200000_rule_set_versions/migration.sql`
- Create: `apps/api/test/rule-set-migration.test.cjs`

**Interfaces:**
- `RuleSet`: UUID id, unique organizationId, latestVersion (0 until its first version), and timestamps; relation to its workspace and version rows.
- `RuleSetVersion`: UUID id, organizationId, ruleSetId, positive version, schemaVersion 1, SHA-256 checksum, JSON snapshot, createdBy, createdAt; unique `[ruleSetId, version]` and composite `[id, organizationId]`.
- The composite FK `[ruleSetId, organizationId] -> RuleSet[id, organizationId]` prevents cross-tenant links. Keep the existing `RuleConfiguration` model and relation untouched.

- [ ] **Step 1: Write failing migration-contract tests** for tables, indexes, positive version/checksum constraints, composite tenant FK, and absence of destructive SQL.
- [ ] **Step 2: Run** `npx --yes -p node@22 -c 'node --test apps/api/test/rule-set-migration.test.cjs'`; verify expected failures.
- [ ] **Step 3: Add** Prisma models and an additive SQL migration only. Add CHECK constraints for version > 0, schemaVersion = 1, and checksum format; never drop or rewrite legacy policy data.
- [ ] **Step 4: Run** Prisma validate and migration-contract test. Generate Prisma client.
- [ ] **Step 5: Apply with** `prisma migrate deploy`; verify migration status is current and `prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel apps/api/prisma/schema.prisma --exit-code` reports no drift.

### Task 3: Policies application/API, tenant RBAC, append-only history, and PostgreSQL tests

**Files:**
- Create: `apps/api/src/modules/policies/application/rule-set-persistence.port.ts`
- Create: `apps/api/src/modules/policies/application/rule-set.service.ts`
- Create: `apps/api/src/modules/policies/infrastructure/prisma-rule-set-persistence.ts`
- Create: `apps/api/src/modules/policies/presentation/rule-set.dto.ts`
- Create: `apps/api/src/modules/policies/presentation/rule-set.controller.ts`
- Create: `apps/api/src/modules/policies/policies.module.ts`
- Modify: `apps/api/src/app.module.ts`
- Create: `apps/api/test/rule-set-api-domain.test.cjs`
- Create: `apps/api/test/rule-set.integration.test.cjs`

**Interfaces:**
- `GET /workspaces/:workspaceId/rule-set` returns current version or null.
- `GET /workspaces/:workspaceId/rule-set/versions` returns versions newest-first, scoped to the workspace.
- `POST /workspaces/:workspaceId/rule-set/versions` validates and appends the next version; it never updates/deletes a prior version.
- Read routes use `schedule:read`; save uses `schedule:edit` through the central guard.

- [ ] **Step 1: Write failing API/domain tests** for strict DTO validation, permissions, no update/delete surface, and unknown fields.
- [ ] **Step 2: Run** `node --test apps/api/test/rule-set-api-domain.test.cjs` and confirm expected failures.
- [ ] **Step 3: Write PostgreSQL integration tests before adapter implementation** for initial version 1, sequential saves, old snapshot retention, checksum verification, viewer write denial, no membership/foreign workspace denial, foreign IDs not found, and same-tenant isolation.
- [ ] **Step 4: Implement** application port/service and controller with the DTO policy; derive actor only from `CurrentActor` and workspace access only from `@WorkspacePermission`.
- [ ] **Step 5: Implement** Prisma persistence using the org advisory transaction lock, tenant-scoped queries, one RuleSet per organization, atomic version/pointer/audit/outbox writes, and no personal details in event payloads.
- [ ] **Step 6: Add rollback integration test** by injecting audit/outbox failure, then assert no RuleSet or version was persisted and existing versions remain unchanged.
- [ ] **Step 7: Run** API build, focused domain/API/migration tests, and the complete PostgreSQL integration suite.

### Task 4: Protected rules screen, request allowlist, and web unit tests

**Files:**
- Modify: `apps/web/src/server/request-security.ts`
- Modify: `apps/web/src/server/request-security.test.ts`
- Modify: `apps/web/app/(protected)/app/layout.tsx`
- Create: `apps/web/app/(protected)/app/kurallar/page.tsx`
- Create: `apps/web/src/components/policies/rule-settings.tsx`
- Create: `apps/web/src/components/policies/rule-settings-types.ts`
- Create: `apps/web/src/components/policies/rule-settings-types.test.ts`
- Modify: `apps/web/package.json`

**Interfaces:**
- Same-origin API paths allow only the two workspace GET routes and the versions POST route with strict UUID workspace segments.
- The screen displays current version, timestamp, rule values, and previous versions. Saving current form values appends a new version.
- Owners/schedulers get editable controls; viewers get an explicit read-only state.
- Hour-based inputs convert to integer minutes; skill requirements have add/remove controls and reuse the API profession/skill code contract.
- Loading, API error/retry, empty form/history, and mutation error/saving states use existing conventions.

- [ ] **Step 1: Write failing web unit tests** for minute conversion, boundary feedback, canonical display, version history, skill code normalization, and persistent legal/qualification disclaimer wording.
- [ ] **Step 2: Extend request-security tests** for accepted GET current/history and POST versions, while rejecting extra segments, malformed IDs, other methods, and arbitrary nested paths.
- [ ] **Step 3: Run focused unit tests** and confirm failures before implementation.
- [ ] **Step 4: Implement** API types/helpers, allowlist, protected page, and responsive form/history UI using only real production API data.
- [ ] **Step 5: Add** navigation link `Kural ayarları`; preserve the existing shift planning and legacy dashboard rule count behavior.
- [ ] **Step 6: Run** web typecheck/build/unit suite and API proxy security tests.

### Task 5: Playwright coverage, full verification, and review

**Files:**
- Create: `apps/web/test/e2e/rule-settings.spec.ts`
- Modify: `apps/web/test/e2e/mock-api.ts`
- Create: `.superpowers/sdd/2026-10-29-f1-10-rule-settings/verify.sh`
- Modify: `.superpowers/sdd/2026-10-29-f1-10-rule-settings/progress.md`

- [ ] **Step 1: Add failing E2E scenarios** for manager saving version one, editing values and saving version two while version one remains in history, viewer read-only controls, disclaimer visibility, and foreign same-label workspace isolation.
- [ ] **Step 2: Run focused Playwright tests** and confirm failure against missing mocks/routes.
- [ ] **Step 3: Add isolated versioned test-only mock API state** and make focused E2E pass; production continues to call real API only.
- [ ] **Step 4: Run full verification under Node 22**: root architecture/type/build/unit/web/E2E checks; API PostgreSQL integrations; Prisma validate/status/diff on port 55434; `git diff --check`; destructive-migration scan.
- [ ] **Step 5: Self-review** migration additive safety, no legacy data rewrite, checksum/order stability, concurrency, all tenant predicates, guard permissions, immutable history, audit/outbox transaction, UI legal disclaimer, and unrelated working-tree preservation; record exact results.
- [ ] **Step 6: Report** changed files, command results, and limitations. Do not commit, stage unrelated files, or claim an unverified result.
