# ADR-002: Tenant isolation, roles, permissions and security
Status: Accepted for implementation plan — 2026-10-28

## Decision
Membership based multi-tenancy with an explicit OrganizationMember(userId, organizationId, role/status) separate from Employee. An actor may belong to several organizations; active tenant is resolved server-side and verified against membership on every operation.

## Roles / illustrative permissions
- PLATFORM_ADMIN: platform operations only; tenant data access separately audited and explicitly authorized.
- ORG_OWNER: manage organization, access and billing.
- ORG_ADMIN: manage departments, policies, staff, schedules, publication.
- SCHEDULER: create/modify drafts and run generation; publishing separately granted.
- DEPARTMENT_MANAGER: scoped scheduling within assigned departments.
- EMPLOYEE: view own published shifts, submit preferences/requests.
Role permissions are explicit (e.g. schedule:publish) and scoped; deny by default.

## Controls
- Authentication through a maintained, vetted implementation; short-lived access tokens, rotated refresh tokens, revocation, MFA for privileged roles.
- Authorization for every query/command using actor organization membership AND department scope AND resource ownership as appropriate.
- Enforce composite (id, organizationId) foreign keys where applicable, tenant-scoped unique indexes and database constraints; tenant ids never derived solely from request body.
- Evaluate PostgreSQL RLS as a defense-in-depth layer with transaction-local tenant context; validate with connection pooling and bypass roles; not a replacement for application authorization.
- No shared organization data in caches without tenant key prefix and protected access.
- Encrypt transport, secret manager in production, least-privilege DB accounts, log redaction, secure exports and time-limited download URLs.
- Audit administrative impersonation and cross-tenant platform support.
- Avoid patient/health/diagnostic data. Data retention, deletion/export workflows and KVKK obligations must be assessed with legal counsel.

## Must-pass security tests
Cross-tenant IDOR reads, writes, worker jobs, exports and WebSocket/event notifications all rejected; employees cannot query coworkers' private availability; revoked membership invalidates access; department scopes enforced.
