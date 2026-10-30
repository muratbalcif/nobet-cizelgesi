const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CorrelationIdMiddleware } = require('../dist/shared/http/correlation-id.middleware');
const { observabilityMetrics } = require('../dist/shared/observability/observability-metrics');

test('correlation middleware preserves valid request and correlation IDs and observes route duration', () => {
  const middleware = new CorrelationIdMiddleware();
  const headers = {};
  let finish;
  const response = { statusCode: 200, setHeader: (name, value) => { headers[name] = value; }, once: (_event, listener) => { finish = listener; } };
  const request = { method: 'GET', baseUrl: '/workspaces', route: { path: '/:workspaceId/dashboard' }, headers: {
    'x-request-id': 'request-12345678', 'x-correlation-id': 'correlation-12345678',
  } };
  middleware.use(request, response, () => {});
  assert.equal(request.requestId, 'request-12345678');
  assert.equal(request.correlationId, 'correlation-12345678');
  assert.equal(headers['x-request-id'], 'request-12345678');
  assert.equal(headers['x-correlation-id'], 'correlation-12345678');
  assert.equal(typeof finish, 'function');
  finish();
  assert.ok(observabilityMetrics.render().includes('route=\"/v1/workspaces/:id/dashboard\"')); 
});

test('correlation middleware replaces invalid incoming identifiers', () => {
  const middleware = new CorrelationIdMiddleware();
  const headers = {};
  const response = { setHeader: (name, value) => { headers[name] = value; } };
  const request = { headers: { 'x-request-id': 'staff@example.test', 'x-correlation-id': 'authorization=secret' } };
  middleware.use(request, response, () => {});
  assert.match(request.requestId, /^[0-9a-f-]{36}$/u);
  assert.equal(request.correlationId, request.requestId);
  assert.equal(headers['x-request-id'], request.requestId);
});
