# F4-06 Healthcare pilot implementation plan

1. Review existing ADR-002/005/008/009 role, policy, tenant and external-staff boundaries.
2. Map hospital-facing roles onto existing workspace membership roles without adding broad hospital-wide access; clarify employee records versus login users.
3. Define synthetic public/private profile fixtures and a non-legal policy approval checklist.
4. Map the requested setup and Generate → Review → Manual Edit → Validate → Publish → New Revision → Export flow to existing real API and browser tests; add only missing scenario coverage.
5. Add a pilot feedback template, incident categories, measurable readiness targets and a day-of-pilot runbook.
6. Run relevant API, solver, Playwright and safety checks against a newly created isolated test database; preserve all existing databases and report inaccessible checks.
