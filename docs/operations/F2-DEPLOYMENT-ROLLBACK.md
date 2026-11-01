# Faz 2 — Environment, deployment and rollback runbook

## Release boundary

The repository provides a local PostgreSQL/Redis Compose file and now includes a **staging-only** Compose stack in `infra/staging/compose.yaml`, API/web Dockerfiles, TLS ingress, one-shot Prisma migration, readiness probes and a synthetic fixture command. It is not a production deployment template and does not prove any external staging host has been provisioned. There is still no production secret manager configuration or verified restore/PITR procedure.

## Runtime environment

Use `.env.example` for local placeholders. Never copy those placeholder secrets into a shared or production environment. Provision values with an approved secret manager and restrict database, Redis and internal worker endpoints to the application network.

| Variable | Purpose | Handling |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection used by the NestJS API | Secret; production DB account least-privilege. Migrations use the deploy role. |
| `REDIS_URL` | BullMQ transport | Secret/network-private in production; use TLS where supported. |
| `API_HOST`, `PORT` | NestJS bind address and port | Configure explicitly for the platform; do not bind a public interface without ingress controls. |
| `AUTH_RATE_LIMIT_SECRET` | One-way auth rate-limit subject hashing | Random secret, at least 32 characters; rotate with an intentional rate-limit window reset plan. |
| `API_INTERNAL_BASE_URL` | Next server-side API base | Internal address only; never expose it as a public browser variable. |
| `FIREBASE_PROJECT_ID` | Firebase ID-token verifier's required audience | Public project identifier; must match the web Firebase project. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Firebase Admin SDK credentials for revocation checking | Path to a service-account credential mounted outside the repository; never commit the key. Use workload identity/ADC on supported hosting. |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` | Firebase Web Auth client configuration | Public client configuration, not authorization. These values are bundled during the Next.js build and must match the API's `FIREBASE_PROJECT_ID`. |
| `APP_BASE_URL` | Email verification/reset links | Must be the approved HTTPS origin outside local development. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Verification and recovery email transport | SMTP credentials are secrets; verify delivery and TLS before enabling registration. |
| `GENERATION_WORKER_ENABLED`, `GENERATION_WORKER_CONCURRENCY` | Enables the API-hosted BullMQ worker and generation outbox relay | Keep disabled until Redis, solver runtime and limits are configured; scale concurrency against measured resources. |
| `GENERATION_JOB_MAX_ATTEMPTS`, `GENERATION_JOB_TIMEOUT_SECONDS` | Retry and job deadline policy | Set finite, reviewed limits; do not interpret retry as hard-rule relaxation. |
| `SOLVER_PYTHON_BIN`, `SOLVER_SCRIPT_PATH` | Python interpreter and solver entry point | Pin the deployed interpreter/image and solver revision. Python receives no DB credentials. |
| `SOLVER_MAX_CPU_SECONDS`, `SOLVER_MAX_MEMORY_MB` | Solver subprocess resource limits | Keep bounded; Linux additionally applies process limits. Other OSes rely on CP-SAT limits and API timeout termination. |
| `SOLVER_SNAPSHOT_ENCRYPTION_KEY`, `SOLVER_SNAPSHOT_ENCRYPTION_KEY_ID` | AES-256-GCM snapshot encryption | Key must be base64 encoding of exactly 32 random bytes; keep old key IDs available for retained snapshots during rotation. |
| `SOLVER_SNAPSHOT_RETENTION_DAYS` | Encrypted snapshot retention period | Set to the approved data-retention policy; expired snapshots are purged while job history remains. |
| `SOLVER_HISTORICAL_WORKLOAD_DAYS` | Historical burden window | Defaults to 90 days; institution configuration and lawful policy remain operator-owned. |
| `SOLVER_WORKER_TOKEN` | Private API token used by worker to fetch a snapshot | Random secret of at least 32 characters; never send it to the Python child process. |
| `OUTBOX_WORKER_ENABLED`, `OUTBOX_WEBHOOK_URL`, `OUTBOX_WEBHOOK_TOKEN` | Optional general webhook relay | Enable only with an authorized HTTPS destination and secret; generation relay is managed separately. |

