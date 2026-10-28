# F0 implementation status (initial commit)
Date: 2026-10-28

## Added to source control
- Root npm workspaces and Node 22 runtime marker (ARCH-001 partial).
- Scheduling pure domain value objects, tenancy role/permission domain policy and unit tests; module boundary static check (ARCH-002 partial; SEC-002 domain-only).
- GitHub Actions quality workflow and unit tests (OPS-001 / TEST-001 partial).

## Identity & Workspace implementation slice
- Added User, Session, WorkspaceMembership Prisma models (migration not yet generated or run).
- Implemented preliminary register/login/logout and self-service workspace creation/list/detail endpoints with database-backed membership lookup.
- See [F0 identity and workspace status](F0-IDENTITY-WORKSPACE-STATUS.md) for explicit limitations and hardening tasks.

## Important blockers / deferred work
- No npm lockfile: package registry was not available to the authoring environment. CI uses npm install temporarily; generate root package-lock.json with npm install on a connected machine, commit it, and replace CI with npm ci --ignore-scripts only when appropriate to build tooling. Verify dependency integrity and audit before release.
- GitHub Actions workflow is committed, NOT evidence that it ran or passed.
- Identity and membership basic code exists, but secure production auth, reusable API guards, migrations, outbox, integration/E2E harness and internet exposure hardening are NOT implemented. Do not process real personal data or deploy as production.
- Unit tests validate only elementary interval, overlap, rest and revision transition invariants; not a complete schedule/healthcare legal validator.

## Local verification commands
```bash
npm install
npm run check
DATABASE_URL='postgresql://nobet:localdev@localhost:55433/nobet?schema=public' npm exec --workspace @nobet/api -- prisma validate
```

Next: finish ARCH-001 reproducible lockfile and validate CI; SEC-001/SEC-002 identity + DB-backed membership + guards and secure Prisma migration, with Postgres integration tests.

## Current checkpoint (2026-10-28 — F0 local-test candidate)
- Immutable migration baseline updated with User/Session/WorkspaceMembership, AuthThrottle, AuditEntry, OutboxEvent.
- Added 15-minute access tokens, 7-day rotating refresh tokens, refresh-reuse session revocation, cross-instance PostgreSQL auth throttle.
- SessionGuard and scoped WorkspacePermissionGuard applied to workspace controller; workspace bootstrap writes membership + audit + outbox in one DB transaction.
- Added token refresh/replay, workspace audit, composite tenant FK and concurrent throttle integration scenarios.
- Run [F0 local verification](F0-TEST-RUNBOOK.md) on a **new empty local database**. Tests have not been executed successfully in authoring environment.
- Complete for **maintainer test candidate**, NOT security/release sign-off: email verification/recovery, external notification delivery, privileged MFA, comprehensive security testing, lockfile and green CI remain open.
