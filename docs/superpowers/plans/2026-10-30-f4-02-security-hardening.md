# F4-02 Security hardening plan

## Intent and boundaries

Revalidate F3-12 dependency findings, patch high advisories without major runtime upgrades, lock Python solver dependencies, scan local infrastructure images in CI, and review auth/tenant/input/secret boundaries. Preserve ADR-002 tenant security, ADR-006 audit consistency, ADR-009 external-staff privacy, and current published revision behavior. No `npm audit fix --force`, schema/data changes, or production-data tests.

## Approach

- **Chosen:** apply non-major package updates and narrowly scoped overrides for vulnerable transitive dependencies; retain Nest 10/Next 16/Prisma 6 runtime lines, lock Python CI dependencies with hashes, and fail CI on high/critical package or image findings. This addresses reachability without coupling the security task to a framework migration.
- **Deferred:** upgrade Nest major / CLI major. This would change framework and tooling behavior and needs a separate migration plan with API, middleware, upload, and E2E coverage.
- **Rejected:** suppress the current high findings or use `npm audit fix --force`; both hide/introduce risk rather than validate a compatible patch.

## Steps

1. Capture baseline npm/Python/container scan evidence and inspect existing auth, RBAC, CSRF, rate-limit, body parsing, upload and logging controls.
2. Update compatible npm package ranges/overrides and regenerate only the root npm lockfile. Verify installed package tree and require zero high/critical findings; document remaining moderate findings with reachability/upgrade plan.
3. Generate a Python 3.12 Linux lock with hashes, scan it with pip-audit, and make CI install from that lock.
4. Add CI high/critical scans for npm, Python and Compose PostgreSQL/Redis images. Pin third-party scanner action to an immutable revision where available.
5. Add/run targeted tests for the changed upload/body parsing or proxy protections; run existing tenant RBAC, auth/session and upload tests on isolated test services.
6. Run API/web typecheck, build and unit/integration suites with the repository-supported Node 22 runtime; report remote GitHub status only if it can be inspected.

## Review focus

- No direct browser token storage or cookie-auth mutation without same-origin protection.
- No client-supplied workspace role or cross-tenant resource lookup.
- Multipart import remains streamed/bounded and uses Busboy; no new Multer interceptor.
- No raw request body, password, token, staff name, leave reason, or solver snapshot enters error logs.
- Published schedules, audit/outbox history and ADR-009 UNVERIFIED handling remain unchanged.
