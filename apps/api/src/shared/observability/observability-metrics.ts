const HTTP_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const SOLVER_BUCKETS = [1, 5, 10, 20, 30, 60, 120, 300, 600];
const QUEUE_BUCKETS = [0.1, 0.5, 1, 5, 10, 30, 60, 120, 300];
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const ERROR_CODES = new Set(['ENGINE_ERROR', 'SOLVER_TIMEOUT', 'SOLVER_INVALID_INPUT', 'STALE_REVISION', 'GENERATION_FAILED', 'DEPENDENCY_NOT_READY', 'GENERATION_JOB_NOT_FOUND', 'GENERATION_ATTEMPTS_EXHAUSTED', 'GENERATION_ENQUEUE_FAILED', 'REDIS_METRICS_REFRESH_FAILED']);
const OUTCOMES = new Set(['queued', 'running', 'completed', 'failed', 'cancelled', 'retry', 'dead_letter', 'idempotency_replay']);
const ROUTES = new Set([
  '/v1/health', '/v1/health/ready', '/v1/health/metrics',
  '/v1/auth/register', '/v1/auth/login', '/v1/auth/refresh', '/v1/auth/verify-email', '/v1/auth/resend-verification',
  '/v1/auth/password/forgot', '/v1/auth/password/reset', '/v1/auth/logout',
  '/v1/workspaces', '/v1/workspaces/:id', '/v1/workspaces/:id/dashboard', '/v1/workspaces/:id/schedules',
  '/v1/workspaces/:id/schedules/:id', '/v1/workspaces/:id/schedules/:id/generate', '/v1/workspaces/:id/schedules/:id/revisions',
  '/v1/workspaces/:id/schedules/:id/revisions/compare', '/v1/workspaces/:id/schedules/:id/revisions/:id/prepare-shifts',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/assignments', '/v1/workspaces/:id/schedules/:id/revisions/:id/assignments/clear',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/shifts/clear', '/v1/workspaces/:id/schedules/:id/revisions/:id/transitions',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/publish', '/v1/workspaces/:id/schedules/:id/revisions/:id/pdf',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/xlsx', '/v1/workspaces/:id/schedules/:id/revisions/:id/published',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/published/pdf', '/v1/workspaces/:id/schedules/:id/revisions/:id/published/xlsx',
  '/v1/workspaces/:id/schedules/calendar', '/v1/workspaces/:id/schedules/calendar/clear', '/v1/workspaces/:id/schedules/fairness',
  '/v1/workspaces/:id/generation-jobs/:id', '/v1/workspaces/:id/schedules/:id/revisions/:id/generation-jobs/:id',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/generation-jobs/:id/cancel',
  '/v1/workspaces/:id/employees', '/v1/workspaces/:id/employees/:id', '/v1/workspaces/:id/employees/imports',
  '/v1/workspaces/:id/employees/imports/preview', '/v1/workspaces/:id/leave-requests', '/v1/workspaces/:id/leave-requests/:id/decision',
  '/v1/workspaces/:id/availability', '/v1/workspaces/:id/availability/:id', '/v1/workspaces/:id/availability/solver-input',
  '/v1/workspaces/:id/temporary-staffing/people', '/v1/workspaces/:id/temporary-staffing/people/:id/requests',
  '/v1/workspaces/:id/temporary-staffing/requests/:id/confirm', '/v1/workspaces/:id/temporary-staffing/requests/:id/cancel',
  '/v1/workspaces/:id/rule-set', '/v1/workspaces/:id/rule-set/versions', '/v1/workspaces/:id/shift-types',
  '/v1/workspaces/:id/shift-types/:id', '/v1/workspaces/:id/shift-types/:id/active', '/v1/workspaces/:id/shift-needs/rules',
  '/v1/workspaces/:id/shift-needs/rules/:id', '/v1/workspaces/:id/shift-needs/rules/:id/active',
  '/v1/workspaces/:id/shift-plan/daily-needs', '/v1/workspaces/:id/holidays', '/v1/workspaces/:id/holidays/:id',
  '/v1/workspaces/:id/holidays/:id/active', '/v1/internal/solver-snapshots/:id/read',
  '/v1/workspaces/:id/schedules/:id/revisions/:id/solver-snapshots',
]);

type Histogram = { count: number; sum: number; buckets: Map<number, number> };

export class ObservabilityMetrics {
  private readonly httpCounts = new Map<string, number>();
  private readonly httpDurations = new Map<string, Histogram>();
  private readonly generationCounts = new Map<string, number>();
  private readonly queueDurations = new Map<string, Histogram>();
  private readonly solverDurations = new Map<string, Histogram>();
  private readonly queueDepth = new Map<string, number>([['waiting', 0], ['active', 0], ['delayed', 0], ['failed', 0]]);

