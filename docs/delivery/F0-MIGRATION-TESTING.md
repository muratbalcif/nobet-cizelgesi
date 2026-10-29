# F0 — baseline migration and DB integration testing
State: committed, automated verification pending GitHub Actions run.

## Added
- Version-controlled initial PostgreSQL migration for **new/empty databases** only.
- Workspace registration, two independent managers with equal hospital names, forbidden cross-tenant reads and revocable-session API integration test.
- PostgreSQL composite foreign-key negative test: Employee cannot be attached to a Department from another tenant.
- CI PostgreSQL service, Prisma generate -> migrate deploy -> API test run.
- Schema drift detection should be reviewed before merge; migration SQL was authored from schema by inspection and must pass a fresh DB deploy and diff check.

## Cautions
This baseline assumes no existing tables. Never apply to an existing production DB with preexisting manually-created tables, and never use migrate reset on real user data.
A database FK test is defense-in-depth, not sufficient to prove API authorization for all future endpoints.
Do not classify the identity stack as production-secure: email verification, rate limiting, MFA, token rotation, request-level guard and audit remain unfinished.
CI run and Prisma schema/migration parity must be checked. Database integration tests use synthetic records only.

## Local verification
From repo root with Node 22, Postgres 16 and npm:
1. npm install
2. npm exec --workspace @nobet/api -- prisma generate
3. docker compose up -d postgres redis
4. Set DATABASE_URL=postgresql://nobet:localdev@localhost:55434/nobet?schema=public (the compose host port is 55434; use a disposable database for migration tests).
5. npm exec --workspace @nobet/api -- prisma migrate deploy
6. npm run check:boundaries && npm run typecheck && npm run build && npm run test:unit
7. npm run test:integration --workspace @nobet/api

On failure: preserve logs, compare schema with migration, fix in a reviewable commit. Do not mark complete based only on checked-in YAML.

## GitHub Actions verification checkpoint (2026-10-28)
- Workflow run 40717148632, job 122917821188: concluded FAILURE.
- GitHub API returned an empty job step list; downloadable logs returned BlobNotFound (404).
- Cannot attribute failure to app compilation/migration or infrastructure/billing with available evidence. Check Actions run page and Billing & plans; once steps run, collect actual errors and resolve.
- Tests and SQL migration are **authored but not passed**. No database migrated by this change.
- Before merging, verify fresh-db migration, Prisma-generated DDL parity, typecheck, build, unit and integration tests. On any discrepancy, correct baseline migration before real data is introduced.
