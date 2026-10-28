# PRD — Nöbet Çizelgesi / Healthcare MVP
Version: 1.2 | Date: 2026-10-28 | State: Proposed for product approval
References: ../architecture/README.md and ADR-001..007.

## Product vision
A multi-tenant, auditable healthcare duty-roster SaaS: authorized schedulers assign qualified personnel to coverage requirements while respecting immutable published records, approved absence and configured institution policies. No representation that automated outputs guarantee regulatory compliance.

## Primary buyer and operator
- **Any hospital unit responsible person** creates an independent unit workspace directly; no hospital administrator, organization-wide rollout or invitation is required for first use.
- Hospital name is descriptive free text and does not prove official hospital identity; see ADR-008.

## Personas / JTBD
- Organization owner: configure organization and delegate access; manage subscriptions later.
- Hospital/department administrator: define departments, team, skills, working policy and approval process.
- Scheduler: import staff, capture absences/preferences, generate, investigate conflicts, edit, compare and publish rosters.
- Employee (limited MVP access): view own published duties; preferences/requests initially through scheduler or limited employee portal.
- Compliance/auditor: inspect rule version, inputs, publication history and actor changes without editing.

## In scope, phase 1 commercial MVP
- Organization/department management, membership/RBAC and organization-scoped access.
- Employees: doctor, nurse, midwife, technician and other; FTE/capacity, active state, department affiliation, credential/skill codes.
- Bulk employee import: CSV first, XLSX if dependency and validation review passed; import preview, duplicate matching, row error report.
- Shift catalog: 8/12/24-hour templates and user-defined duration; actual shift instances carry UTC start/end and timezone for local display.
- Coverage requirements: date, time, department, skill, minimum required headcount; no patient or diagnosis data.
- Approved leaves and unavailable periods; conflicting requests identified.
- Hard rules: no overlaps, approved leave, required skill, staffing coverage, configurable minimum rest, configured maximum work/eligibility limits.
- Soft rules: weekend/holiday burden, night burden, total hours vs FTE, preference satisfaction, historical burden.
- Schedule generation via bounded asynchronous solver job with explicit status, explainable blockers, deterministic test seeds.
- Draft/ready/published immutable revision history, edit-and-revalidate, publish with authorization, export XLSX and PDF.
- Audit and operational telemetry with personal data redaction.
- Initial responsive web app in Turkish; architecture prepared for localization.

## Temporary cross-unit emergency staffing (ADR-009)
- Two modes: normally a manager schedules their own unit's personnel; in emergencies they may record a dated temporary person from another unit without changing that person's home affiliation.
- MVP: manually registered external cover with source unit label, date window and explicit manual confirmation. The app marks independent-workspace source approval, qualification and cross-unit conflict checks as UNVERIFIED, not successful.
- Future: authorized linked-workspace request -> source release -> destination acceptance, shared identity, overlap and workload checks. No implicit linking based on hospital or employee name.
- FR-015: emergency temporary staff entry, verification warnings, roster/export identification and revision-aware audit.
- Privacy: minimal information; no patient data or unverified source-unit roster access.

## Out of scope
- Native Android/iOS, payroll/timeclock/HIS integration, automatic employment law compliance certification, AI natural-language rules, automated swaps, complex leave entitlement calculations, patient data, SMS delivery, advanced multi-region hosting.

## User journeys
### Setup (default MVP)
Unit manager signs up -> enters hospital label and unit name -> isolated workspace and owner membership are created -> imports staff -> configures shifts, demand and rules. No hospital admin or institution-wide account is necessary.
### Plan
Scheduler chooses department/date period -> imports approved leave/preferences -> defines coverage -> validates inputs -> requests generation -> sees result, metrics and issue list -> manually corrects with immediate validation -> requests approval / publishes -> exports/share securely.
### Revision
Published schedule updated -> new draft derived from current published revision -> adjustments with comparison -> validation -> authorized publish -> prior revision remains immutable.

## Functional requirements (IDs)
- FR-001 Identity, secure session, membership and permissions
- FR-002 Organization/department CRUD with tenant isolation
- FR-003 Staff, skills and department assignments
- FR-004 Import preview, validation, idempotent commit and error download
- FR-005 Shift catalog and date-scoped coverage requirements
- FR-006 Approved leave and availability preferences
- FR-007 Typed, versioned rule configuration with approval
- FR-008 Generation queue, cancellation, statuses and diagnostics
- FR-009 Independent hard-rule validation before READY/publish
- FR-010 Revision-safe schedule editor and immutable publish history
- FR-011 Fairness report with metrics, denominators and historical windows
- FR-012 Excel/PDF exports with per-user authorization
- FR-013 Audit trail, traceable generation and event delivery
- FR-014 Error states and accessible, Turkish-language UX

## Non-functional acceptance targets (provisional)
- Tenant isolation mandatory on every API, export, worker and cache lookup.
- No hard-rule violations can be published.
- Typical 50 employees x 31 days x 3 shift categories benchmark target <=30s for feasible result under documented hardware; not a guarantee until measured.
- Common read API P95 target <300ms on a documented staging dataset.
- UTC timestamps for processing, IANA timezone for local presentation.
- Audit changes, rule version and generation snapshot references retained under reviewed retention policy.
- Production RPO/RTO to be agreed; planning targets RPO<=1h and RTO<=4h pending restore proof.
- Basic WCAG-oriented keyboard and screen-reader usable core forms; mobile-responsive web.

## Success metrics / pilot
- Three real representative healthcare scheduling scenarios validated by pilot coordinator.
- 100% of automated hard-rule regression fixtures pass.
- Manual corrections and reasons captured (measure changes per generated period).
- Time spent generating + reviewing compared with pilot's pre-product baseline.
- Schedule generation infeasible rate, queue latency and fairness dimensions observable.
- Zero cross-tenant data access in security suite.

## Open decisions requiring stakeholder validation
1. Initial pilot institution type (public hospital, private hospital, clinic) and employment arrangements.
2. Default creator has in-app publish permission; optional second approver is a later policy. In-app publishing does not constitute official hospital approval.
3. Exact minimum rest, work caps, holiday treatment and role-specific contractual policies; must be reviewed per institution/region.
4. Cross-unit data sharing and global workload balancing require verified collaborative grants; unlinked external cover is explicitly unverified.
5. Availability of historical roster data and appropriate retention.
6. Pricing/subscription limits and external sharing/notification requirements.
