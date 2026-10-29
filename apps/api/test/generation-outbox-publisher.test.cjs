const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GenerationOutboxPublisher } = require('../dist/modules/optimization/infrastructure/generation-outbox-publisher');

const event = (eventType, payload) => ({ eventId: 'event-1', organizationId: 'tenant-a', aggregateType: 'GenerationJob', aggregateId: 'job-a', eventType, payload,
  correlationId: 'correlation-a', requestId: 'request-a', attempts: 0 });

test('generation outbox publisher queues only stable references, never snapshot payloads', async () => {
  const messages = [];
  const http = { publish: async () => assert.fail('generation events must not use the generic webhook') };
  const publisher = new GenerationOutboxPublisher({ enqueue: async (message) => messages.push(message) }, http);
  const ref = { jobId: 'job-a', deliveryId: 'job-a', tenantId: 'tenant-a', revisionId: 'revision-a', snapshotHash: `sha256:${'a'.repeat(64)}` };
  await publisher.publish(event('generation.job.queued', ref));
  await publisher.publish(event('generation.job.queued', ref));
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[0], { ...ref, correlationId: 'correlation-a' });
  assert.equal(Object.hasOwn(messages[0], 'employees'), false);
});

test('generation outbox rejects malformed job identity and acknowledges internal terminal events', async () => {
  const messages = [];
  let webhookCalls = 0;
  const publisher = new GenerationOutboxPublisher({ enqueue: async (message) => messages.push(message) }, { publish: async () => { webhookCalls += 1; } });
  await assert.rejects(publisher.publish(event('generation.job.queued', { jobId: 'job-a', tenantId: 'tenant-a' })), /GENERATION_OUTBOX_PAYLOAD_INVALID/u);
  await publisher.publish(event('generation.job.completed', { jobId: 'job-a' }));
  assert.equal(messages.length, 0);
  assert.equal(webhookCalls, 0);
});
