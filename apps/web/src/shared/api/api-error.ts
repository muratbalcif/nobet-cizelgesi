export class ApiProblemError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly correlationId?: string,
    readonly requestId?: string,
  ) {
    super(code);
    this.name = 'ApiProblemError';
  }
}

interface ApiProblemBody {
  code?: unknown;
  correlationId?: unknown;
  requestId?: unknown;
}

function isSafeCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value);
}

function readCorrelationId(body: ApiProblemBody, response: Response): string | undefined {
  const value = typeof body.correlationId === 'string' ? body.correlationId : response.headers.get('x-correlation-id');
  return value && /^[A-Za-z0-9-]{8,64}$/u.test(value) ? value : undefined;
}

function readRequestId(body: ApiProblemBody, response: Response): string | undefined {
  const value = typeof body.requestId === 'string' ? body.requestId : response.headers.get('x-request-id');
  return value && /^[A-Za-z0-9-]{8,64}$/u.test(value) ? value : undefined;
}

export async function parseApiResponse<T>(response: Response): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new ApiProblemError(502, 'INVALID_API_RESPONSE', readCorrelationId({}, response), readRequestId({}, response));
    }
    throw new ApiProblemError(
      response.status,
      'REQUEST_FAILED',
      readCorrelationId({}, response),
      readRequestId({}, response),
    );
  }

  if (!response.ok) {
    const problem = typeof body === 'object' && body !== null ? body as ApiProblemBody : {};
    throw new ApiProblemError(
      response.status,
      isSafeCode(problem.code) ? problem.code : 'REQUEST_FAILED',
      readCorrelationId(problem, response),
      readRequestId(problem, response),
    );
  }

  return body as T;
}
