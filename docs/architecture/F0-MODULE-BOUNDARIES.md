# F0 module contracts — execution guidance
Status: initial module layout and domain policies; application modules are not yet implemented.

## Modules and dependencies
- identity: credentials, password reset, sessions; publishes authenticated ActorContext.
- tenancy: workspace ownership, verified memberships, workspace-scope permissions; consumes authenticated identity only.
- workforce: staff and skills; checks verified tenancy access via application port.
- availability: approved absences and preferences; employee IDs from workforce public port.
- shift-catalog: shift templates, coverage demand and job qualifications.
- policies: RuleSetVersion and contract-approved configuration.
- scheduling: revisions, assignments, publishing and validation; obtains workforce/absence/coverage snapshots through public read ports.
- optimization: snapshot and solver adapter + immutable job state; no direct persistence permissions beyond owning context.
- audit: action ledger and transactional outbox; called within owning domain transaction.

## Mandatory rules
1. Pure domain has no NestJS, Prisma, HTTP or queue dependency.
2. Controllers depend on application use cases, never Prisma.
3. Infrastructure implements ports declared by application layer.
4. Imports across contexts via explicit public contract only.
5. API authentication + DB-backed membership must be completed before exposing roster mutations. The mayAccess pure function is not a complete authentication/authorization system.
6. Cross-unit emergency staffing follows ADR-009; same hospital label never implies shared permissions.

## F0 follow-ups
- Add server-verified ActorContext and permission guard around every handler.
- Introduce persisted user/workspace/member roles, scoped keys and audit.
- Add integration tests proving cross-tenant access denied at API AND DB levels.
- Extend static checker to catch alias imports/cyclic graphs, enforce layer boundaries.
