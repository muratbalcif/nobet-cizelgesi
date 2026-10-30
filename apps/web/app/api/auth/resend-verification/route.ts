import { resendVerificationRoute } from '@/server/auth-routes';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  return resendVerificationRoute(request);
}
