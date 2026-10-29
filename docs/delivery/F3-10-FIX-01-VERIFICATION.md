# FIX-01 — Fairness correctness repair
Date: 2026-10-29 | status: CODED, LOCAL TEST EXECUTION REQUIRED.

## Scope and verified-through-code behavior
1. Calendar projection now includes per-schedule `rulesetVersionId`.
2. Rules are fetched by **referenced version IDs**, tenant-scoped; each referenced rule version has schema/checksum verification before use. The report exposes `byRevision[]` with its own rule version and weights. When multiple versions are present, the global `weights` field is null rather than presenting the latest policy as authoritative.
3. Current month's actual assignment roster drives metrics. Active staff plus inactive staff who appear in an assignment are included. Inactive assigned employees contribute to exact roster totals but are excluded from FTE targets and comparison scoring.
4. FTE targets for a schedule revision only include active positive-FTE staff in that schedule's department; other-department assigned staff remain visible but are not automatically eligible for that schedule's target. Global totals include all displayed staff and all selected shifts.
5. Assignment aggregation fails closed on repeated schedule/revision/shift identifiers, repeated employee assignments in one shift, or a shift referencing a missing employee. There is no silent dropping of unknown staff.
6. Preference satisfaction: each saved `Availability(kind=PREFERENCE)` record with code DAY/NIGHT/WEEKEND and overlapping interval is counted once. Satisfied means at least one assigned matching shift. With no recorded preferences, percentage is `null` (not 0%); a recorded preference with no matching shift is unsatisfied (0%). Codes outside the supported set are ignored and reported as a limitation.
7. Historical assignments are deduplicated by revision/shift/employee and limited to current published revisions for each schedule.
8. No migrations required; no writes to published revisions.

## Known business limitations
- This is descriptive reporting, not CP-SAT solver objective or medical labor-law certification.
- Current FTE and active status are used; historical staffing effective-date snapshots are not available.
- Weekend and holiday categories are determined from the **shift local start date** consistent with calendar; a split overnight classification is not modeled.
- Preference satisfaction is a record-based ratio, not an hours-weighted or quality-weighted score; a preference is satisfied when at least one assigned shift matches its time window and code.
- Multiple revisions can legitimately use different rule versions, so compare policy-weighted scores **within** a revision, not between revisions.
- External temporary requests remain UNVERIFIED and are not treated as actual assignments.

## Tests authored
- `apps/api/test/fairness-domain.test.cjs`: exact shift count/minutes/night/weekend/holiday, inactive staff, correct FTE denominator, duplicate shift, duplicate assignment, missing employee, recorded preferences, no preferences.
- `apps/api/test/fairness.integration.test.cjs`: tenant isolation and totals, two different RuleSetVersion checksums/weights, real PostgreSQL PREFERENCE rows, inactive roster assignment, fixture cleanup.

## Local acceptance commands
```bash
git checkout feat/healthcare-mvp-foundation
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
node --test apps/api/test/fairness-domain.test.cjs
# Only with dedicated migrated LOCAL TEST PostgreSQL:
DATABASE_URL='postgresql://...@127.0.0.1:55434/nobet_test?schema=public' node --test apps/api/test/fairness.integration.test.cjs
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
```
Confirm CI and browser view at /workspaces/<id>/fairness. Unverified until tests pass.

## Execution evidence
Source updates were committed via GitHub connector. This execution environment has Node.js v22.16.0, npm v10.9.2 but cannot resolve github.com, so the full repository cannot be cloned; no local PostgreSQL is attached. The authoring environment therefore did **not** successfully run the project's typecheck, build, unit/integration tests, or E2E. Do not label this FIX-01 accepted before maintainer verifies.