`NEXT_DIST_DIR` is a build/test isolation option, not a secret. `WEB_BASE_URL` is used by the web smoke test only. Do not prefix internal values with `NEXT_PUBLIC_`.

Enable Email/Password sign-in and configure Firebase's email verification
template and authorized application domain in the Firebase Console before use.
Firebase email/password sign-in creates the identity at Firebase, sends Firebase's
email verification link, and exchanges a verified Firebase ID token through the
same-origin Next.js proxy. The API verifies the token and then issues its existing
opaque, rotating HttpOnly application session. Workspace membership and roles
remain database-derived. Existing local-password accounts continue to use the
legacy API login path during migration. Apply the additive
`20261031030000_firebase_identity` migration before enabling Firebase sessions;
it preserves existing password hashes and only makes the hash nullable for new
Firebase-only users. Keep Firebase Admin credentials available to the API so it
can reject revoked tokens.

The web registration and verification-resend screens send verification mail
through Firebase Authentication directly; they do not use SMTP. Production
web images must be built with `PRODUCTION_FIREBASE_WEB_*` values because
Next.js embeds `NEXT_PUBLIC_*` settings in the client bundle. The production API
uses `PRODUCTION_FIREBASE_PROJECT_ID` and a read-only mounted Admin SDK service
account file to verify ID tokens and revocation status.

The Firebase identity migration is forward-only after Firebase-only users are
created. Rolling the application binary back does not require reverting this
additive schema, but do not drop `firebaseUid` or restore `passwordHash NOT NULL`
while Firebase-only accounts exist. A database rollback requires a verified
restore or a separately reviewed migration that first gives every affected user
an approved credential; never synthesize password hashes.

## Isolated staging installation

Staging is a separate Compose project with dedicated PostgreSQL and Redis
containers, named `nobet-staging-*` volumes, internal-only API/worker/DB/Redis
ports, and an Nginx-only ingress. It must use a separate host or VM, separate
backup target, separate keys and unique credentials. Do not attach production
volumes, copy production database snapshots, reuse Redis, or forward production
credentials. PostgreSQL and Redis live only on an internal Docker network;
API/worker also join a separate egress network for configured email delivery.
No database or Redis port is published on the host.
The web-to-API hop uses HTTP only on the private Compose `backend` network, with
`API_INTERNAL_ALLOW_HTTP=true` explicitly enabled for that route. Keep the API
port private and do not attach untrusted containers to the backend network;
the public staging ingress remains HTTPS-only.

1. Install Docker Compose v2 and provision a staging-only hostname, firewall/VPN
   access, TLS certificate/key, an Nginx htpasswd file, and an Nginx IP/CIDR
   allowlist outside this repo. The mounted allowlist must include approved VPN
   or pilot IP ranges and end in `deny all;`. Restrict host ports to the pilot
   team; IP allowlisting and Basic Auth are additional staging gates, not an
   identity provider.
2. Copy `infra/staging/.env.staging.example` to an operator-controlled
   `infra/staging/.env.staging` file (`chmod 600`). Replace every placeholder.
   Generate independent secrets with a secret manager or `openssl rand -hex 32`;
   make the encryption key a distinct base64 32-byte value. URL-encode DB/Redis
   passwords in the connection URLs. Never commit the filled file.
3. Check the generated Compose configuration without printing its values to
   logs, then build and start the isolated stack:

   ```sh
   docker compose --env-file infra/staging/.env.staging -f infra/staging/compose.yaml config --quiet
   docker compose --env-file infra/staging/.env.staging -f infra/staging/compose.yaml build
   docker compose --env-file infra/staging/.env.staging -f infra/staging/compose.yaml up -d
   docker compose --env-file infra/staging/.env.staging -f infra/staging/compose.yaml ps
   ```

   `migrate` runs `prisma migrate deploy` once. API, worker and web wait for
   migration/dependency readiness. Do not use `migrate reset` or `migrate dev`.
   PostgreSQL and Redis have no host-published ports. Web/API are reachable only
   through Nginx; the worker service has no published port.
