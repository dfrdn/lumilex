import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { validateBody } from '@/lib/validation';
import { ensureFeedToken, readFeedToken, rotateFeedToken } from '@/lib/calendar/feed';
import { firmBaseUrl } from '@/lib/firm/config';
import { logAudit, getClientIP } from '@/lib/audit';

/**
 * The signed-in user's own calendar feed URL.
 *
 * GET does not mint. A feed URL is a bearer credential that works forever once
 * it exists, so one is created when the person asks for it and not merely
 * because they opened Settings — otherwise every account in the firm carries a
 * live, unused key to its own calendar.
 *
 * The token itself is read and written through the service-role client:
 * calendar_feed_tokens is deny-by-default under RLS, and every query here is
 * pinned to the caller's own person_id. The table holds the token's hash and a
 * sealed copy (lib/calendar/feed-token.ts); GET opens the copy to show the
 * URL, and a copy that does not open is `unreadable` — the page offers a new
 * link — never a 500.
 */

const actionSchema = z.object({ action: z.enum(['create', 'rotate']) });

async function feedUrl(firmId: string, token: string): Promise<string> {
  return `${await firmBaseUrl(firmId)}/api/calendar/${token}.ics`;
}

export async function GET() {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const link = await readFeedToken(session.firmId, session.user.notionUserId);
  const times = link.state === 'none' ? null : link;

  return NextResponse.json({
    url: link.state === 'ok' ? await feedUrl(session.firmId, link.token) : null,
    unreadable: link.state === 'unreadable',
    createdAt: times?.createdAt ?? null,
    rotatedAt: times?.rotatedAt ?? null,
    lastAccessedAt: times?.lastAccessedAt ?? null,
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, actionSchema);
  if (!validation.success) return validation.response;

  const personId = session.user.notionUserId;
  const firmId = session.firmId;
  const { action } = validation.data;

  const token =
    action === 'rotate'
      ? await rotateFeedToken(firmId, personId)
      : await ensureFeedToken(firmId, personId);

  if (!token) {
    return NextResponse.json(
      { error: 'Your feed link can’t be shown any more. Replace it to get a new one.', code: 'feed_unreadable' },
      { status: 409 },
    );
  }

  logAudit({
    firmId,
    entityType: 'TeamMember',
    entityId: personId,
    action: action === 'rotate' ? 'calendar_feed_rotated' : 'calendar_feed_created',
    performedBy: personId,
    ipAddress: getClientIP(req),
  });

  return NextResponse.json({ url: await feedUrl(firmId, token) });
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const personId = session.user.notionUserId;

  const { error } = await getServiceDbForFirm(session.firmId)
    .from('calendar_feed_tokens')
    .delete()
    .eq('person_id', personId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  logAudit({
    firmId: session.firmId,
    entityType: 'TeamMember',
    entityId: personId,
    action: 'calendar_feed_revoked',
    performedBy: personId,
    ipAddress: getClientIP(req),
  });

  return NextResponse.json({ ok: true });
}
