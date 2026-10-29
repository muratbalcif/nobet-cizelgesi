# ADR-009: Own-unit and cross-unit temporary staffing
Status: Accepted — 2026-10-28. The tenant-local unverified-cover MVP is implemented; verified linked-unit collaboration remains deferred. See `docs/delivery/F2-SOLVER-STATUS.md`.

## Context
Hospital unit managers schedule their own teams, but emergency coverage can bring staff from other units. Independent workspaces remain isolated even when they display the same hospital name.

## Decision
- Distinguish HOME assignment from TEMPORARY_COVER. Temporary work has source unit, destination unit, start/end, approval state, requester and audit; it NEVER automatically changes an employee's home affiliation.
- Linked authorized units (future) may exchange a narrowly scoped request and release/accept approval, then cross-check shared, authorized availability and concurrent assignments.
- Unlinked units (MVP) may add a minimal local external person record and manually confirm emergency cover. Mark this UNVERIFIED_EXTERNAL: no automatic proof of source approval, qualifications, rest compliance or conflicts against another unit's independent schedule. Warn prominently in editor and PDF/Excel; never claim the external person's global roster was checked.
- Matching hospital names or staff names NEVER links tenants, copies staff, or grants access. A verified facility linkage and scoped grants are prerequisites for shared data.

## Domain design
- Employee / StaffIdentity: tenant-owned staff identity with home unit affiliation effective dates; Employee is separate from login User.
- TemporaryStaffingRequest: requestId, sourceWorkspaceId optional, sourceUnitId optional, destinationWorkspaceId, destinationUnitId, localEmployeeId or externalPersonId, time interval, status, reasonCode, requestedBy, releasedBy optional, acceptedBy optional, timestamps.
- ExternalPerson: minimal, locally scoped identity; must never be silently deduplicated across organizations.
- Assignment: participant reference, assignmentKind HOME or TEMPORARY_COVER and temporaryRequestId when applicable.
- Future CollaborationGrant and SharedStaffDirectoryLink: verified parties, explicit scope, expiry, revoke path and audit.
- Avoid cross-tenant FK to independently owned employees without an approved collaboration model.

## Lifecycle
Linked: REQUESTED -> RELEASE_APPROVED -> ACCEPTED -> ACTIVE -> COMPLETED, with DECLINED/CANCELLED paths.
Unlinked: UNVERIFIED_EXTERNAL -> MANUALLY_CONFIRMED -> ACTIVE -> COMPLETED. Manual confirmation is NOT source-unit approval.
Emergency exception requires reason category, scope, authorizing actor, expiry, and audit; cannot silently waive essential hard safety rules.

## Invariants
1. A destination manager can manage only their receiving workspace. Source manager can review only an explicitly linked scoped request.
2. Do not expose source staff list, medical/leave details, or schedules across tenants.
3. Confirm skill/rest/overlap using reliable authorized data where available; otherwise produce explicit unverified diagnostics rather than green checks.
4. Bounded time intervals and revision-safe cancel/edit; existing published revisions remain immutable.
5. Export and historical reports label temporary personnel and the limited verification status.
6. Fairness reports distinguish home and temporary workload; aggregate across units only when reliable shared identity and access exist.

## Release plan
MVP: ordinary home staff plus manually confirmed, labeled external cover; NO cross-tenant synchronization.
Later: verified facility linking, release/accept workflow, shared overlap checking and aggregate fairness.
Later still: institution staffing pool and dispatch coordination.

## Acceptance
- Manager schedules own team without external staffing setup.
- Emergency manager records source unit and temporary dates, manually confirms external cover and exports visibly labeled roster.
- Same hospital label on two isolated workspaces causes no information sharing.
- Unverified external conflicts and source approval always shown as unverified.
- Unauthorized access to source staff rejected.
- Linked overlaps blocked when verified shared identities become available.
- Cancellation invalidates current draft, not historical publication.
