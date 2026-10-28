# F0 implementation status (initial commit)
Date: 2026-10-28

## Added to source control
- Root npm workspaces and Node 22 runtime marker (ARCH-001 partial).
- Scheduling pure domain value objects, tenancy role/permission domain policy and unit tests; module boundary static check (ARCH-002 partial; SEC-002 domain-only).
- GitHub Actions quality workflow and unit tests (OPS-001 / TEST-001 partial).

## Important blockers / deferred work
- No npm lockfile: package registry was not available to the authoring environment. CI uses npm install temporarily; generate root package-lock.json with npm install on a connected machine, commit it, and replace CI with npm ci --ignore-scripts only when appropriate to build tooling. Verify dependency integrity and audit before release.
- GitHub Actions workflow is committed, NOT evidence that it ran or passed.
- Identity, secure session, persisted organization membership, API guards, tenant-scoped DB migration, outbox, integration/E2E test harness are NOT implemented. Do not process real personal data or deploy as production.
- Unit tests validate only elementary interval, overlap, rest and revision transition invariants; not a complete schedule/healthcare legal validator.

## Local verification commands
```bash
npm install
npm run check
DATABASE_URL='postgresql://nobet:localdev@localhost:55433/nobet?schema=public' npm exec --workspace @nobet/api -- prisma validate
```

Next: finish ARCH-001 reproducible lockfile and validate CI; SEC-001/SEC-002 identity + DB-backed membership + guards and secure Prisma migration, with Postgres integration tests.
