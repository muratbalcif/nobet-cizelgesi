# ADR-008: Unit-manager-first, self-service workspace
Status: Accepted — 2026-10-28. Unit-first MVP implementation evidence is tracked in `docs/delivery/F2-SOLVER-STATUS.md`; verified institution linking remains deferred.

## Context
Any healthcare unit manager (birim sorumlusu) should independently prepare their unit roster. Registration must not require a hospital administrator, contract, central institution setup, or hospital IT integration.

## Decision
- A person signs up, enters hospital display name and unit name, and immediately receives an isolated workspace with owner/scheduler/publish permissions. In-app publication does not assert official hospital approval.
- The existing Organization tenant is treated as a **workspace** in MVP. Hospital name is optional descriptive text, NOT a trusted identifier. Managers who type the same hospital name never automatically merge or share data.
- A verified institution/facility and cross-unit aggregation may be introduced later, only with authorized linkage and explicit data-access safeguards.
- The manager can add staff who do not have user accounts. User and Employee remain separate entities.
- Initial UI supports one workspace/one unit; workspace can gain collaborators by explicit invitation with scoped permission. Organization-wide administration is optional and not part of first-use flow.
- No employee/leave/roster data is shared across independent workspaces. This means cross-unit overlap detection is NOT guaranteed; communicate this limitation clearly.
- Institution-approved workforce rules remain configurable and versioned; templates are not legal certifications.

## Technical consequences
- Bootstrap Workspace + WorkspaceOwnerMembership in a single transaction, with audit/outbox records; never trust a client-provided owner or role.
- Keep tenant-scoped keys, composite FKs, authorization in all API/queue/solver/export paths. Index unique membership by user+workspace.
- Optional facilityId is not a security scope unless verified; no joining by free text.
- Clarify that Department currently represents a unit only if workspace models an institution. For initial self-service, make workspace itself the primary unit and avoid duplicating a meaningless department.
- Update PRD setup journey, unit-first web screens, backlog and tests. Default creator can publish in-app; second approval is an optional future policy.

## Acceptance
1. Unit manager can signup -> create unit -> add staff -> generate -> edit -> publish/export without hospital-admin action.
2. Two managers entering identical hospital/unit names cannot see each other's data, jobs or exports.
3. Creating workspace with owner membership is atomic; partial failure creates no orphan.
4. Employees need no login to be added to schedules.
5. No official approval or compliance guarantee is implied by publication.
