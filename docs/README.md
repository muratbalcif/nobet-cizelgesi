# Nöbet Çizelgesi — Project Documentation Index

**Status:** Pre-implementation design / draft; reviewed source of truth for planning, not evidence of working application.

1. [Product requirements — Healthcare MVP](product/PRD-healthcare-mvp.md)
2. [Technical Design Document](technical/TECHNICAL-DESIGN.md)
3. [Implementation Backlog and Milestones](delivery/IMPLEMENTATION-BACKLOG.md)
4. [Test and Release Plan](delivery/TEST-AND-RELEASE-PLAN.md)
5. [Architecture decisions and context map](architecture/README.md)
6. [Existing refactor and test baseline](architecture/REFACTOR-AND-TEST-PLAN.md)
7. [Healthcare MVP scope note](healthcare-mvp.md)

## Document authority
Product scenarios -> PRD; module boundaries/security/data consistency -> ADRs; proposed interfaces and deployment -> TDD; planned tasks and acceptance -> Backlog; test gates and release -> Test Plan.
If documents conflict, open an ADR/change request and reconcile before coding.

## Recommended first implementation
ARCH-001 -> ARCH-002 -> TEST-001 / OPS-001 -> SEC-001 -> SEC-002 -> SEC-003. Do **not** implement real employee CRUD until tenant permission and migration checks are in place.

## Next stakeholder decisions
Confirm first healthcare pilot profile, duty patterns, publication approval owner, organization membership invitations, legal policy values and acceptable retention periods. Document policy choices with versioned profiles, not implicit constants.
