# F4-02 Dependency and application security review

Review date: 2026-10-30  
Branch: `feat/healthcare-mvp-foundation`

## Findings and disposition

The F3-12 baseline was re-run against the current npm advisory database before
changes: **7 high, 9 moderate, 5 low, 0 critical**. After compatible patches and
the root-level npm overrides recorded in `package.json`, the current lockfile
reports **0 high, 11 moderate, 2 low, 0 critical**. The moderate count differs
from F3-12 because the advisory database and resolved NestJS versions have
changed since that report.

The high findings were in the Express/Nest HTTP dependency chain
(`body-parser`, `multer`) and Nest CLI build-tool transitives. The lock now uses
`body-parser@1.20.9`, `multer@2.5.0`, patched `qs`, `glob`, `picomatch`, and
`tmp` versions. These remain under the existing NestJS 10 / Express 4 runtime
and do not change route or authentication behavior. The direct AJV dependency
is updated to 8.20.0.

The remaining moderate findings are chiefly NestJS 10/10 CLI dependency ranges
whose available clean fixes require a NestJS major upgrade; `file-type` also
needs a transitive major update to reach the patched 21.3.2 line. The Nest core
advisory is an SSE event-field injection issue; this application has no SSE
controller or event-stream response. The CLI findings affect development and
build tooling rather than the production service image. These are documented
exceptions, not silently treated as fixed. Reassess on each dependency update
and before production deployment. A NestJS 11/12 and CLI migration must be a
separate change with API, auth, upload, Prisma and E2E regression testing.

## Python and container scan status

`apps/solver/requirements.lock` is a Python 3.12 hash-locked resolution of the
existing `ortools` and `jsonschema` ranges. CI installs only from this lock with
`pip --require-hashes` and runs `pip-audit`. Local `pip-audit` reported no known
vulnerabilities in the solver dependency set.

The repository has no application Dockerfile. The PostgreSQL and Redis compose
services continue to use the existing major-version tags (`postgres:16-alpine`
and `redis:7-alpine`). Local Docker Scout could not authenticate in this
environment, so its result is **unverified**. The required GitHub quality
workflow now scans both images with Trivy and fails on high/critical findings;
the CI scan has not been run from this local checkout.

## Application security review

- API CORS remains disabled; browser traffic uses the same-origin Next.js BFF.
- The BFF mutation allowlist checks `Origin`/`Sec-Fetch-Site`; session cookies
  are `HttpOnly`, `SameSite=Lax`, host-only, and `Secure` in production.
- Workspace permissions are loaded from current database membership, and the
  access guard denies missing policy. Existing tenant RBAC integration tests
  cover cross-workspace access.
- Global Nest validation strips no fields silently: it transforms, whitelists,
  and rejects unknown fields. The API exception filter logs route/status/code
  and correlation IDs without request bodies, tokens, or personal data.
- Authentication rate limits use atomic database counters keyed by hashed IP
  and account identifiers. Forwarded IP headers are not trusted by default.
- Employee import uses Busboy with a 5 MiB file limit and bounded fields,
  parts, headers, and filename length; no Multer interceptor is used by app
  routes. Express/Nest body parsing remains at its framework default; changing
  parser limits was avoided because no oversized-body compatibility test exists.
- Existing E2E tests assert HttpOnly cookies and no browser token storage.

## Exception review process

1. `npm audit --audit-level=high`, `pip-audit`, and Trivy high/critical image
   scans are blocking CI checks.
2. Any high/critical exception must be listed here with advisory ID, affected
   path, exploitability assessment, owner, mitigation, and expiry/review date;
   it cannot be waived only by lowering the CI threshold.
3. Moderate NestJS major-upgrade findings remain visible in `npm audit` output
   and must be reassessed before production release. This repository has not
   established an external security approval owner, so no organizational
   approval is claimed here.

## Verification performed for this review

- Node `v22.23.4`, npm `11.20.0`.
- Current `npm audit --audit-level=high`: passed, **0 high / 0 critical, 11
  moderate, 2 low**. The moderate findings still require the separately planned
  NestJS major migration described above; they have not been represented as
  fixed.
- Current `pip-audit -r apps/solver/requirements.lock`: passed, no known
  vulnerabilities.
- API typecheck and build: passed. API unit tests: **185 passed, 0 failed**.
- Web typecheck and production build: passed. Web unit tests: **80 passed, 0
  failed**.
- Full Playwright run: **41 passed, 0 failed**, including availability,
  rule-setting, calendar, revision, publish, export, tenant, cookie/session,
  responsive and drag-edit flows.
- Full API PostgreSQL/Redis integration run: **43 passed, 0 failed** on a fresh,
  disposable test database after all **25 migrations** were applied. The run
  included the synthetic CP-SAT worker scenario. No development or production
  database was reset or used by this run.
- Integration fixtures now clean up the workspace's default department before
  deleting its organization, reuse the department created by onboarding, and
  assert the current audit/outbox payload and `requestId` correlation contract.
  Revision/calendar assertions now exercise the active monthly aggregate and
  only trust solver output on a matching READY revision. Playwright cases
  select the intended calendar view and export layout explicitly. No auth
  checks, security assertions or access policies were removed or weakened.
- Docker Scout could not scan local PostgreSQL/Redis images because this shell
  has no Scout authentication. Trivy image scanning is now a required CI step,
  but has not been executed by this local task.

The GitHub quality workflow runs typecheck, build, unit, Playwright, API
integration, npm audit, pip-audit and image scans as ordinary required job
steps, with no `continue-on-error` on the test/security checks. Thus a failed
check fails the workflow. Repository-host branch-protection rules and the
remote CI result were not available for verification from this local run.

GitHub Actions status/required-branch-protection settings remain host-side
configuration and cannot be confirmed by a local run.
