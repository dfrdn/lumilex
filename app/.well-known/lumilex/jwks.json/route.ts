import { NextResponse } from 'next/server';
import { instanceJwks } from '@/lib/apps/signing-key';

/**
 * The public halves of this instance's signing keys, current and (during a
 * rotation) previous (docs/rfcs/0001-implementation-spec.md, H3). Public by
 * design: an app checks a panel's context against these, and holding them
 * lets nobody sign one. Empty when the instance has no APP_SIGNING_KEY.
 */
export function GET() {
  return NextResponse.json(instanceJwks(), { headers: { 'Cache-Control': 'public, max-age=300' } });
}
