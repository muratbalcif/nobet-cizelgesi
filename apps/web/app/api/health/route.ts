export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok', service: 'nobet-web' }, {
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow, noarchive' },
  });
}
