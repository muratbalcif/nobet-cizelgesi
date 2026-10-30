import { apiFetch } from '../../../../src/server/api-client';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const response = await apiFetch('/health/ready', { method: 'GET' });
    return Response.json({ status: response.ok ? 'ready' : 'not_ready', service: 'nobet-web' }, {
      status: response.ok ? 200 : 503,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' },
    });
  } catch {
    return Response.json({ status: 'not_ready', service: 'nobet-web' }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' },
    });
  }
}