4. Create or update the demo account only with synthetic `.invalid` email and
   a password stored in the operator secret manager. Seed is opt-in and
   idempotent; it creates eight `Demo Personel` rows, two demo shift types,
   owner membership, and an audit/outbox record. It does not seed patients,
   real staff, leave reasons, or published schedules:

   ```sh
   docker compose --env-file infra/staging/.env.staging -f infra/staging/compose.yaml \
     run --rm -e ALLOW_SYNTHETIC_STAGING_SEED=true \
     -e STAGING_SEED_EMAIL=demo.owner@staging.invalid \
     -e STAGING_SEED_PASSWORD="$STAGING_SEED_PASSWORD" api \
     npm run seed:staging --workspace @nobet/api
   ```

5. Verify API `/v1/health` (liveness), `/v1/health/ready` (PostgreSQL and Redis),
   web `/api/health`, `X-Robots-Tag: noindex` and an unauthenticated ingress
   `401`. Then run `scripts/staging-smoke.mjs` using the `.invalid` account and
   separately stored ingress Basic Auth credentials. The smoke checks login,
   workspace membership, synthetic staff visibility and denial of a foreign
   workspace ID. It never prints credentials or response bodies.
6. Review a non-PII solver job, audit/outbox delivery, generated draft and
   immutable publication manually before involving pilot users. This smoke is
   not a legal, clinical or production acceptance.

Encrypt the staging host disk and staging backup target at the storage layer;
Compose named volumes do not provide at-rest encryption. Use the staging-only
snapshot encryption key for application snapshot data and manage its rotation
separately from database/Redis credentials.

The worker runs the existing BullMQ `GenerationWorker` in a second isolated
NestJS process using the same API image, with HTTP port un-published. Python
CP-SAT is spawned as a bounded child process and receives only the verified
snapshot. A separate standalone Python queue service is not implemented.

### Local-only staging smoke prerequisites

Use a temporary self-signed TLS certificate whose SAN matches the test ingress hostname,
temporary htpasswd credentials and a temporary env file outside Git. Set
`NODE_EXTRA_CA_CERTS` to the temporary certificate when running the Node smoke
script. Use empty disposable staging volumes. This local exercise does not
validate a real DNS name, public certificate, firewall, secret manager, backup
restore, mail provider, monitoring, or production-like resource limits.

## Local clean verification

Use a **new disposable database**. Do not point migration or integration tests at an existing developer or production database: the snapshot-retention integration case intentionally purges expired rows. The test suite creates synthetic users/workspaces only and cleans those fixtures.

```sh
npm ci --no-audit --no-fund
npm exec --workspace @nobet/api -- prisma generate
npm exec --workspace @nobet/api -- prisma migrate deploy
npm exec --workspace @nobet/api -- prisma migrate status
npm exec --workspace @nobet/api -- prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
npm run check
python3 -m pip install -r apps/solver/requirements.txt
(cd apps/solver && python3 -m unittest discover -s tests -v)
npm run test:integration --workspace @nobet/api
```

CI performs these tests against ephemeral PostgreSQL 16 and Redis 7. It is the supported clean migration test; it does not require `prisma migrate reset`.

## Deployment sequence when a platform is approved

1. Review the exact commit, lockfile, workflow results, all SQL in new migrations and the database/schema drift result.
2. Confirm a recent encrypted backup and a tested recovery path with the database operator. No backup or restore proof is currently supplied by this repository.
3. Configure secrets and internal networking; keep worker and webhook processing disabled until readiness checks pass.
4. Build and deploy an immutable API/web/solver artifact. The API runs `prisma migrate deploy` as a controlled release step; never run `migrate dev` in production.
5. Verify health, API authentication, workspace authorization, outbox relay, Redis job processing and a synthetic non-PII solver job in staging.
6. Enable generation workers with a bounded concurrency. Watch queue latency, solver p95, timeout/UNKNOWN/INFEASIBLE rates, outbox lag, memory and stale-result rejection.
7. Promote only after a human reviews the report and the application policy owner confirms institution-specific rules. Solver success is not a legal-compliance attestation or hospital approval.

