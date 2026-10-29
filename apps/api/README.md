# Nöbet API

Requires Node.js 22+, Docker and npm.

```bash
# from repository root
cp .env.example .env
docker compose up -d
npm ci
npm exec --workspace @nobet/api -- prisma generate
npm exec --workspace @nobet/api -- prisma migrate deploy
npm run check
npm run test:integration --workspace @nobet/api
npm run dev --workspace @nobet/api
```

The local PostgreSQL port is `55434`. Set `AUTH_RATE_LIMIT_SECRET` to a random value of at least 32 characters in deployed environments. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM`, and, when needed, `SMTP_USER` / `SMTP_PASSWORD` to deliver verification and password-reset messages. `APP_BASE_URL` is the origin used to build those links. The API loads the repository root `.env` file on startup.

Authentication routes:
- `POST /v1/auth/register` — creates a pending account and sends email verification.
- `POST /v1/auth/verify-email` and `POST /v1/auth/resend-verification` — verify or resend the one-time link.
- `POST /v1/auth/login`, `POST /v1/auth/refresh`, `POST /v1/auth/logout` — short-lived access credentials and rotating refresh credentials.
- `POST /v1/auth/password/forgot` and `POST /v1/auth/password/reset` — request and apply a one-time password reset.

Access tokens expire after 15 minutes; refresh tokens have a 30-day absolute lifetime and are rotated on use. PostgreSQL enforces per-route identity and client-IP limits using keyed hashes. The API remains an MVP: MFA, identity-provider integration and production mail-provider operations remain separate work.

Every API route is covered by a global, deny-by-default access guard. Controllers must explicitly mark routes public, authenticated-only, or tenant-scoped with a permission. Tenant roles are loaded from the active PostgreSQL membership on every tenant-scoped request; client-supplied role and tenant fields do not grant access. `OWNER` can manage and publish, `SCHEDULER` can edit, generate, and export but cannot publish/manage the workspace, and `VIEWER` can read only. Deactivate a membership to revoke tenant access immediately.

Workspace creation writes the workspace, owner membership, audit record, and outbox event in one PostgreSQL transaction. Audit and outbox payloads contain only the workspace ID; credentials, request bodies, and staff details are not written. API validation errors use a problem response with `code`, `requestId`, and `correlationId`; the response also carries `x-correlation-id`. Error logs contain route/method and stable error codes, not exception messages or request bodies.

To publish outbox events, configure `OUTBOX_WEBHOOK_URL` (HTTPS in deployed environments), optionally set `OUTBOX_WEBHOOK_TOKEN`, then set `OUTBOX_WORKER_ENABLED=true`. The worker retries delivery with bounded exponential backoff and moves events to `DEAD_LETTER` after five attempts. It sends the stable event ID as `Idempotency-Key`; webhook consumers must deduplicate on that key because delivery is at least once. The worker is disabled by default until a publisher endpoint is configured.
