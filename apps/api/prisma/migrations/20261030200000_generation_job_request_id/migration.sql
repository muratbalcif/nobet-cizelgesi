-- Preserve request-to-generation tracing for newly created jobs.
-- Nullable by design: existing jobs remain valid and use a job-scoped fallback.
ALTER TABLE "GenerationJob" ADD COLUMN "requestId" VARCHAR(128);
