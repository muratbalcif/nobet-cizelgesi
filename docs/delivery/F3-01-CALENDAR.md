# F3-01 — Nöbet çizelgesi ana ekranı

Status: implemented and locally verified on `feat/healthcare-mvp-foundation` (2026-10-29). GitHub Actions was not run for the local commits.

## Behavior and trust boundary

- `GET /v1/workspaces/{workspaceId}/schedules/calendar?year=YYYY&month=MM` is a read-only `schedule:read` projection. The Next.js same-origin proxy forwards only this GET path for a valid workspace UUID.
- Each schedule contributes its newest revision if that revision's date range intersects the requested month. If the newest revision does not intersect, an older published revision is not substituted.
- Shift days use the workspace IANA timezone. The projection exposes only assigned local employee names, profession, skills, department label and assignment source.
- A solver result is used only when V1 schema, job/tenant/schedule/revision/snapshot hash/RuleSetVersion identity and independent-validator attestation match. Otherwise persisted revision assignments remain the view.
- External source-unit personal records are never queried. Uncertain cross-unit staffing is shown as `UNVERIFIED_EXTERNAL`.
- Published schedules are not mutated. No Prisma schema or migration was needed.
- Weekly view requests every calendar month intersecting its seven visible dates, so week navigation across month boundaries does not hide neighboring shifts. The calendar grid exposes row/column semantics and supports roving keyboard focus with arrow keys and Home/End.

## Verification

- Node.js `v22.23.4`: root `npm run check` passed after review fixes, including architecture boundary scan (117 files), API/web typecheck and build, API unit `129/129`, web unit `56/56`, and Playwright E2E `19/19`. Calendar E2E verifies October/November boundary data, grid row semantics, arrow-key focus, tenant isolation and the 360px layout.
- API PostgreSQL integration suite: `35/35` passed with local Redis and the Python solver, against disposable database `f301_calendar_test_20261029` on port `55434`. This included F3 calendar tenant access, newest revision, verified solver projection/fallback, published immutability, plus existing worker scenarios (synthetic 20/50 staff).
- Focused calendar tests are included in the totals: API domain `5/5`, calendar API integration `1/1`, web calendar helpers `4/4`, request proxy/security `11/11`, and calendar Playwright `3/3`.
- `docs/api/scheduling-openapi.yaml` passes Redocly validation with one existing advisory warning: the proprietary license metadata has no URL. The spec itself is valid.
- No Prisma migration was required. The existing `nobet` database and its records were not used for integration testing.

The local checks do not prove remote GitHub CI or branch-protection status.

## F3-02 — Responsive calendar and personnel matrix

Status: implemented and locally verified on `feat/healthcare-mvp-foundation` (2026-10-29). No Prisma schema or migration change was needed.

- At `md` and wider, the existing month/week calendar remains available and the new personnel matrix displays one row per active workspace employee and one column per actual day of the selected month. Its table has semantic row/column headers, a keyboard-focusable bounded horizontal-scroll region, and does not widen the page at tablet width. Month/week cards identify day/night period in text even if the shift name is generic.
- Below `md`, month/week views present one selected day at a time with a labelled date picker and previous/next-day buttons. Matrix mode becomes a daily personnel list with its own selected-date picker and previous/next-day controls, including an explicit “Atama yok” for staff without a shift on the selected day.
- Weekend, workspace-configured holiday, night shift and unverified-external markers use visible text and contrast-safe colors. Holiday labels are from active holidays configured for the workspace; this UI does not claim a national holiday catalogue. Tooltip titles supplement readable text.
- Personnel are taken only from the calendar response's active, minimal workspace roster. Temporary staffing remains marked only when the schedule API explicitly includes `UNVERIFIED_EXTERNAL`; the UI does not infer a person-to-request link or expose a source unit's records. The calendar is read-only and published revisions remain unchanged.

Verification on Node.js 22:

- `npm run check`: passed after final review fixes; architecture boundary scan (119 TypeScript files), API and web typecheck/build, API unit tests (129/129), web unit tests (59/59), and Playwright E2E (22/22).
- Focused responsive Playwright cases: 4/4 passed (desktop matrix/markers, 360px mobile daily and personnel list, tablet internal scrolling, tenant switching without page overflow).
- PostgreSQL calendar integration: 1/1 passed on disposable `f302_calendar_test_20261029` using port `55434`; verifies workspace scoping, latest revision projection and solver verification behavior. Existing `nobet` data was not used or removed.
- `git diff --check` passed. No migration was generated. GitHub Actions and remote branch protection were not run or verified.
