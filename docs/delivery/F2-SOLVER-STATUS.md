# F2 — Solver foundation checkpoint
Date: 2026-10-29. State: implementation committed, NOT end-to-end tested or deployed.

## Source code added
- Python OR-Tools CP-SAT solver subprocess contract (stdin JSON / stdout JSON), app solver/solver.py, versioned dependency file.
- JSON Schema V1 input and output in packages/contracts.
- Synthetic test fixture and Python unittest cases for invalid request, staffing coverage, approved absence, eligibility/skills, locked assignments and minimum rest.
- Pure TS typed rule catalog / SchedulingRulesV1 validator and unit tests.
- Pure TS output boundary validator (version/job/hash/employee/shift/duplication/status) and unit tests.

## Existing work reused
- RuleSet and immutable RuleSetVersion Prisma entities already exist on feature branch; do not introduce parallel copies.
- F1 employee, shift need, leave, temporary-staffing models already exist on feature branch.

## Not implemented; do NOT mark F2 finished
- OR-Tools was unavailable in the authoring environment; Python solver tests could not run (pip cannot resolve package index).
- Python CP-SAT worker is NOT wired to NestJS/BullMQ and does not operate over the live database.
- No schedule revision persistence, job snapshot hashing/storing, queue/cancel/retry, independent complete hard-rule validation, publication workflow.
- No FTE/night/weekend/holiday/historical fairness or jurisdiction-specific working limits; only total shift count spread optimization.
- No cross-unit verification of external staff; no staff name may be sent to solver; no automatic compliance guarantee.
- JSON schemas are authored, but runtime shared-schema validator/generator and cross-language contract test remain TODO.

## Local test commands
```bash
cd apps/solver
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
python solver.py < tests/fixtures/basic.json

# from repository root (after npm install / npm build succeeds)
npm run build
npm run test:unit
```
Expected synthetic solver fixture: OPTIMAL or FEASIBLE, two assignments, one per shift, distinct employees for 660-minute rest.
UNKNOWN/INFEASIBLE/INVALID_INPUT must NEVER be presented as publishable.

## Implementation order
1. Run test suite and confirm dependency and input/output JSON parity.
2. Link policy rule-set version (typed validation and checksum) to immutable optimization snapshot.
3. Implement ScheduleRevision, GenerationJob, snapshot hash, job state and idempotency.
4. BullMQ jobs / Python subprocess adapter with CPU+memory/time budget, safe cancellation and retry.
5. Independent complete NestJS-side hard rule validator (leave, skill, overlapping across schedules and workspace, rest, work-hour caps, external cover verification).
6. FTE-adjusted fairness model and objective explainability.
7. Job status UI + editable draft + revision-safe publish.