## Rollback and migration recovery

Prisma migrations are forward-only. Do not delete migration history, edit an applied migration, run `migrate reset`, or attempt an improvised down migration against retained data.

- **Application-only regression:** stop new solver generation, preserve job/outbox/audit evidence, and roll back to the previous immutable application artifact only if it is compatible with the already-expanded schema. Re-enable workers after health checks.
- **Migration fails before completion:** stop the release. Capture the error and inspect `prisma migrate status` and `_prisma_migrations`; do not mark a migration applied by hand. Prepare and review a forward corrective migration, test it on a fresh database and a restored copy, then retry.
- **A schema change cannot be corrected forward safely:** keep writes paused. Restore a verified backup/PITR point into an isolated database, compare tenants, published revisions, assignments, audit/outbox history and row counts, then obtain the data owner’s approval for a separately planned cutover. No automatic production restore is authorized by this runbook.
- **Solver regression:** disable generation, leave existing published revisions immutable, mark affected draft jobs failed with safe diagnostic codes, and redeploy the prior compatible artifact. Never silently relax hard rules.

This procedure is documented but not a substitute for a staging migration drill, backup restore test, or incident owner approval. Those remain release blockers.

## F4-04 Production Docker deployment

`infra/production/compose.yaml` defines a production-only Compose project. API,
solver worker and web are separate services; the worker uses the same API
release image with BullMQ/outbox processing enabled, while Python CP-SAT stays
a bounded child process. There is no change to the queue payload or database
contract. PostgreSQL and Redis are attached only to the internal backend
network. The only host-published service is the non-root TLS ingress on 80/443.

Production API/web/worker/ingress images use an explicit immutable release tag
(`sha-<full-commit>` or a signed version tag), never `latest`. The Compose file
builds those images locally if they are absent; CI validates and scans the
same image references. Before release, build and scan, then either push the
tagged images to the configured registry or transfer them through the approved
artifact channel. Record image digests with the release. Do not retag an old
image in place.

1. Provision a dedicated production host, DNS, TLS certificate/key at
   `PRODUCTION_TLS_DIR`, firewall rules, encrypted disk/backup target, and
   operator secret storage. Supply the production-only environment file at
   `infra/production/.env.production` with mode 0600. Use unique DB, Redis,
   app/admin database, Redis, rate-limit, solver-token, snapshot-encryption,
   and SMTP credentials. Replace
   `PRODUCTION_IMAGE_TAG` with the full commit release tag. Do not use values
   from `.env.production.example`.
2. Confirm the `PRODUCTION_POSTGRES_VOLUME` and `PRODUCTION_REDIS_VOLUME` names
   are new to this installation and not shared with dev/staging. Verify a
   recent backup and restore procedure with the database operator. Preserve
   both named volumes during application updates; never run `docker compose
   down -v`, `volume prune`, `migrate reset`, or `migrate dev` on production.
3. Review image digests and migration SQL, render config without echoing secrets,
   then start the release:

   ```sh
   docker compose --env-file infra/production/.env.production -f infra/production/compose.yaml config --quiet
   docker compose --env-file infra/production/.env.production -f infra/production/compose.yaml build migrate api web ingress
   docker compose --env-file infra/production/.env.production -f infra/production/compose.yaml up -d
   docker compose --env-file infra/production/.env.production -f infra/production/compose.yaml ps
   ```

   `migrate` is a one-shot `prisma migrate deploy` dependency. It only applies
   pending reviewed migrations; it does not reset or delete data. Wait for all
   six runtime services and migration completion. Confirm API `/v1/health/ready`,
   web `/api/health`, ingress TLS, synthetic/non-PII solver job, outbox health,
   tenant isolation, and access logs using the approved operations process.
