# ADR-005: Immutable rule versions and measurable fairness
Status: Accepted — 2026-10-28. Immutable versions and fairness implementation evidence is tracked in `docs/delivery/F2-SOLVER-STATUS.md`.

## Decision
RuleCatalog defines stable typed rule codes and JSON schema; RuleSet groups rule values with sector/jurisdiction/institution applicability; immutable RuleSetVersion records published configuration and checksum. Every solver job/revision points to a specific version. Editing a rule creates a new version. Never allow free-form JSON without schema validation.

Hard constraints represent mandatory conditions; soft preferences have documented weights and measurable components. Hard constraints never disabled implicitly by solver. Healthcare rest and maximum hours vary with role/employer/regime; values are user-approved policies and must not be marketed as universal legal compliance.

## Fairness dimensions
- Monthly night shifts per eligible FTE
- Weekend/holiday hours, adjusted for available time
- Total assigned work minutes vs contracted capacity
- Historical burden rolling window (configurable, e.g. last 90 days)
- Preference satisfaction and voluntary unavailability (lower priority)
Track denominator: eligibility, FTE, leave and skill constraints. Report target, actual, absolute/relative deviation, weights, fairness score and trade-offs by dimension. No single opaque fairness number.

## Testing
A known deterministic fixture should never assign an unavailable employee, should minimize weighted weekend deviation where feasible, and must preserve previous published rule versions. Regression fixture expected scores and weights change only in reviewed policy version.
