# F3-11 — Secure published roster read and export

Status: committed as a test candidate. NOT verified green in CI/local runtime.

## Access design (no public or signed links in MVP)
The existing revision PDF/XLSX endpoints remain authenticated and revision-scoped for internal working draft exports. This change adds a distinct, **published-only** set of endpoints:
- GET /v1/workspaces/:workspaceId/schedules/:scheduleId/revisions/:revisionId/published — role scope schedule:read (OWNER/SCHEDULER/VIEWER).
- GET .../published/pdf?paper=A4&layout=detail — role scope schedule:export (OWNER/SCHEDULER).
- GET .../published/xlsx — role scope schedule:export (OWNER/SCHEDULER).

All three require a valid non-revoked session and active workspace membership at request time. Both the schedule and the revision are loaded with tenant constraints; the revision must be the **current published revision**, status PUBLISHED, with non-null publishedAt. Otherwise 404 without exposing other-tenant information. Existing draft export routes are intentionally not published-share links.

No bearer token is embedded in the URL. No static, public, signed, or emailed links are created. Therefore there is no TTL/revocation link registry in the MVP; session revocation and workspace membership revocation are the existing access controls. Adding expiring links later requires an ADR and a revocation/audit model.

## Audit
Download generates bytes on the server; SHA-256 and byte length are recorded in audit+outbox along with actor, workspace, schedule revision, format, revisionVersion, requestId and correlationId. Raw bytes, employee names or bearer tokens are never written into the audit payload. Audit is persisted **before** sending the response. It proves bytes were prepared, not guaranteed client download completion. Ensure existing audit/outbox retention and worker access rights are reviewed for production.

## HTTP headers and web proxy
PDF/XLSX and published read responses: private no-store/no-cache, Pragma/Expires, nosniff, restrictive CSP/CORP/referrer policy, Vary Cookie/Authorization. Filenames are server-generated static ASCII patterns only; Next proxy passes Content-Disposition only for recognized patterns. Next proxy is an exact method/path allowlist and does not forward cookies to the NestJS backend; it uses server-side session tokens.

## ADR-009 temporary staffing
External cover is not automatically approved or cross-unit verified. Published read includes verificationStatus UNVERIFIED for separate external requests. PDF/XLSX keep existing conspicuous UNVERIFIED and MANUALLY_CONFIRMED explanations; manual confirmation is not a source-unit approval.

## Test / acceptance commands
```bash
git checkout feat/healthcare-mvp-foundation
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
npm run test:unit --workspace @nobet/api
npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
npm run test:unit --workspace @nobet/web
# Dedicated local TEST PostgreSQL database with current migrations only:
npm run test:integration --workspace @nobet/api
# End-to-end browser tests use existing configured Playwright environment:
npm run test:e2e --workspace @nobet/web
```
Critical assertions: (1) unauthenticated 401, (2) VIEWER read 200 but export 403, (3) foreign workspace 404, (4) current PUBLISHED only, (5) digest/byte length match response bytes, (6) no raw personal information in audit payload, (7) no-store response and safe Content-Disposition, (8) published revision never mutated by export.

## Unverified / follow-up
Build, integration and browser E2E tests have not run successfully in the authoring environment; CI and local evidence required. A separate actual browser Playwright test for the published download clicks has not been authored in this change. A future public share-link system would need short expiry, single-use or scoped tokens, hashed link credentials, explicit revoke and tenant audit. Not needed for first MVP.
