import { getServiceDbForFirm } from '@/lib/tenancy/service-db';

/** How many active partners the firm has: none makes it a solo practice for the install and key rules. */
export async function activePartnerCount(firmId: string): Promise<number> {
  const { count, error } = await getServiceDbForFirm(firmId)
    .from('team')
    .select('person_id', { count: 'exact', head: true })
    .eq('role', 'partner')
    .eq('active', true);
  if (error) throw new Error(`team count failed: ${error.message}`);
  return count ?? 0;
}
