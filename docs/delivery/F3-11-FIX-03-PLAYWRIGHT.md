# FIX-03 — Published roster Playwright proxy/download tests

Status: implemented in feature branch; NOT independently executed / CI-verified.

## Test artifacts
- `apps/web/test/e2e/published-export-security.spec.ts`: four Playwright scenarios
- `apps/web/test/e2e/mock-api.ts`: synthetic published roster read/PDF/XLSX responses, with explicit OWNER, SCHEDULER, VIEWER fixture access and foreign-workspace rejection
- Reuses existing Next.js proxy, cookie session, and Playwright dev servers on loopback ports 3100/3101.

## Verified by assertions (once tests run)
1. OWNER with a browser login session receives 200 published JSON, downloads PDF and XLSX through Next.js authenticated proxy.
2. Published `revisionId` and number match calendar fixture and downloaded filename.
3. PDF Content-Type application/pdf, first bytes %PDF-; XLSX MIME application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, first bytes PK\\x03\\x04.
4. Cache-Control no-store and X-Content-Type-Options nosniff on successful PDF response.
5. SCHEDULER has published read/export permission; VIEWER can read but gets 403 on PDF and XLSX.
6. An OWNER's foreign schedule/revision under another OWNER workspace returns 404 for read/PDF/XLSX.
7. An unselected DRAFT revision yields 404 for published read/export.
8. A separately unauthenticated Playwright request context gets 401 for read/PDF/XLSX.
9. The browser console is checked for synthetic staff names, Bearer headers and synthetic file body strings.

## Important scope limits
The mock returns a **PDF-like and XLSX-signature synthetic buffer, not an actual renderable PDF or valid XLSX workbook**. These tests verify browser download mechanics, response headers, route allowlist and mocked role behavior, **not PDF/XLSX formatting, actual NestJS authorization, or database tenant isolation**. Those require the independent NestJS/PostgreSQL integration tests in `apps/api/test/schedule-export.integration.test.cjs` plus final end-to-end acceptance against a deployed test stack. This distinction is intentional; do not label a mock test as proof of production security.

The mock-only workspace fixtures assign SCHEDULER/VIEWER based on reserved synthetic unit labels; **this is not production workspace onboarding behavior**. Never port this convention into NestJS.

## Run locally from repo root
```bash
git checkout feat/healthcare-mvp-foundation
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
npm run test:e2e --workspace @nobet/web -- --grep 'published'
```
Playwright Chromium must be installed with `npx playwright install chromium` if missing.

For actual service RBAC/download/hash validation, provision separate **migrated test PostgreSQL** and run:
```bash
npm run build --workspace @nobet/api
DATABASE_URL='postgresql://nobet:localdev@127.0.0.1:55434/nobet_test?schema=public' node --test apps/api/test/schedule-export.integration.test.cjs
```
The integration suite uses synthetic people. Never point tests at the production or developer's valuable DB.

## Evidence
Changes authored directly via GitHub connector. No local repository/npm dependencies/browser/isolated PostgreSQL available in this authoring runtime. Await an actual green Playwright run, API integration run and CI result. No production rollout claimed.
