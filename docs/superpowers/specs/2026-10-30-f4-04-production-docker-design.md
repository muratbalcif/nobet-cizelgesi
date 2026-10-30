# F4-04 Production Docker design

## Decisions

- Keep API, BullMQ solver worker, and Next.js web as separate services. API and solver worker use the same API image and separate process configuration; the existing BullMQ payload and bounded Python CP-SAT child process remain unchanged.
- Add a standalone `infra/production/compose.yaml` and production-only environment sample. Production uses its own Compose project, internal database/Redis network, named persistent volumes, and only an HTTPS ingress published to the host.
- Run Node services as the existing unprivileged `node` user with read-only root filesystems, tmpfs for runtime scratch/cache, dropped Linux capabilities, bounded CPU/memory/PIDs, init, graceful stop windows, healthchecks, and rotating JSON logs. Keep the official database images' entrypoint behavior intact while limiting their filesystem mounts to persistent data and runtime scratch.
- Use an Nginx TLS ingress with a non-root worker, no production robots directive, TLS-only app traffic, and no direct API/worker/DB/Redis host ports.
- Production references an explicit immutable release tag and has no implicit `latest`; migration is a successful one-shot `prisma migrate deploy` dependency. Roll back application images only to a schema-compatible prior release; data migrations remain forward-only.
- Reuse pinned, hash-locked Python solver requirements. Do not change solver contracts, database schema, audit records, tenant behavior, or published revisions.
- Extend CI to validate production Compose and scan the production-tagged app/migrator images. Local verification uses disposable task-owned volumes and synthetic data only.

## Operational guarantees and limits

- PostgreSQL named volume preserves application records; Redis AOF volume preserves BullMQ state through a Redis container restart. PostgreSQL remains the authoritative generation-job record.
- Compose resource limits provide container-level bounds; Python already gets per-process CPU/RAM limits and timeout termination from the API worker.
- Compose secrets are operator-mounted files where supported by the application configuration; existing application credentials are passed via a mode-0600 production env file. No credential values are committed.
- This repository can prove local container build, startup, health, and restart persistence. It cannot prove a real host's TLS certificates, firewall, secret manager, disk encryption, backup restore, monitoring, or capacity profile.

## Acceptance checks

- `docker compose config --quiet` succeeds with the secret-free example configuration.
- API, worker, web, ingress, PostgreSQL, Redis, and migration services start with healthy status; only ingress publishes ports.
- Restart the disposable production stack and verify synthetic DB records plus a BullMQ job survive Redis/API/worker restarts.
- Verify TypeScript/API/web builds and pinned Python package build remain reproducible; run the relevant Docker and service smoke checks.
