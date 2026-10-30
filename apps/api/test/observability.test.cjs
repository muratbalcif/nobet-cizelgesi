const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStructuredLogRecord } = require('../dist/shared/observability/structured-log');
const { ObservabilityMetrics } = require('../dist/shared/observability/observability-metrics');

test('structured log emits only safe allowlisted fields', () => {
  const record = createStructuredLogRecord('info', 'generation.worker.failed', {
    requestId: 'req-12345678', correlationId: 'corr-12345678', jobId: 'job-1', errorCode: 'ENGINE_ERROR',
    route: '/v1/workspaces/12345678-1234-1234-1234-123456789abc/employees',
    tenantId: 'workspace-secret', employeeName: 'Synthetic Person', email: 'staff@example.test', nationalId: '12345678901',
    sessionToken: 'secret-token', roster: { assignments: ['private'] }, arbitrary: 'unexpected',
  });
  assert.match(record.timestamp, /^\d{4}-\d{2}-\d{2}T/u);
  delete record.timestamp;
  assert.deepEqual(record, {
    level: 'info', event: 'generation.worker.failed', requestId: 'req-12345678', correlationId: 'corr-12345678',
    jobId: 'job-1', errorCode: 'ENGINE_ERROR', route: '/v1/workspaces/:id/employees',
  });
});

test('metrics use bounded labels and omit workspace identity', () => {
  const metrics = new ObservabilityMetrics();
  metrics.observeHttp({ method: 'get', route: '/v1/workspaces/:id/schedules/calendar', status: 200, durationSeconds: 0.25 });
  metrics.observeGeneration({ outcome: 'failed', errorCode: 'ENGINE_ERROR', queueDelaySeconds: 2, solverDurationSeconds: 3 });
  metrics.observeGeneration({ outcome: 'idempotency_replay' });
  metrics.setQueueDepth({ waiting: 4, active: 1, delayed: 2, failed: 0 });
  metrics.observeHttp({ method: 'GET', route: '/v1/workspaces/12345678-1234-1234-1234-123456789abc/employees', status: 200, durationSeconds: 0.01 });
  const text = metrics.render();
  assert.ok(text.includes('route="/v1/workspaces/:id/employees"'));
  assert.match(text, /http_requests_total\{method="GET",route="\/v1\/workspaces\/:id\/schedules\/calendar",status_class="2xx"\} 1/u);
  assert.match(text, /generation_solver_duration_seconds_count\{outcome="failed"\} 1/u);
  assert.match(text, /generation_events_total\{outcome=\"idempotency_replay\",error_code=\"none\"\} 1/u);
  assert.match(text, /generation_queue_depth\{state="waiting"\} 4/u);
  assert.doesNotMatch(text, /tenant|workspace-secret|employeeName|staff@example/u);
});

test('unsafe route and error labels are normalized before metrics are recorded', () => {
  const metrics = new ObservabilityMetrics();
  metrics.observeHttp({ method: 'weird value', route: '/v1/workspaces/real-id/employees/person-name', status: 500, durationSeconds: 0.1 });
  metrics.observeGeneration({ outcome: 'other', errorCode: 'staff@example.test', queueDelaySeconds: 0, solverDurationSeconds: 0 });
  const text = metrics.render();
  assert.doesNotMatch(text, /real-id|person-name|staff@example/u);
  assert.match(text, /route="unmatched"/u);
  assert.match(text, /error_code="UNKNOWN"/u);
});
