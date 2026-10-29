# Nöbet Çizelgesi — Solver V1/V2
Python CP-SAT worker; it has **no database credentials** and is not a network server. Consumes one JSON request on stdin, writes one JSON result to stdout.

The JSON Schemas under `packages/contracts` are the protocol source of truth. Python validates input and output at runtime; the TypeScript API uses the same schemas. Both sides require the version and job/tenant/schedule/revision/hash/ruleset identity envelope. Output identity must match the input; mismatched snapshot hashes and RuleSet versions are rejected with stable error codes. Shared synthetic vectors live in `packages/contracts/fixtures/solver-v1-vectors.json`.

## Install and test
```bash
cd apps/solver
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
python solver.py < tests/fixtures/basic.json
```

Only use synthetic staff IDs. The worker does not read employee names. For real generation the NestJS backend must construct an immutable, validated snapshot and independently validate results, hashes, tenant/revision ownership, historical assignments and hard rules before publishing.

## Supported V1 (initial subset)
- Required staffing count exactly per shift.
- Eligibility flag and required skill.
- Approved leave and unavailable-period exclusion.
- No overlapping shifts or configured minimum rest between scheduled shifts.
- Configured maximum work minutes in any rolling seven-day window.
- Locked assignments.
- V1 retains the legacy assigned-shift-count spread objective.
- V2 uses FTE-weighted target minutes for total work, night, weekend and public-holiday work. Eligibility, required profession/skill, approved leave and unavailable periods shape each shift's target denominator.
- V2 adds a 90-day historical workload component and a weighted preference objective. Total-work and historical baseline weights are each 100; night/weekend/holiday/preference weights come from the immutable RuleSetVersion snapshot.
- V2 `fairnessReport` returns one row per employee and component with target, actual, deviation, weight and weighted objective contribution. Work metrics use minutes; preference uses preference points.
- Fairness remains soft. Coverage, eligibility, leave, overlap, rest and rolling work limits remain hard constraints and are never relaxed to improve fairness.

## Explicitly not implemented
- Temporary external staff validation and linked cross-workspace verification.
- Actual institution-specific legal policy enforcement, recovery or observability.

The above are **mandatory before a schedule can be marked publishable**. Never interpret status OPTIMAL as full compliance, only optimal within the explicitly modeled subset. Request contract is tracked in ADR-004. 
