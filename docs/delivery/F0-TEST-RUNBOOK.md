# Faz 0 — Local verification runbook
Date: 2026-10-28 | State: source committed, execution by maintainer required.

## Important
Run only against a **new, empty test database**. The baseline migration creates tables from scratch. Never use the user's production database, and do not run prisma migrate reset on real data.
CI is not accepted as green until GitHub Actions output confirms success and the schema-to-migration diff is reviewed.

## Prerequisites
- Node.js 22, npm 10+, Docker / Docker Compose, Git.
- Check out feature branch feat/healthcare-mvp-foundation.
- Do NOT use real employee information or real credentials while verifying.

## Local test commands
```bash
git checkout feat/healthcare-mvp-foundation
docker compose up -d postgres redis
export DATABASE_URL='postgresql://nobet:localdev@127.0.0.1:55434/nobet?schema=public'
F0_NEW_DB_CONFIRMED=YES bash scripts/f0-verify.sh
```

Note: the example compose database name is nobet and must be **empty**. If this database contains earlier application data, create a separate fresh test DB instead and point DATABASE_URL to it. The script refuses non-local DB hostnames.
All local test commands will exit nonzero on failure.

## API manual smoke (after passing script)
```bash
cd apps/api
DATABASE_URL='postgresql://nobet:localdev@127.0.0.1:55434/nobet?schema=public' npm run dev
# in a second terminal:
curl -i http://127.0.0.1:3000/v1/health
curl -i -X POST http://127.0.0.1:3000/v1/auth/register -H 'Content-Type: application/json' -d '{"email":"test-user@example.test","password":"long-test-password-123!"}'
```
Store returned accessToken and refreshToken privately and never post them in issues/logs. Access token lives about 15 minutes; refresh token rotates. Test POST /v1/workspaces with Authorization: Bearer <accessToken> and body {hospitalName, unitName}. Create a second synthetic account, verify cross-workspace GET returns HTTP 403 and logout invalidates first session.
Test GET /v1/workspaces without token returns 401.

## Acceptance matrix
- [ ] Prisma schema validates
- [ ] Baseline migration deploys onto empty PG 16
- [ ] Migrate status reports current
- [ ] TypeScript strict compilation and Nest build pass
- [ ] Domain boundary check passes
- [ ] Domain unit tests pass
- [ ] API + PostgreSQL integration tests pass (isolation, session revocation and rotation)
- [ ] Composite tenant FK test rejects cross-tenant reference
- [ ] Workspace audit + outbox integration test passes
- [ ] CI green with captured workflow logs
- [ ] Package-lock.json generated, committed and CI updated to npm ci
- [ ] Production security gates (email ownership, privileged MFA, retention, etc.) reviewed

## Remaining work / not automatic
The current session-based auth is a **pilot-oriented implementation**. Production rollout requires verified email ownership and recovery, appropriate MFA, safer browser token storage, security review, backup/restore and observability. PostgreSQL AuthThrottle provides atomic, shared login/signup/refresh attempt limits but its expired rows require periodic cleanup. Domain boundary scanner covers direct relative/import statements; deeper cyclic dependency checking should be added.
