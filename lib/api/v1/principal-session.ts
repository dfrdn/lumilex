import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { openSecretBag, sealSecretBag } from '@/lib/firm/secrets';
import { mintSessionFor } from '@/lib/auth/mint-session';

/*
 * The one place a principal's JWT exists (docs/rfcs/0001-implementation-spec.md,
 * 0.4). An app's request is served as its service account: a real GoTrue
 * session, minted server-side, cached sealed in `principal_sessions`, and
 * carried on a supabase-js client that every RLS policy evaluates as an
 * ordinary signed-in caller.
 *
 * Nothing this module exports returns the token. A client is handed out, the
 * token stays inside it, and principal-session.test.ts holds the export list
 * to that, because an app that ever saw the JWT could take it to PostgREST and
 * read past its scopes.
 */

/** Refresh a cached session with less than this left. */
const REFRESH_WITHIN_MS = 5 * 60 * 1000;

interface Cached {
  access: string;
  refresh: string;
  expiresAt: number;
}

/** Per-process, so a warm function skips the read; the sealed row is the source of truth. */
const warm = new Map<string, Cached>();

/**
 * One mint at a time per principal, per process. Minting is a magic link
 * verified at once, and a new link voids the one before it, so concurrent
 * cold requests for the same account (a webhook test beside a burst of API
 * calls) would each void the other's and all but one fail.
 */
const inFlight = new Map<string, Promise<Cached | null>>();

function anonClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function fromSession(s: Session): Cached {
  const expiresAt = (s.expires_at ?? Math.floor(Date.now() / 1000) + (s.expires_in ?? 3600)) * 1000;
  return { access: s.access_token, refresh: s.refresh_token, expiresAt };
}

function fresh(c: Cached | null | undefined): boolean {
  return !!c && c.expiresAt - Date.now() > REFRESH_WITHIN_MS;
}

async function readSealed(firmId: string, principalId: string): Promise<Cached | null> {
  const { data } = await getServiceDbForFirm(firmId)
    .from('principal_sessions')
    .select('session_enc')
    .eq('principal_id', principalId)
    .maybeSingle();
  if (!data?.session_enc) return null;
  try {
    const bag = openSecretBag(data.session_enc as string);
    const expiresAt = Number(bag.expiresAt);
    return bag.access && bag.refresh && Number.isFinite(expiresAt)
      ? { access: bag.access, refresh: bag.refresh, expiresAt }
      : null;
  } catch {
    return null;
  }
}

async function writeSealed(firmId: string, principalId: string, c: Cached): Promise<void> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('principal_sessions')
    .upsert(
      {
        firm_id: firmId,
        principal_id: principalId,
        session_enc: sealSecretBag({ access: c.access, refresh: c.refresh, expiresAt: String(c.expiresAt) }),
        expires_at: new Date(c.expiresAt).toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'firm_id,principal_id' },
    );
  if (error) console.error('[principal-session] cache write failed:', error.message);
}

async function sessionFor(firmId: string, principal: { id: string; authUserId: string }): Promise<Cached | null> {
  const key = `${firmId}:${principal.id}`;
  const inProcess = warm.get(key);
  if (inProcess && fresh(inProcess)) return inProcess;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = obtainSession(firmId, principal, key).finally(() => inFlight.delete(key));
  inFlight.set(key, run);
  return run;
}

async function obtainSession(firmId: string, principal: { id: string; authUserId: string }, key: string): Promise<Cached | null> {
  const inProcess = warm.get(key);
  const sealed = await readSealed(firmId, principal.id);
  if (sealed && fresh(sealed)) {
    warm.set(key, sealed);
    return sealed;
  }

  let next: Cached | null = null;
  const stale: Cached | null = sealed ?? inProcess ?? null;
  if (stale) {
    const { data } = await anonClient().auth.refreshSession({ refresh_token: stale.refresh });
    if (data.session) next = fromSession(data.session);
  }
  if (!next) {
    const minted = await mintSessionFor(principal.authUserId);
    if (minted) next = fromSession(minted);
  }
  if (!next) {
    warm.delete(key);
    return null;
  }
  warm.set(key, next);
  await writeSealed(firmId, principal.id, next);
  return next;
}

/**
 * A client that reads and writes as the principal, under every RLS policy.
 * Null when no session can be had for it (a banned or deleted account).
 */
export async function clientForPrincipal(
  firmId: string,
  principal: { id: string; authUserId: string },
): Promise<SupabaseClient | null> {
  const session = await sessionFor(firmId, principal);
  if (!session) return null;
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    global: { headers: { Authorization: `Bearer ${session.access}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Drop a principal's cached session, in this process and in the table. */
export async function forgetPrincipalSession(firmId: string, principalId: string): Promise<void> {
  warm.delete(`${firmId}:${principalId}`);
  await getServiceDbForFirm(firmId).from('principal_sessions').delete().eq('principal_id', principalId);
}
