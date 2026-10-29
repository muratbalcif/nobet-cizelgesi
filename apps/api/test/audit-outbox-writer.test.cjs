const test = require('node:test');
const assert = require('node:assert/strict');
const { PrismaAuditOutboxWriter } = require('../dist/modules/audit/infrastructure/prisma-audit-outbox-writer');

const record = (availableAt) => ({
  eventId: 'event-1', actorId: 'actor-1', organizationId: 'tenant-1',
  action: 'GENERATION_RETRY', eventType: 'generation.job.retry',
  aggregateType: 'GenerationJob', aggregateId: 'job-1',
  correlationId: 'correlation-1', requestId: 'request-1', payload: { attempt: '2' },
  ...(availableAt ? { availableAt } : {}),
});

function fakeTransaction() {
  const writes = { audit: [], outbox: [] };
  return {
    writes,
    auditEvent: {
      create: async ({ data }) => writes.audit.push(data),
      createMany: async ({ data }) => writes.audit.push(...data),
    },
    outboxEvent: {
      create: async ({ data }) => writes.outbox.push(data),
      createMany: async ({ data }) => writes.outbox.push(...data),
    },
  };
}

for (const [name, append] of [
  ['append', (writer, tx, records) => writer.append(tx, records[0])],
  ['appendMany', (writer, tx, records) => writer.appendMany(tx, records)],
]) {
  test(`${name} stores retry availability on the outbox event only`, async () => {
    const availableAt = new Date('2026-10-29T12:00:00.000Z');
    const tx = fakeTransaction();
    await append(new PrismaAuditOutboxWriter(), tx, [record(availableAt)]);

    assert.equal(tx.writes.audit.length, 1);
    assert.equal(Object.hasOwn(tx.writes.audit[0], 'availableAt'), false);
    assert.equal(tx.writes.outbox.length, 1);
    assert.equal(tx.writes.outbox[0].availableAt.getTime(), availableAt.getTime());
  });
}

test('preserves typed export audit metadata in both audit and outbox records', async () => {
  const tx = fakeTransaction();
  const payload = { format: 'xlsx', revisionVersion: '4', fileSha256: 'abc123', fileBytes: 2048, publishedOnly: true };
  await new PrismaAuditOutboxWriter().append(tx, { ...record(), payload });

  assert.deepEqual(tx.writes.audit[0].payload, payload);
  assert.deepEqual(tx.writes.outbox[0].payload, payload);
});
