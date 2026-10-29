# Nöbet Çizelgesi — Solver V1 (draft integration)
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
- Simplest soft objective: minimize difference between maximum and minimum assigned shift counts.

## Explicitly not implemented
- API job/queue integration, immutable snapshot storage or cancellation.
- Fairness by FTE, night/weekend/holiday burden, history, preferences.
- Existing published shifts outside the request horizon and consecutive-shift rules.
- Temporary external staff validation and linked cross-workspace verification.
- Actual institution-specific legal policy enforcement, recovery or observability.
- Output independent server-side validation.

The above are **mandatory before a schedule can be marked publishable**. Never interpret status OPTIMAL as full compliance, only optimal within the explicitly modeled subset. Request contract is tracked in ADR-004. 
