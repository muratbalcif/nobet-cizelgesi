# F4-03 Staging environment implementation plan

## Decisions

- Add an isolated Compose project with separate PostgreSQL 16/Redis services, named staging volumes and a private service network.
- Build the NestJS API and Next.js panel from repository source; run an additional private NestJS process with generation/outbox workers enabled because the current worker lifecycle is hosted in the API process. Do not claim a separate Python queue worker exists; Python CP-SAT remains a bounded child process.
- Run `prisma migrate deploy` once as a successful one-shot dependency before API/worker start. No reset, seed of production data or automatic rollback.
- Terminate TLS and enforce staging-only Basic authentication at Nginx. TLS files, htpasswd and all keys/passwords are operator-provisioned and ignored by Git. Add `noindex` headers/robots response.
- Add DB+Redis readiness for API and a web health route; Compose healthchecks use these endpoints.
- Generate synthetic-only seed data behind a dedicated command; add a smoke script that checks readiness, registration/login surface and workspace isolation without using a real account.

## Steps

1. Add/test dependency-aware API readiness and web liveness endpoints.
2. Add API, web and solver-runtime Dockerfiles; validate production builds.
3. Add isolated staging Compose, Nginx TLS/basic-auth configuration and secret-free example environment.
4. Add synthetic seed and staging smoke runbook; make CI validate Compose and build the images.
5. Run Compose config, Docker builds, smoke, API integration and web tests; record which checks require an actual staging host or externally provisioned secrets.
