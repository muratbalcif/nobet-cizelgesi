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

## Remaining gaps
- Future workforce/scheduling endpoints must declare a tenant permission at the route and scope repository operations to the actor tenant and any department boundary.
- MFA for privileged roles, identity-provider integration, maximum concurrent sessions and inactivity expiration remain pending.
- Password hash parameters use the current scrypt library defaults and still need versioning/calibration and breached-password checks.
- This implementation is an MVP checkpoint, not a claim of complete SEC-001/SEC-002/SEC-003 or production readiness for healthcare data.

## Local API and PostgreSQL verification
Run `npm ci`, `prisma generate`, `prisma migrate deploy`, `npm run check`, and `npm run test:integration --workspace @nobet/api`. Use synthetic account details for manual requests.

## F0-02 Authentication security checkpoint — 2026-10-29
- Registration creates an unverified account and sends a one-use email verification link. Login is denied until the address is verified.
- Login issues a 15-minute opaque access token and a 30-day absolute refresh token. Refresh rotates both credentials; replaying a consumed refresh token revokes its token family and session.
- Password reset tokens are single-use, expire after one hour, and revoke every active session for the account. Verification tokens expire after 24 hours.
- Access, refresh, verification and reset credentials are stored as SHA-256 digests. Authentication attempt identifiers are stored as keyed hashes.
- PostgreSQL rate limits apply per identity and per IP, with stale buckets cleaned in bounded batches. Production startup requires `AUTH_RATE_LIMIT_SECRET` of at least 32 characters.
- The additive migration keeps account/session rows and revokes legacy seven-day sessions in place. Existing accounts need email verification before login.
- Email delivery uses the SMTP adapter; deployed environments must configure SMTP and `APP_BASE_URL`.
- Local build, unit tests, real-PostgreSQL API integration tests, one-use/reuse checks, expired-session checks and migration/schema parity must pass before this checkpoint is considered verified.

Remaining security work includes MFA for privileged roles, identity-provider integration and a production email provider with delivery monitoring. This checkpoint does not certify the MVP for production healthcare data.

## F0-03 Tenant and RBAC checkpoint — 2026-10-29
- A global deny-by-default guard requires every controller route to declare public, authenticated-only, or workspace-permission policy.
- Tenant-scoped requests resolve the session and active membership from PostgreSQL on every request; the request body cannot choose the role or tenant.
- The guard creates an `ActorContext` from the verified user and membership. Workspace application services consume that context and persistence is behind a tenancy-owned port/Prisma adapter.
- `OWNER` can manage the workspace and publish; `SCHEDULER` can edit, generate and export but cannot manage or publish; `VIEWER` can read only. Membership deactivation takes effect on the next request.
- PostgreSQL API tests cover cross-workspace reads, edit/export denial, forged body role/tenant, role changes and membership revocation. These are guard-level route probes because scheduling CRUD and exports are not implemented yet.
- No schema change is required for F0-03.

## F0-04 Audit, outbox and error handling checkpoint — 2026-10-29
- Workspace creation writes the workspace, owner membership, audit event, and outbox event in one PostgreSQL transaction. A duplicate outbox event ID causes the full transaction to roll back.
- The additive `20261029110000_f0_04_audit_outbox` migration adds the audit ledger and outbox tables; it does not delete or rewrite existing workspace, membership, or identity rows.
- The outbox worker uses `FOR UPDATE SKIP LOCKED`, expiring leases, stable event IDs, bounded retries, and a dead-letter status. Webhook consumers must deduplicate by `Idempotency-Key` because delivery is at least once.
- Global DTO validation strips unknown input by rejecting it. The global error filter returns problem responses with request/correlation IDs and logs only stable codes plus method/route metadata.
- Audit payloads contain only the workspace ID. Authentication tokens, passwords, request bodies, and raw exception messages are excluded from audit payloads and error logs.
- The worker is disabled by default. Configure `OUTBOX_WEBHOOK_URL` (HTTPS outside loopback), optional `OUTBOX_WEBHOOK_TOKEN`, and `OUTBOX_WORKER_ENABLED=true` to enable delivery.
- API integration tests verify workspace/audit/outbox atomicity, duplicate event rollback, webhook retry/idempotency, validation errors, correlation IDs, and sensitive exception redaction.
