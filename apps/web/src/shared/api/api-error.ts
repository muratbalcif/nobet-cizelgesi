export class ApiProblemError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly correlationId?: string,
  ) {
    super(code);
    this.name = 'ApiProblemError';
  }
}

interface ApiProblemBody {
  code?: unknown;
  correlationId?: unknown;
}

function isSafeCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value);
}

function readCorrelationId(body: ApiProblemBody, response: Response): string | undefined {
  if (typeof body.correlationId === 'string' && body.correlationId.length <= 128) return body.correlationId;
  const header = response.headers.get('x-correlation-id');
  return header && header.length <= 128 ? header : undefined;
}

export async function parseApiResponse<T>(response: Response): Promise<T> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new ApiProblemError(502, 'INVALID_API_RESPONSE', response.headers.get('x-correlation-id') ?? undefined);
    }
    throw new ApiProblemError(
      response.status,
      'REQUEST_FAILED',
      response.headers.get('x-correlation-id') ?? undefined,
    );
  }

  if (!response.ok) {
    const problem = typeof body === 'object' && body !== null ? body as ApiProblemBody : {};
    throw new ApiProblemError(
      response.status,
      isSafeCode(problem.code) ? problem.code : 'REQUEST_FAILED',
      readCorrelationId(problem, response),
    );
  }

  return body as T;
}