4. On first initialization, the Postgres entrypoint creates a restricted
   runtime role with table/sequence DML rights and schema usage. API and solver
   worker receive only `PRODUCTION_DATABASE_URL`; the one-shot migration gets
   the separate `PRODUCTION_MIGRATION_DATABASE_URL`. The init script only runs
   when the database volume is empty. When adopting an existing database,
   create/grant the runtime role using a reviewed operator procedure before
   rollout; never rely on init scripts to alter an existing volume. Node
   services run as UID 1000 with read-only root filesystems and bounded
   `/tmp`/Next cache tmpfs. Nginx runs as UID 101. Postgres and Redis use their
   official entrypoint-managed service users; their only persistent mount is
   the named data volume. Redis AOF is enabled so queued BullMQ records survive
   Redis restarts; PostgreSQL remains the authoritative GenerationJob store.
   JSON logs rotate at 10 MiB × 5 files per container. Service restart policy
   is `unless-stopped`, with explicit stop grace periods for Nest/BullMQ drain.
5. For an application rollback, deploy the previously recorded API, web,
   ingress and migration image tags only if the old application is compatible
   with the expanded schema. Never roll back migration history or restore over
   the live database. If a migration has changed the schema incompatibly, pause
   writes and use a separately reviewed forward fix or isolated backup/PITR
   recovery plan. Published revisions, audit history and tenant data are never
   deleted by the application rollback procedure.

Local production Compose validation does not provide a production host, TLS
trust chain, firewall, secret manager, encrypted disks, backup/restore proof,
external monitoring, image registry publishing permissions or capacity profile.
Those must be verified by the production operator before launch.

### F4-04 local verification record (2026-10-30)

- Production Compose rendered cleanly and the production-policy checker passed:
  seven services, only ingress publishes host ports, backend network is
  internal, application filesystems are read-only, health/resource/restart/log
  policies are present, and PostgreSQL/Redis have named persistent volumes.
- Production Node, Python, PostgreSQL, Redis and Nginx base images are pinned to
  OCI manifest digests. Python solver libraries remain exact-version,
  hash-locked by `apps/solver/requirements.lock`.
- Docker began all four production image builds. Web and ingress images built;
  API compilation and hash-verified Python dependency installation completed,
  but BuildKit failed to commit its layer with `metadata_v2.db: read-only file
  system`. At the same time the host filesystem reported only 171 MiB free at
  99% capacity. I did not prune Docker data or remove user files. This prevented
  confirming the API/migration image and starting the disposable service stack.
  The build was attempted before explicit `FROM ...@sha256` syntax was added to
  the Dockerfiles; the pinned digests match the OCI index digests resolved in
  that attempt, but the final digest-pinned build was not rerun.
- No production or developer database was opened or modified; no migration was
  run in this task. Runtime health, HTTPS, and Redis/PostgreSQL restart
  persistence remain unverified until Docker storage is writable and the
  local disposable-stack smoke is rerun.

## F4-03 local verification record (2026-10-30)

- Built the API, migration and web images from this branch. API typecheck/build,
  web typecheck/build, API unit tests (165), web unit tests (77), solver Python
  unit/contract/property tests (41), and the targeted staging-health Playwright
  test (1) passed.
- Started the Compose stack with new, task-owned staging volumes. PostgreSQL 16
  and Redis 7 became healthy; `prisma migrate deploy` applied all 23 existing
  migrations to the empty staging database and subsequent deploys exited
  successfully with no pending work. API, solver-worker, web and ingress all
  reported healthy.
- The packaged opt-in seed ran successfully and idempotently. The synthetic
  workspace contains 8 demo nurses, 2 shift types, 6 weekday/weekend/holiday
  need rules, 1 checksummed RuleSetVersion, and one synthetic audit and outbox
  event each. No real staff records were copied.
- The HTTPS/Basic Auth smoke passed 10 checks: unauthenticated ingress denial,
  web health and noindex, synthetic login/session/workspace, staff, shift types,
  needs and checksum reads, plus denial of a foreign workspace request. The
  local Docker Desktop host did not accept connections on the published ports;
  smoke traffic was therefore run from a temporary client on the isolated
  staging Docker network. Do not treat this as public ingress validation.
- No remote staging server, DNS, public certificate, firewall/VPN policy, secret
  manager, SMTP provider, backup/restore, or production resource profile was
  available for verification. The local disposable staging containers and
  generated test secrets are not a provisioned pilot environment.
