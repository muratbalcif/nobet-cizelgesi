# F0-05 CI/CD and quality gate

## GitHub Actions

`.github/workflows/quality.yml` runs on pull requests, pushes to `main`, and manual dispatch. The required job runs on Node 22 with npm workspaces and PostgreSQL 16, and checks:

- `npm ci`, npm package registry signatures, and the dependency audit.
- Prisma client generation, schema formatting/validation, migration deployment/status, and live database schema drift.
- Clean Architecture boundary checks, strict TypeScript typecheck, production build, unit tests, and PostgreSQL/API integration tests.

The Actions job is named `F0 API Quality and PostgreSQL Integration / api`. A branch protection rule should target `main`, require a pull request and this status check, require the branch to be up to date, and block force pushes and branch deletion.

## Repository enforcement status

The repository is private and owned by a personal GitHub account. GitHub's repository settings page states that branch rulesets and classic branch protection will not be enforced for this private repository until it is moved to a GitHub Team or Enterprise organization account. No required-check rule was saved because GitHub would leave it unenforced. Making the repository public would expose its source and was not done.

Therefore GitHub Actions checks are configured, but GitHub currently does not guarantee that a failing PR cannot merge. Once the repository is on a plan/account that enforces branch protection, apply the `main` rule above and require the named Actions check.

## Security audit threshold

The workflow verifies npm registry signatures and runs `npm audit --audit-level=critical`. The current dependency tree reports high and moderate advisories, but no critical advisory. Those existing findings remain visible in the Actions log; they do not fail this gate. A stricter high-severity gate requires remediating or explicitly baselining the current findings first.
