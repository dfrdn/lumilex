import { NextResponse, type NextRequest } from 'next/server';
import { getClientIP } from '@/lib/audit';
import { handleRevokeRequest } from '@/lib/oauth/token';

/**
 * POST /api/oauth/revoke — RFC 7009 token revocation for a connected app
 * (docs/rfcs/0001-implementation-spec.md, G3).
 *
 * No session: the token names its installation and the client proves it is
 * that installation's app with a `private_key_jwt` assertion
 * (verifyClientAssertion, inside handleRevokeRequest). Always 200, whatever
 * the token was, so the endpoint says nothing about which tokens exist.
 */
export async function POST(req: NextRequest) {
  const form = new URLSearchParams(await req.text().catch(() => ''));
  const reply = await handleRevokeRequest(form, getClientIP(req));
  return NextResponse.json(reply.body, { status: reply.status, headers: { 'Cache-Control': 'no-store' } });
}
