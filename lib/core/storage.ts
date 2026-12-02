import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';

/**
 * The firm's Storage, and nothing else of the service client. Signing a
 * download and minting an upload URL are service-role by nature (CLAUDE.md,
 * "Storage is a tenant boundary too"): the buckets carry no `authenticated`
 * policy. Every record read and write in lib/core stays on `ctx.db`;
 * scripts/audit-core-boundary.ts refuses any other use of the service client
 * here.
 */
export function firmStorage(firmId: string): Pick<SupabaseClient, 'storage'> {
  return { storage: getServiceDbForFirm(firmId).storage };
}
