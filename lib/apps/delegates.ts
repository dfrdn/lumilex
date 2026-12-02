import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { createServiceAccount, deactivateServiceAccount, ServiceAccountError } from '@/lib/api/service-accounts';
import { revokePrincipalTokens } from '@/lib/oauth/tokens';

/*
 * A person's own grant to a connected app (docs/rfcs/0001-implementation-spec.md,
 * 0.4 and G2): a `delegate` service account that acts as them. The identity
 * helpers resolve it live to their `team` row, active only, so it sees what
 * they see and nothing once they leave. One live delegate per person per
 * installation; revoking leaves the old row inactive, and granting again makes
 * a new one.
 */

export interface DelegateRow {
  id: string;
  createdAt: string;
}

export async function findDelegate(firmId: string, installationId: string, personId: string): Promise<DelegateRow | null> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('service_accounts')
    .select('id, created_at')
    .eq('installation_id', installationId)
    .eq('kind', 'delegate')
    .eq('acts_as_person_id', personId)
    .eq('active', true)
    .maybeSingle();
  if (error) throw new Error(`service_accounts read failed: ${error.message}`);
  return data ? { id: data.id as string, createdAt: data.created_at as string } : null;
}

/**
 * The person's own grant: a live delegate, and their latest word in the
 * installation's consent trail is that they connected it. Opening a panel
 * makes or reuses the same delegate (H3) without anyone connecting anything,
 * so a live delegate alone does not mean the person granted the app access.
 */
export async function findOwnGrant(firmId: string, installationId: string, personId: string): Promise<DelegateRow | null> {
  const [delegate, last] = await Promise.all([
    findDelegate(firmId, installationId, personId),
    getServiceDbForFirm(firmId)
      .from('app_consents')
      .select('action, created_at')
      .eq('installation_id', installationId)
      .eq('actor_id', personId)
      .in('action', ['user_grant', 'user_revoke'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  if (last.error) throw new Error(`app_consents read failed: ${last.error.message}`);
  if (!delegate || last.data?.action !== 'user_grant') return null;
  return { id: delegate.id, createdAt: last.data.created_at as string };
}

/**
 * The person's live delegate for this installation, made when they have none.
 * Two at once (a double-submitted form, two tabs) both find none; the second
 * insert meets the one-live-delegate index, and its caller gets the first's.
 */
export async function ensureDelegate(
  firmId: string,
  installationId: string,
  person: { personId: string; name: string },
  appName: string,
): Promise<string> {
  const existing = await findDelegate(firmId, installationId, person.personId);
  if (existing) return existing.id;
  try {
    return await createServiceAccount(
      firmId,
      installationId,
      { kind: 'delegate', actsAsPersonId: person.personId, name: `${person.name} via ${appName}`.slice(0, 120) },
      person.personId,
    );
  } catch (err) {
    if (!(err instanceof ServiceAccountError) || err.code !== '23505') throw err;
    const winner = await findDelegate(firmId, installationId, person.personId);
    if (!winner) throw err;
    return winner.id;
  }
}

/** Every live delegate of an installation off, with its tokens: the app no longer acts as anyone. */
export async function revokeAllDelegates(firmId: string, installationId: string, by: string, reason: string): Promise<number> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('service_accounts')
    .select('id')
    .eq('installation_id', installationId)
    .eq('kind', 'delegate')
    .eq('active', true);
  if (error) throw new Error(`service_accounts read failed: ${error.message}`);
  const rows = (data ?? []) as { id: string }[];
  for (const d of rows) {
    await revokePrincipalTokens(firmId, d.id, by, reason);
    await deactivateServiceAccount(firmId, d.id);
  }
  return rows.length;
}

/** End a person's own grant: its tokens revoked and its account off. Returns whether there was one. */
export async function revokeDelegate(firmId: string, installationId: string, personId: string, reason: string): Promise<boolean> {
  const delegate = await findDelegate(firmId, installationId, personId);
  if (!delegate) return false;
  await revokePrincipalTokens(firmId, delegate.id, personId, reason);
  await deactivateServiceAccount(firmId, delegate.id);
  return true;
}

/** A person's own grant, or its end, in the installation's consent trail. */
export async function recordUserConsent(input: {
  firmId: string;
  appId: string;
  installationId: string;
  action: 'user_grant' | 'user_revoke';
  person: { personId: string; name: string; role: string };
  consentHash?: string;
  consent?: unknown;
  ip?: string;
}): Promise<void> {
  const { error } = await getServiceDbForFirm(input.firmId).from('app_consents').insert({
    firm_id: input.firmId,
    app_id: input.appId,
    installation_id: input.installationId,
    action: input.action,
    actor_type: 'human',
    actor_id: input.person.personId,
    actor_name: input.person.name,
    actor_role: input.person.role,
    consent_hash: input.consentHash ?? '',
    consent: input.consent ?? {},
    ip_address: input.ip ?? null,
  });
  if (error) throw new Error(`app_consents insert failed: ${error.message}`);
}
