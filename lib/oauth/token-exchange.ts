import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { logAppAudit } from '@/lib/audit';
import { absoluteAppUrl } from '@/lib/app-url';
import { resolveFeature } from '@/lib/firm/features';
import { mintToken } from '@/lib/api/tokens';
import { readContextToken } from '@/lib/apps/context-token';
import { ensureDelegate } from '@/lib/apps/delegates';
import { loadBlockedApps } from '@/lib/apps/instance-policy';
import { isScope, type Scope } from '@/lib/apps/scopes';
import { recordScopeFor } from '@/lib/api/v1/record-scope';
import { verifyClientAssertion } from './client-assertion';
import type { TokenReply } from './token';

/*
 * A panel's context for a token (docs/rfcs/0001-implementation-spec.md, H3;
 * RFC 8693). The app posts the context it was handed with its own client
 * assertion, and gets back an access token that
 *
 *   - acts as the person who opened the record (a delegate of theirs under
 *     the installation, made once and reused), so their own RLS decides rows;
 *   - holds only the read scopes of the firm's grant;
 *   - reaches only that record (`meta.record_scope`, enforced by withApi);
 *   - lives five minutes, with no refresh token.
 *
 * A context is spent once (its jti goes in oauth_assertion_jtis, kind
 * 'context'), and only by the app it names: another app's assertion is
 * invalid_client, because the assertion is checked against the keys of the
 * installation sealed in the context.
 */

export const TOKEN_EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange';
export const JWT_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:jwt';
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token';
export const PANEL_TOKEN_SECONDS = 5 * 60;

const err = (status: number, error: string, description: string): TokenReply => ({
  status,
  body: { error, error_description: description },
});

/** What a panel's token may hold: the reads of the grant, never a write or webhook management. */
export function panelScopes(granted: readonly string[]): Scope[] {
  return granted.filter(isScope).filter((s) => s.endsWith(':read') || s === 'files:content').sort();
}

export async function handleTokenExchange(form: URLSearchParams, ip: string): Promise<TokenReply> {
  if (form.get('subject_token_type') !== JWT_TOKEN_TYPE) {
    return err(400, 'invalid_request', `subject_token_type must be ${JWT_TOKEN_TYPE}.`);
  }
  const requested = form.get('requested_token_type');
  if (requested && requested !== ACCESS_TOKEN_TYPE) return err(400, 'invalid_request', 'Only an access token is issued.');

  // The signature first: a context this instance did not sign names nothing.
  const context = readContextToken(form.get('subject_token') ?? '');
  if (!context.ok) {
    if (context.reason === 'expired' || context.reason === 'lifetime_too_long') return err(400, 'invalid_grant', 'The context has expired.');
    return err(401, 'invalid_token', 'The context was not issued by this instance.');
  }
  const { claims, viewer } = context;
  const { firmId, installationId } = viewer;
  const db = getServiceDbForFirm(firmId);

  const { data: inst, error: instError } = await db
    .from('app_installations')
    .select('id, app_id, kind, status, granted_scopes, manifest')
    .eq('id', installationId)
    .maybeSingle();
  if (instError) throw new Error(`app_installations read failed: ${instError.message}`);
  if (!inst || inst.kind !== 'connected' || inst.app_id !== claims.aud) return err(400, 'invalid_grant', 'The context is not for this app.');

  const client = await verifyClientAssertion({
    firmId,
    installationId,
    appId: inst.app_id as string,
    assertionType: form.get('client_assertion_type'),
    assertion: form.get('client_assertion'),
    clientId: form.get('client_id'),
  });
  if (!client.ok) return err(401, 'invalid_client', 'Client authentication failed.');

  const { error: jtiError } = await db.from('oauth_assertion_jtis').insert({
    firm_id: firmId,
    installation_id: installationId,
    jti: claims.jti,
    kind: 'context',
    expires_at: new Date(claims.exp * 1000).toISOString(),
  });
  if (jtiError) {
    if (jtiError.code === '23505') return err(400, 'invalid_grant', 'The context was already used.');
    throw new Error(`oauth_assertion_jtis insert failed: ${jtiError.message}`);
  }

  const [feature, blocked] = await Promise.all([resolveFeature(firmId, 'connected_apps'), loadBlockedApps()]);
  if (inst.status !== 'active' || !feature.available || blocked.has(inst.app_id as string)) {
    return err(400, 'invalid_grant', 'The app is no longer installed, or its access was switched off.');
  }
  const scopes = panelScopes((inst.granted_scopes as string[]) ?? []);
  const scope = recordScopeFor(claims.rec);
  if (scopes.length === 0 || !scope) return err(400, 'invalid_grant', 'Nothing is granted that a panel may read.');

  const { data: person, error: personError } = await db
    .from('team')
    .select('person_id, name')
    .eq('person_id', viewer.personId)
    .eq('active', true)
    .maybeSingle();
  if (personError) throw new Error(`team read failed: ${personError.message}`);
  if (!person) return err(400, 'invalid_grant', 'The person who opened it no longer works here.');

  const appName = ((inst.manifest as { name?: string } | null)?.name ?? inst.app_id) as string;
  const principalId = await ensureDelegate(firmId, installationId, { personId: person.person_id as string, name: person.name as string }, appName);

  const minted = mintToken('access');
  const { data: row, error: insertError } = await db.from('api_tokens').insert({
    firm_id: firmId,
    installation_id: installationId,
    principal_id: principalId,
    kind: 'access',
    token_hash: minted.hash,
    token_prefix: minted.prefix,
    scopes,
    meta: { record_scope: scope, purpose: claims.purpose },
    created_by: principalId,
    expires_at: new Date(Date.now() + PANEL_TOKEN_SECONDS * 1000).toISOString(),
  }).select('id').single();
  if (insertError) throw new Error(`panel token insert failed: ${insertError.message}`);

  logAppAudit({
    firmId,
    appId: inst.app_id as string,
    installationId,
    tokenId: row.id as string,
    principalId,
    appName,
    ipAddress: ip,
    entityType: 'OAuthToken',
    entityId: row.id as string,
    action: 'context_exchanged',
    newValue: JSON.stringify({ record: scope, purpose: claims.purpose, scopes }),
  });

  return {
    status: 200,
    body: {
      access_token: minted.raw,
      issued_token_type: ACCESS_TOKEN_TYPE,
      token_type: 'Bearer',
      expires_in: PANEL_TOKEN_SECONDS,
      scope: scopes.join(' '),
      record: scope,
      installation: { id: installationId, api_base: absoluteAppUrl('/api/v1') },
    },
  };
}
