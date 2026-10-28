const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

test('distributed auth throttle increments atomically and can reset an expired window', async () => {
  const db = new PrismaClient();
  try {
    const key = createHash('sha256').update(randomUUID()).digest('hex');
    const increment = async () => {
      const rows = await db.$queryRaw`
        INSERT INTO "AuthThrottle" ("key", "hits", "windowEndsAt")
        VALUES (${key}, 1, NOW() + INTERVAL '15 minutes')
        ON CONFLICT ("key") DO UPDATE SET
          "hits" = CASE WHEN "AuthThrottle"."windowEndsAt" <= NOW() THEN 1 ELSE "AuthThrottle"."hits" + 1 END,
          "windowEndsAt" = CASE WHEN "AuthThrottle"."windowEndsAt" <= NOW() THEN NOW() + INTERVAL '15 minutes' ELSE "AuthThrottle"."windowEndsAt" END
        RETURNING "hits"
      `;
      return rows[0].hits;
    };
    const values = await Promise.all(Array.from({ length: 8 }, increment));
    assert.equal(Math.max(...values), 8);
    await db.authThrottle.update({ where: { key }, data: { windowEndsAt: new Date(Date.now() - 60000) } });
    assert.equal(await increment(), 1);
  } finally {
    await db.$disconnect();
  }
});
