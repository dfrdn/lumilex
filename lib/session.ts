import { cache } from 'react';
import { headers } from 'next/headers';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getSupabase } from '@/lib/supabase';
import type { UserRole } from '@/lib/queries/team';
import { isFeatureAvailable } from '@/lib/firm/features';

/**
 * Resolve the Supabase auth.users.id for the current request, honoring either
 * an `Authorization: Bearer <access_token>` header (mobile / non-browser
 * clients) or the cookie-based session set by the SSR helper (web).
 *
 * Bearer takes precedence: if a header is present but the token is invalid,
 * we return null rather than silently falling through to cookies — that path
 * almost always signals a real auth failure that the client should see.
 *
 * Exported for the third identity kind: `getOperatorSession` in
 * lib/platform/auth.ts resolves a different table off the same auth user, and
 * a second copy of this would be a second place for the bearer/cookie
 * precedence rule to drift.
 *
 * An app's service account is never a caller here. Its auth user carries
 * `app_metadata.lumilex_principal`, and is refused outright: the API reaches
 * PostgREST as that account (lib/api/v1/principal-session.ts), but no session
 * of it may sign in to a page or a staff route, whatever table it is in. An
 * `lmx_` API key sent as a bearer is not a JWT at all and resolves to no user.
 */
export async function getAuthUserId(): Promise<string | null> {
  const hdrs = await headers();
  const authHeader = hdrs.get('authorization');
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) return null;
    const {
      data: { user },
    } = await getSupabase().auth.getUser(token);
    return user && !isPrincipal(user) ? user.id : null;
  }

  const supabase = await getSupabaseServerAuthClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user && !isPrincipal(user) ? user.id : null;
}

/** An auth user that exists to be an app's service account. */
function isPrincipal(user: { app_metadata?: Record<string, unknown> }): boolean {
  return typeof user.app_metadata?.lumilex_principal === 'string';
}

export interface Session {
  firmId: string;
  user: {
    notionUserId: string;
    name: string;
    email: string;
    image?: string;
    nickname: string;
    role: UserRole;
  };
}

export interface PortalSession {
  firmId: string;
  user: {
    clientUserId: string;
    clientId: string;
    name: string;
    email: string;
  };
}

export const getSession = cache(async (): Promise<Session | null> => {
  const authUserId = await getAuthUserId();
  if (!authUserId) return null;

  const service = getSupabase();
  const { data: member } = await service
    .from('team')
    .select('person_id, name, email, nickname, avatar_url, role, firm_id')
    .eq('auth_user_id', authUserId)
    .eq('active', true)
    .single();

  if (!member) return null;

  return {
    firmId: member.firm_id,
    user: {
      notionUserId: member.person_id,
      name: member.name,
      email: member.email,
      image: member.avatar_url || undefined,
      nickname: member.nickname || '',
      role: (member.role as UserRole) ?? 'lawyer',
    },
  };
});

/**
 * A client's session, or null when there is none or the firm's portal is off.
 * The portal answers only while `resolveFeature` says `portal` is available —
 * entitled, installed under a current consent and not blocked on the instance
 * — so every portal page and `/api/portal` handler refuses the moment it isn't.
 */
export const getPortalSession = cache(async (): Promise<PortalSession | null> => {
  const authUserId = await getAuthUserId();
  if (!authUserId) return null;

  const service = getSupabase();
  const { data: row } = await service
    .from('client_users')
    .select('id, client_id, name, email, firm_id')
    .eq('auth_user_id', authUserId)
    .eq('active', true)
    .single();

  if (!row) return null;
  if (!(await isFeatureAvailable(row.firm_id, 'portal'))) return null;

  return {
    firmId: row.firm_id,
    user: {
      clientUserId: row.id,
      clientId: row.client_id,
      name: row.name ?? '',
      email: row.email,
    },
  };
});
