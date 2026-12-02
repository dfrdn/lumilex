import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { targetApp } from '@/lib/apps/route-change';
import { reconsentSummary } from '@/lib/apps/state';
import { getFirmConfig } from '@/lib/firm/config';

/** The consent document for an app's install unit, and the hash the confirm button posts back. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const target = await targetApp(session, id);
  if (!target.ok) return target.response;

  const [firm, reconsent] = await Promise.all([
    getFirmConfig(session.firmId),
    reconsentSummary(session.firmId, target.facts),
  ]);
  return NextResponse.json(
    {
      document: target.facts.document,
      consentHash: target.facts.consentHash,
      status: target.facts.status,
      firmName: firm.name,
      reconsent,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
