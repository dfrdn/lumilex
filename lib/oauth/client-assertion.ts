import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { jwksSchema } from '@/lib/apps/connected-manifest';
import { verifyCompactJws, type JwsRefusal } from '@/lib/apps/jws';
import { tokenEndpointUrl } from './tokens';

/*
 * `private_key_jwt` client authentication (RFC 7523 §2.2, OIDC Core §9)
 * against the keys the installation pinned at consent
 * (docs/rfcs/0001-implementation-spec.md, G3). The token and revoke endpoints
 * call this before they act on anything the client sent: it is how those
 * unauthenticated-by-session routes establish their caller, and
 * scripts/audit-route-auth.ts counts it as a guard.
 *
 * The assertion's issuer and subject are the app's id, its audience is this
 * instance's token endpoint exactly, it lives at most five minutes, and its jti
 * is recorded before the request is served: a second use is refused.
 */

export const JWT_BEARER = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

export type AssertionCheck = { ok: true } | { ok: false; reason: JwsRefusal | 'wrong_type' | 'not_this_app' | 'replayed' | 'no_keys' };

export async function verifyClientAssertion(input: {
  firmId: string;
  installationId: string;
  /** The app the code or token belongs to. */
  appId: string;
  assertionType: string | null;
  assertion: string | null;
  /** The form's client_id, when it sent one: it must be the same app. */
  clientId?: string | null;
}): Promise<AssertionCheck> {
  if (input.assertionType !== JWT_BEARER || !input.assertion) return { ok: false, reason: 'wrong_type' };
  if (input.clientId && input.clientId !== input.appId) return { ok: false, reason: 'not_this_app' };

  const db = getServiceDbForFirm(input.firmId);
  const { data, error } = await db
    .from('app_installations')
    .select('app_id, kind, client_jwks')
    .eq('id', input.installationId)
    .maybeSingle();
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  if (!data || data.kind !== 'connected' || data.app_id !== input.appId) return { ok: false, reason: 'not_this_app' };
  const jwks = jwksSchema.safeParse(data.client_jwks);
  if (!jwks.success) return { ok: false, reason: 'no_keys' };

  const verified = verifyCompactJws(input.assertion, jwks.data, { aud: tokenEndpointUrl(), iss: input.appId, sub: input.appId });
  if (!verified.ok) return { ok: false, reason: verified.reason };

  const { error: jtiError } = await db.from('oauth_assertion_jtis').insert({
    firm_id: input.firmId,
    installation_id: input.installationId,
    jti: verified.claims.jti,
    kind: 'client',
    expires_at: new Date(verified.claims.exp * 1000).toISOString(),
  });
  if (jtiError) {
    if (jtiError.code === '23505') return { ok: false, reason: 'replayed' };
    throw new Error(`oauth_assertion_jtis insert failed: ${jtiError.message}`);
  }
  return { ok: true };
}
