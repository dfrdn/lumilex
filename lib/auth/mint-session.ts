import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from '@/lib/supabase';

/**
 * A real GoTrue session for an auth user, minted on the server: an admin
 * magic-link token, verified at once. No password exists for the user and
 * nothing is emailed.
 *
 * Two callers. The public demo's one-click sign-in passes its cookie-backed
 * client as `verifier`, so verifying writes the session cookies onto the
 * response. The API's principal sessions (lib/api/v1/principal-session.ts)
 * pass nothing and keep the returned session sealed on the server; it is
 * never handed to the app that caused it.
 *
 * Returns null when GoTrue refuses: no such user, a banned one (a deactivated
 * service account), or a link that would not verify.
 */
export async function mintSessionFor(authUserId: string, verifier?: SupabaseClient): Promise<Session | null> {
  const admin = getSupabase().auth.admin;
  const { data: user, error: userError } = await admin.getUserById(authUserId);
  const email = user?.user?.email;
  if (userError || !email) {
    console.error('[mint-session] no such auth user:', userError?.message ?? authUserId);
    return null;
  }

  const { data: link, error: linkError } = await admin.generateLink({ type: 'magiclink', email });
  if (linkError || !link?.properties?.hashed_token) {
    console.error('[mint-session] generateLink failed:', linkError?.message);
    return null;
  }

  const client = verifier ?? createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: 'magiclink' });
  if (error || !data.session) {
    console.error('[mint-session] verifyOtp failed:', error?.message);
    return null;
  }
  return data.session;
}
