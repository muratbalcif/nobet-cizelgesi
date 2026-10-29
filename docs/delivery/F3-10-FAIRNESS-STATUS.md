# F3-10 Fairness and statistics — implementation status
Date: 2026-10-29 | Draft verification: code authored, build/tests not yet independently confirmed.

## Added
- Read-only scoped GET /v1/workspaces/:workspaceId/schedules/fairness?year=YYYY&month=M.
- Next.js browser page /workspaces/:workspaceId/fairness.
- Web proxy GET allowlist route /api/backend/workspaces/:workspaceId/schedules/fairness.
- Pure calculator and tests: assigned shifts, minutes, night/weekend/holiday, FTE proportional target, deviation and descriptive weighted score.
- PostgreSQL integration fixture for workspace isolation and calendar total reconciliation.
- Last 90-day history only from CURRENT published revisions, avoiding historical double counting across successive publish revisions.
- RuleSetVersion checksum verification and version metadata. Weekday/night/holiday policy weights mapped where available; default descriptive weights for other dimensions.
- Temporary staffing requests displayed as UNVERIFIED separate from actual verified assignments; do NOT count unlinked requests in roster totals.

## Accuracy and security notes
- Staff statistics use the same workspace-filtered calendar projection as roster and match its currently selected revision(s).
- This is NOT the solver's optimized fairness score. Workload difference is descriptive only and does not establish regulatory compliance.
- Only staff identified in actual shift assignments contribute to aggregates; external requests are NOT assignments.
- Preference satisfaction cannot be calculated from a verified assignment/preference join yet; the UI displays unavailable instead of fabricating a value.
- Personnel eligible denominator uses all ACTIVE workspace staff; historical load is a 90-day approximation, bounded by UTC start of selected month and the current published revision only.
- Night counts use ShiftType.period === NIGHT; weekend/holiday categorization uses the shift local start date. Overnight shift full duration is attributed to its start date (consistent with calendar).
- Fairness read is protected by schedule:read RBAC and Prisma tenant predicates. It performs no mutation or writes to published revisions; no audit of GET (sensitive reads should be covered by access telemetry).
- A selected draft revision can differ from current published revision. The API provides revisionRefs for transparency.

## Local test commands
```bash
git checkout feat/healthcare-mvp-foundation
git pull --ff-only
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
npm run test:unit --workspace @nobet/api
# Requires dedicated PostgreSQL test DB migrated to current schema:
npm run test:integration --workspace @nobet/api
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
```
Then log in at localhost:3001 and open /workspaces/<workspace-uuid>/fairness. Check 200 and empty state; create synthetic shifts and verify totals; check another tenant receives 403; verify 401 when logged out.

## Not yet verified
GitHub commits and tests were authored through connector tools; no local npm runtime or PostgreSQL connection was available for independent test execution. CI status must be checked and any TS/build/integration failures fixed before acceptance. No production release is claimed.
