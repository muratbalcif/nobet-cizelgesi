# F2-11 Solver end-to-end and performance checks

The API integration suite includes a real PostgreSQL → transactional outbox → Redis/BullMQ → Python CP-SAT worker path. Test records, staff names, workspace names, and credentials are generated synthetically and removed after each run.

## Local run

Prerequisites: Node 22, PostgreSQL with the repository migrations applied, Redis, Python 3.12, and `apps/solver/requirements.txt` installed. The test requires loopback database access and uses `DATABASE_URL` and `REDIS_URL` from the environment.

```sh
npm exec --workspace @nobet/api -- prisma migrate deploy
npm run build --workspace @nobet/api
npm run test:solver-e2e --workspace @nobet/api
```

To save the JSON performance report, set `F2_E2E_PERFORMANCE_REPORT_PATH` to a file path. The report contains per-job queue latency, solver runtime, end-to-end duration, scenario sizes and p95 values over the 20-staff and 50-staff runs. Solver child CPU time and peak resident memory are sampled by a test-only wrapper. The GitHub Actions API job also records whole-suite CPU time and peak RSS using `/usr/bin/time -v`, adds both reports to the step summary, and uploads them as an artifact.

The suite exercises 20 staff over 30 days and 50 staff over 31 days with three shifts per day, including concurrent workspaces, an approved absence, a missing qualification, a night shift, impossible capacity, transient worker retry and tenant-scoped reads. The separate snapshot integration test retains stale-revision and hard-rule checks. Performance values are reported for CI comparison; no staffing or solver latency SLA is assumed by this task.
