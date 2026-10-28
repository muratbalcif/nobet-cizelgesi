-- Keep the atomic shared rate-limit table available without rewriting the
-- already-applied baseline migration. Existing throttle buckets are preserved.
CREATE TABLE IF NOT EXISTS "AuthThrottle" (
  "key" TEXT NOT NULL,
  "hits" INTEGER NOT NULL DEFAULT 0,
  "windowEndsAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthThrottle_pkey" PRIMARY KEY ("key")
);

CREATE INDEX IF NOT EXISTS "AuthThrottle_windowEndsAt_idx" ON "AuthThrottle"("windowEndsAt");
