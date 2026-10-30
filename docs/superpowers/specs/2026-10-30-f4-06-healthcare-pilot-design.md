# F4-06 Healthcare pilot preparation design

## Scope

Prepare a synthetic public-hospital and private-hospital pilot rehearsal using the current single-unit workspace product. No facility linkage, legal compliance claim, real staff data, or new authorization role is introduced.

## Role mapping

- Hospital administrator: no application-wide hospital role exists in the MVP. Access must be granted separately to each workspace, and a repeated hospital name creates no relationship between workspaces.
- Head nurse: `OWNER` only when entrusted with workspace administration and publication; otherwise `SCHEDULER`.
- Unit manager: `SCHEDULER` by default. The workspace creator is `OWNER` only because the existing onboarding transaction grants that membership.
- Staff member: an `Employee` record, not an application login. `VIEWER` can read all workspace scheduling information and is not an own-roster-only employee role.

## Institution profiles

Use two named synthetic profiles solely to vary the workflow and institution-owned policy values. Both have editable, versioned RuleSet snapshots; the values are examples requiring local approval and do not assert compliance with any law or regulation. Use the same hospital display name in both profiles to prove that membership and data remain isolated by workspace.

Each profile rehearses staff/FTE/skills, leave and unavailability, day/night shifts, weekday/weekend/holiday staffing demand, generation, review, manual edit, server validation, publication, a new draft revision, and PDF/XLSX export. Failure paths include low capacity, missing skills, night-rest conflicts, weekend/holiday coverage, and a temporary worker visibly marked `UNVERIFIED_EXTERNAL` without source-unit data access.

## Evidence and feedback

Reuse the existing API PostgreSQL/Redis/Python solver lifecycle E2E and the Playwright staff, availability, shift-planning, calendar, temporary-staffing, revision, and export flows. Add a pilot runbook mapping each acceptance criterion to its automated test and a feedback template that records role/profile/task, completion, time, help required, clarity, severity/category, correlation ID, and follow-up owner. Never record staff names, leave reasons, tokens, or other real personal information in feedback.

Success targets for the rehearsal: both workspace owners complete setup and publication without technical support; every published revision remains immutable; no cross-workspace request succeeds; open slots and unverified external coverage remain visible; all critical tasks complete with no severity-1 usability/security issue. These are pilot exit targets, not performance or legal guarantees.