  observeHttp(input: { method: string; route: string; status: number; durationSeconds: number }): void {
    const method = METHODS.has(input.method.toUpperCase()) ? input.method.toUpperCase() : 'OTHER';
    const normalizedRoute = input.route.replace(/^\/(?:v1\/)+/u, '/').replace(/:[A-Za-z][A-Za-z0-9_]*/gu, ':id').replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu, ':id');
    const canonicalRoute = normalizedRoute.startsWith('/v1/') ? normalizedRoute : `/v1${normalizedRoute.startsWith('/') ? normalizedRoute : `/${normalizedRoute}`}`;
    const route = ROUTES.has(canonicalRoute) ? canonicalRoute : 'unmatched';
    const statusClass = `${Math.floor(Math.max(0, Math.min(599, input.status)) / 100)}xx`;
    const key = `${method}\u0000${route}\u0000${statusClass}`;
    this.httpCounts.set(key, (this.httpCounts.get(key) ?? 0) + 1);
    observeHistogram(this.httpDurations, key, input.durationSeconds, HTTP_BUCKETS);
  }

  observeGeneration(input: { outcome: string; errorCode?: string; queueDelaySeconds?: number; solverDurationSeconds?: number }): void {
    const outcome = OUTCOMES.has(input.outcome) ? input.outcome : 'other';
    const code = input.errorCode ? (ERROR_CODES.has(input.errorCode) ? input.errorCode : 'UNKNOWN') : 'none';
    const key = `${outcome}\u0000${code}`;
    this.generationCounts.set(key, (this.generationCounts.get(key) ?? 0) + 1);
    if (input.queueDelaySeconds !== undefined) observeHistogram(this.queueDurations, outcome, input.queueDelaySeconds, QUEUE_BUCKETS);
    if (input.solverDurationSeconds !== undefined) observeHistogram(this.solverDurations, outcome, input.solverDurationSeconds, SOLVER_BUCKETS);
  }

  setQueueDepth(values: { waiting: number; active: number; delayed: number; failed: number }): void {
    for (const state of ['waiting', 'active', 'delayed', 'failed'] as const) this.queueDepth.set(state, nonNegative(values[state]));
  }

  render(): string {
    const lines = [
      '# HELP http_requests_total Total HTTP requests.', '# TYPE http_requests_total counter',
      ...[...this.httpCounts].map(([key, value]) => `http_requests_total{${httpLabels(key)}} ${value}`),
      '# HELP http_request_duration_seconds HTTP request duration.', '# TYPE http_request_duration_seconds histogram',
      ...renderHistograms('http_request_duration_seconds', this.httpDurations, HTTP_BUCKETS, httpLabels),
      '# HELP generation_events_total Generation job lifecycle events.', '# TYPE generation_events_total counter',
      ...[...this.generationCounts].map(([key, value]) => `generation_events_total{${generationLabels(key)}} ${value}`),
      '# HELP generation_queue_delay_seconds Time a generation job waits before solver execution.', '# TYPE generation_queue_delay_seconds histogram',
      ...renderHistograms('generation_queue_delay_seconds', this.queueDurations, QUEUE_BUCKETS, (key) => `outcome="${escapeLabel(key)}"`),
      '# HELP generation_solver_duration_seconds Solver process duration.', '# TYPE generation_solver_duration_seconds histogram',
      ...renderHistograms('generation_solver_duration_seconds', this.solverDurations, SOLVER_BUCKETS, (key) => `outcome="${escapeLabel(key)}"`),
      '# HELP generation_queue_depth BullMQ queue depth by state.', '# TYPE generation_queue_depth gauge',
      ...[...this.queueDepth].map(([state, value]) => `generation_queue_depth{state="${state}"} ${value}`),
    ];
    return `${lines.join('\n')}\n`;
  }
}

export const observabilityMetrics = new ObservabilityMetrics();

function observeHistogram(target: Map<string, Histogram>, key: string, value: number, buckets: number[]): void {
  const safeValue = nonNegative(value);
  const histogram = target.get(key) ?? { count: 0, sum: 0, buckets: new Map<number, number>() };
  histogram.count += 1;
  histogram.sum += safeValue;
  for (const bucket of buckets) if (safeValue <= bucket) histogram.buckets.set(bucket, (histogram.buckets.get(bucket) ?? 0) + 1);
  target.set(key, histogram);
}

function renderHistograms(name: string, values: Map<string, Histogram>, bounds: number[], labels: (key: string) => string): string[] {
  const lines: string[] = [];
  for (const [key, histogram] of values) {
    for (const bound of bounds) lines.push(`${name}_bucket{${labels(key)},le="${bound}"} ${histogram.buckets.get(bound) ?? 0}`);
    lines.push(`${name}_bucket{${labels(key)},le="+Inf"} ${histogram.count}`);
    lines.push(`${name}_sum{${labels(key)}} ${histogram.sum}`);
    lines.push(`${name}_count{${labels(key)}} ${histogram.count}`);
  }
  return lines;
}

function httpLabels(key: string): string {
  const [method, route, status] = key.split('\u0000');
  return `method="${escapeLabel(method)}",route="${escapeLabel(route)}",status_class="${status}"`;
}
function generationLabels(key: string): string {
  const [outcome, error] = key.split('\u0000');
  return `outcome="${outcome}",error_code="${error}"`;
}
function escapeLabel(value: string): string { return value.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"').replace(/\n/gu, '\\n'); }
function nonNegative(value: number): number { return Number.isFinite(value) ? Math.max(0, value) : 0; }
