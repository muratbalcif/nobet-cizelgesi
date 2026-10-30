export type StructuredLogLevel = 'debug' | 'info' | 'warn' | 'error';

const SAFE_FIELDS = new Set([
  'requestId', 'correlationId', 'jobId', 'deliveryId', 'attempt', 'status', 'statusCode', 'method', 'route',
  'durationMs', 'queueDelayMs', 'solverDurationMs', 'errorCode', 'outcome', 'retry', 'bytes', 'capturedBytes',
  'stderrSha256', 'timeoutSeconds', 'progress', 'dependency', 'state', 'count',
]);
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/u;
const SAFE_ROUTE = /^\/(?:v1\/)?(?:health(?:\/ready|\/metrics)?|auth\/[a-z-]+|workspaces\/:id(?:\/[a-z0-9-]+)*(?:\/:id(?:\/[a-z0-9-]+)*)?)$/u;

export function createStructuredLogRecord(level: StructuredLogLevel, event: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  const safeEvent = /^[a-z][a-z0-9_.-]{1,95}$/u.test(event) ? event : 'operational.event';
  const record: Record<string, unknown> = { timestamp: new Date().toISOString(), level, event: safeEvent };
  for (const [key, value] of Object.entries(fields)) {
    if (!SAFE_FIELDS.has(key)) continue;
    const sanitized = safeField(key, value);
    if (sanitized !== undefined) record[key] = sanitized;
  }
  return record;
}

export function writeStructuredLog(level: StructuredLogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify(createStructuredLogRecord(level, event, fields));
  if (level === 'error') process.stderr.write(`${line}\n`);
  else process.stdout.write(`${line}\n`);
}

function safeRouteTemplate(value: string): string {
  const normalized = value.replace(/^\/(?:v1\/)+/u, '/').replace(/:[A-Za-z][A-Za-z0-9_]*/gu, ':id')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/giu, ':id');
  const route = normalized.startsWith('/v1/') ? normalized : `/v1${normalized.startsWith('/') ? normalized : `/${normalized}`}`;
  return SAFE_ROUTE.test(route) ? route : 'unmatched';
}

function safeField(key: string, value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (key === 'errorCode') return typeof value === 'string' && SAFE_CODE.test(value) ? value : 'UNKNOWN';
  if (key === 'route') return typeof value === 'string' ? safeRouteTemplate(value) : 'unmatched';
  if (key === 'method') return typeof value === 'string' && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(value.toUpperCase()) ? value.toUpperCase() : 'OTHER';
  if (key === 'status') return typeof value === 'string' && ['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'READY', 'NOT_READY'].includes(value) ? value : undefined;
  if (key === 'outcome') return typeof value === 'string' && ['queued', 'running', 'completed', 'failed', 'cancelled', 'retry', 'dead_letter', 'idempotency_replay'].includes(value) ? value : 'other';
  if (key === 'retry') return typeof value === 'boolean' ? value : undefined;
  if (key === 'stderrSha256') return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value) ? value : undefined;
  if (key === 'requestId' || key === 'correlationId' || key === 'jobId' || key === 'deliveryId') return typeof value === 'string' && SAFE_ID.test(value) ? value : undefined;
  if (key === 'dependency') return typeof value === 'string' && ['postgres', 'redis', 'worker'].includes(value) ? value : undefined;
  if (key === 'state') return typeof value === 'string' && ['waiting', 'active', 'delayed', 'failed'].includes(value) ? value : undefined;
  if (['attempt', 'statusCode', 'durationMs', 'queueDelayMs', 'solverDurationMs', 'bytes', 'capturedBytes', 'timeoutSeconds', 'progress', 'count'].includes(key)) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) / 1000 : undefined;
  }
  return undefined;
}
