# F4-04 Production Docker implementation plan

1. Inspect existing API/web images, staging Compose, health endpoints, worker shutdown hooks, CI image scans, and deployment ADRs.
2. Add production Compose, non-root TLS ingress, separate environment sample, private DB/Redis networking, persistent named volumes, restart/log/resource policies, healthchecks, and read-only application runtime mounts.
3. Preserve the API/BullMQ worker contract while running the worker as an isolated process; pin Python dependencies via the existing hash-locked requirements file.
4. Add immutable image tag conventions, production image scanning/Compose validation in CI, and production deployment/rollback/runbook guidance.
5. Build and start an isolated local production stack with synthetic fixtures; test service health and DB/BullMQ persistence across service restarts; clean only the task-created named volumes.
6. Run relevant build, Compose, smoke, security/config checks and report environmental limitations without claiming remote production rollout.
