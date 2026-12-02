import { NextResponse, type NextRequest } from 'next/server';
import { getClientIP } from '@/lib/audit';
import { handleTokenRequest } from '@/lib/oauth/token';

/**
 * POST /api/oauth/token — a connected app's code or refresh token for an
 * access token (docs/rfcs/0001-implementation-spec.md, G3; RFC 6749 §3.2).
 *
 * No session: the caller is established by its `private_key_jwt` client
 * assertion, verified against the keys its installation pinned at consent
 * (verifyClientAssertion, inside handleTokenRequest, before anything is
 * spent). Form-encoded, answered with RFC 6749 errors and `no-store`.
 */
export async function POST(req: NextRequest) {
  const type = req.headers.get('content-type') ?? '';
  const headers = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
  if (!type.startsWith('application/x-www-form-urlencoded')) {
    return NextResponse.json({ error: 'invalid_request', error_description: 'A form-encoded body.' }, { status: 400, headers });
  }
  const form = new URLSearchParams(await req.text());
  const reply = await handleTokenRequest(form, getClientIP(req));
  return NextResponse.json(reply.body, {
    status: reply.status,
    headers: {
      ...reply.headers,
      ...headers,
      ...(reply.status === 401 ? { 'WWW-Authenticate': 'Bearer realm="lumilex"' } : {}),
    },
  });
}
