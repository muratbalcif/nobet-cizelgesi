const test = require('node:test');
const assert = require('node:assert/strict');
const { ServiceUnavailableException, UnauthorizedException } = require('@nestjs/common');
const { HealthController } = require('../dist/app.module');

test('readiness requires PostgreSQL and Redis and returns only dependency status', async () => {
  const calls = [];
  const controller = new HealthController(
    { $queryRaw: async () => { calls.push('postgres'); return [{ '?column?': 1 }]; } },
    { checkConnection: async () => { calls.push('redis'); } },
    { isReady: () => true },
  );

  assert.deepEqual(await controller.ready(), { status: 'ready', service: 'nobet-api' });
  assert.deepEqual(calls, ['postgres', 'redis']);
});

test('readiness fails closed without exposing database or Redis errors', async () => {
  const controller = new HealthController(
    { $queryRaw: async () => { throw new Error('postgres://secret@host/db'); } },
    { checkConnection: async () => assert.fail('Redis must not be checked after PostgreSQL failure') },
    { isReady: () => true },
  );

  await assert.rejects(controller.ready(), (error) => {
    assert.ok(error instanceof ServiceUnavailableException);
    assert.equal(error.getStatus(), 503);
    assert.deepEqual(error.getResponse(), { status: 'not_ready', code: 'DEPENDENCY_NOT_READY' });
    return true;
  });
});

test('worker readiness is required when its process is configured to consume jobs', async () => {
  const original = process.env.GENERATION_WORKER_ENABLED;
  process.env.GENERATION_WORKER_ENABLED = 'true';
  try {
    const controller = new HealthController(
      { $queryRaw: async () => [{ '?column?': 1 }] },
      { checkConnection: async () => {} },
      { isReady: () => false },
    );
    await assert.rejects(controller.ready(), (error) => error instanceof ServiceUnavailableException && error.getStatus() === 503);
  } finally {
    if (original === undefined) delete process.env.GENERATION_WORKER_ENABLED;
    else process.env.GENERATION_WORKER_ENABLED = original;
  }
});

test('liveness does not depend on downstream services', () => {
  const controller = new HealthController({}, {}, {});
  assert.deepEqual(controller.check(), { status: 'ok', service: 'nobet-api', pilot: 'healthcare' });
});


test('metrics refreshes queue gauges and returns Prometheus text', async () => {
  const controller = new HealthController({}, { refreshMetrics: async () => {}, checkConnection: async () => {} }, {});
  const text = await controller.metrics({ headers: {} });
  assert.match(text, /# TYPE http_requests_total counter/u);
  assert.ok(text.includes('generation_queue_depth{state=\"waiting\"}')); 
});

test('production metrics require the configured bearer token', async () => {
  const originalEnv = process.env.NODE_ENV;
  const originalToken = process.env.METRICS_BEARER_TOKEN;
  process.env.NODE_ENV = 'production';
  process.env.METRICS_BEARER_TOKEN = 'synthetic-test-secret';
  const controller = new HealthController({}, { refreshMetrics: async () => {}, checkConnection: async () => {} }, {});
  try {
    await assert.rejects(controller.metrics({ headers: { authorization: 'Bearer wrong' } }), (error) => error instanceof UnauthorizedException);
    assert.match(await controller.metrics({ headers: { authorization: 'Bearer synthetic-test-secret' } }), /http_requests_total/u);
  } finally {
    if (originalEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = originalEnv;
    if (originalToken === undefined) delete process.env.METRICS_BEARER_TOKEN; else process.env.METRICS_BEARER_TOKEN = originalToken;
  }
});


test('metrics remain available when Redis queue gauges cannot refresh', async () => {
  const controller = new HealthController({}, { refreshMetrics: async () => { throw new Error('redis://secret'); }, checkConnection: async () => {} }, {});
  const text = await controller.metrics({ headers: {} });
  assert.match(text, /http_requests_total/u);
});
