import { getSupabase } from '@/lib/supabase';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { mintServiceAccountId } from '@/lib/ids';
import type { ServiceRole } from '@/lib/apps/internal';

/*
 * The accounts apps act as under RLS (docs/rfcs/0001-implementation-spec.md,
 * 0.4). Each is an auth user with no password and an address that can never
 * receive mail, flagged `app_metadata.lumilex_principal` so getAuthUserId()
 * refuses it everywhere a person signs in, and a `service_accounts` row the
 * identity helpers read after `team`.
 */

/** Ban long enough to be permanent; GoTrue takes a duration, not "forever". */
const BAN_FOR_GOOD = '876000h';

export type NewServiceAccount =
  | { kind: 'service'; role: ServiceRole; name: string }
  /** Acts as one person, for that person's own grant to a connected app. */
  | { kind: 'delegate'; actsAsPersonId: string; name: string };

export function serviceAccountEmail(id: string): string {
  return `${id}@service.invalid`;
}

/**
 * Create the auth user, then the row. The auth user is deleted again when the
 * row cannot be written, so a failure leaves no account that could hold a
 * session (the bootstrap-platform-operator shape).
 */
export async function createServiceAccount(
  firmId: string,
  installationId: string,
  account: NewServiceAccount,
  createdBy: string,
): Promise<string> {
  const id = mintServiceAccountId();
  const admin = getSupabase().auth.admin;
  const { data, error } = await admin.createUser({
    email: serviceAccountEmail(id),
    email_confirm: true,
    app_metadata: { lumilex_principal: id },
  });
  if (error || !data.user) throw new Error(`service account auth user failed: ${error?.message ?? 'no user'}`);

  const { error: rowError } = await getServiceDbForFirm(firmId).from('service_accounts').insert({
    id,
    firm_id: firmId,
    installation_id: installationId,
    kind: account.kind,
    role: account.kind === 'service' ? account.role : null,
    acts_as_person_id: account.kind === 'delegate' ? account.actsAsPersonId : null,
    name: account.name.slice(0, 120),
    auth_user_id: data.user.id,
    created_by: createdBy,
  });
  if (rowError) {
    await admin.deleteUser(data.user.id);
    throw new ServiceAccountError(`service account row failed: ${rowError.message}`, rowError.code ?? null);
  }
  return id;
}

/** A service account that could not be written, with the Postgres code: 23505 is a live one already there. */
export class ServiceAccountError extends Error {
  constructor(message: string, readonly code: string | null) {
    super(message);
  }
}

/**
 * Stop an account at once: the row off (the identity helpers refuse it on the
 * next statement), its auth user banned (no new session verifies), and its
 * cached session gone.
 */
export async function deactivateServiceAccount(firmId: string, id: string): Promise<void> {
  const db = getServiceDbForFirm(firmId);
  const { data, error } = await db
    .from('service_accounts')
    .update({ active: false, deactivated_at: new Date().toISOString() })
    .eq('id', id)
    .select('auth_user_id')
    .maybeSingle();
  if (error) throw new Error(`service account deactivation failed: ${error.message}`);
  await db.from('principal_sessions').delete().eq('principal_id', id);
  const authUserId = (data?.auth_user_id as string | undefined) ?? null;
  if (authUserId) {
    const { error: banError } = await getSupabase().auth.admin.updateUserById(authUserId, { ban_duration: BAN_FOR_GOOD });
    if (banError) console.error('[service-accounts] ban failed:', banError.message);
  }
}
