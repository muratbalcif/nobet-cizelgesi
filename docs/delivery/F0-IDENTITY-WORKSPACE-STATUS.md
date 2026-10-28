# F0 — Identity / Workspace implementation checkpoint
Date: 2026-10-28 | State: code committed for review; not production-ready

## Implemented in branch
- Prisma User, Session (sha256 token hash), WorkspaceMembership roles; Organization as one-unit workspace with unitName.
- Authentication service: register, login, logout, session verification; scrypt random-salt password hashing; opaque 7-day bearer session.
- Workspace service: create workspace + owner membership in one transaction; list own active memberships; detail only for members.
- Domain-level permission matrix and tests for tenant mismatch, inactive member, restricted scheduler.
- Default NestJS bind localhost; shutdown hooks.
- New API routes:
  POST /v1/auth/register {email,password}
  POST /v1/auth/login {email,password}
  POST /v1/auth/logout (Authorization: Bearer token)
  POST /v1/workspaces (Authorization: Bearer token; {hospitalName,unitName})
  GET /v1/workspaces (Authorization: Bearer token)
  GET /v1/workspaces/:workspaceId (Authorization: Bearer token)

## Critical gaps — DO NOT expose as internet-facing production auth
- Email verification and password reset not implemented; account ownership cannot be validated.
- Login and register rate limiting, brute-force/credential stuffing defenses, MFA, session rotation, maximum concurrent sessions and inactivity expiration are missing.
- Current bearer access token is long-lived (7 days), not yet access/refresh token pair. For real deployment prefer short-lived access + rotating/revocable refresh token, CSRF-safe transport for cookie-backed browser auth.
- Membership checks currently implemented at workspace routes only; future workforce/scheduling endpoints must enforce scoped permission, department boundaries and audit.
- Prisma migration has not been generated or executed; updating schema alone does NOT create database tables. The existing bootstrap has no real data.
- API has no independent integration tests yet. No npm lockfile; build/CI success unverified. Never store real roster data until hardened and tested.
- Workspace creation transaction does not yet write audit/outbox events (AUDIT-001 pending).
- Current password hash parameters are fixed by library defaults and should be versioned/calibrated, plus password breach protections.
- This implementation is a preliminary vertical slice, not a claim of complete SEC-001/SEC-002/SEC-003.

## Recommended follow-up
1. Generate and commit root npm lockfile; npm ci; verify TS build/tests/Prisma validate in CI.
2. Create reviewed Prisma migration and integration test harness with ephemeral PostgreSQL and Redis.
3. Add rate limits, verified email ownership, password reset, refresh/session rotation and token-reuse detection.
4. Add actor context, shared auth guard + permission decorators and denial-by-default policies for all protected endpoints.
5. Add audit/outbox transaction and cross-workspace API E2E tests.
6. Then begin staff CRUD with real data.

## Smoke test after migration, on local dev only
Use synthetic account details. POST auth/register, capture returned bearer token; POST workspaces with {hospitalName,unitName}; GET workspaces; try GET with a different account and expect 403; logout then retry GET and expect 401.

## Updated authentication/security implementation (2026-10-28)
The earlier 7-day single bearer token statement above is superseded: access tokens now expire after 15 minutes; refresh tokens expire after 7 days and rotate, with reuse detection that revokes the session. Authentication routes have PostgreSQL-backed atomic throttling shared across API replicas. Workspace routes use a centralized SessionGuard and resource detail uses a WorkspacePermissionGuard. Workspace bootstrap commits membership, audit and outbox in a single transaction. Refresh endpoint is POST /v1/auth/refresh {refreshToken}. These changes are **unverified until CI/local tests pass**. Email ownership verification, reset/recovery flow, MFA, browser token storage strategy, complete route audit, retention and scheduled throttle cleanup remain open. The 7-day bearer limitations in the initial section are historical and no longer describe the updated code.
