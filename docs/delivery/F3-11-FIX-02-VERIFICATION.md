# FIX-02 — Published roster snapshot consistency and authorization

Status: source committed; **test execution not yet verified** (2026-10-29).

## Race and transaction model
The existing publish path acquires PostgreSQL transaction-scoped exclusive advisory lock:
`pg_advisory_xact_lock(hashtextextended(organizationId + ':' + scheduleId, 0))`.

The published read/export path now acquires the **shared variant of the SAME lock key** inside a Prisma interactive transaction, then reads schedule.currentPublishedRevisionId and the full revision export projection through the **same transaction client**, checks that this is the current revision, status PUBLISHED, with publishedAt. PostgreSQL isolation is ReadCommitted: publication cannot commit while this reader holds the shared advisory lock, so its changes cannot be half-observed. Readers can operate concurrently; writers wait. The lock is released as soon as the snapshot is fully read, before slow PDF/XLSX rendering. This is a **linearizable read at snapshot acquisition**, not a guarantee that the revision remains current after the reader releases the lock / client receives the file.

Caveat: all other writers to the schedule/revision that can modify published visibility must use the same schedule advisory lock protocol. Other manually crafted SQL writers must not bypass it. No schema changes or migrations.

## Security
- API has authenticated session guard plus workspace-scoped permission guard:
  - OWNER and SCHEDULER: published read and PDF/XLSX export
  - VIEWER: published read, **no export**
  - revoked workspace membership: no read/export
  - foreign workspace/schedule combination: 404 for authorized caller of an unrelated workspace; unauthorized workspace denied at guard
- GET /workspaces/:id/schedules/:id/revisions/:id/published[/{pdf,xlsx}] only resolves the current published revision. A stale revision returns 404.
- Existing draft PDF/XLSX exports remain permission-protected and revision-scoped.
- No public/signed URL: no token in query or downloadable static file.
- HTTP response header set: Cache-Control private,no-store/no-cache; nosniff; restrictive CSP/CORP/referrer and Vary.
- Audit/outbox record file SHA-256, bytes, format, actor, revision and correlation IDs; **never employee names, file contents, or authorization header**.

## Test coverage authored
Existing apps/api/test/schedule-export.integration.test.cjs extended to:
- create actual owner, viewer, scheduler users/permissions
- assert 401 anonymous; 403 viewer export; 200 viewer read; 200 owner/scheduler exports
- toggle SCHEDULER membership inactive and assert immediate 403
- check both PDF and XLSX SHA-256 against recorded audit payload and file bytes
- validate no-store and nosniff response headers
- check cross-tenant published read, PDF and XLSX 404
- deterministic publish/export race: separate DB transaction holds exclusive schedule lock and changes published pointer, concurrent published PDF waits then returns 404 once publication commits; restore original pointer after test

This race test uses the **same publish lock protocol and committed pointer swap** rather than invoking the high-level publish endpoint, which has rule/solver prerequisites. A high-level concurrent publish/export test is still needed in final F3-12 acceptance.

## Execute locally
```bash
git checkout feat/healthcare-mvp-foundation
git pull --ff-only
npm ci
npm run typecheck --workspace @nobet/api
npm run build --workspace @nobet/api
npm run test:unit --workspace @nobet/api

# Local, migrated, isolated disposable PostgreSQL test database only!
export DATABASE_URL='postgresql://nobet:localdev@127.0.0.1:55434/nobet_test?schema=public'
node --test apps/api/test/schedule-export.integration.test.cjs

npm run typecheck --workspace @nobet/web
npm run build --workspace @nobet/web
npm run test:unit --workspace @nobet/web
```

Manual browser validation: authenticated owner/scheduler can download published PDF and XLSX; viewer can read but not download; no cookies/token embedded in URLs. If newly introduced tests fail, FIX-02 must remain open.

## Evidence limits
Connector code-editing environment cannot execute project's database-backed tests. GitHub Actions status must be checked, and green build/integration output must be provided before marking accepted. There is no independently verified green test run for this change.
