/**
 * Hand a rule set nobody could attribute to its firm.
 *
 *   npx tsx scripts/reassign-rule-set.ts                       # list what is waiting
 *   npx tsx scripts/reassign-rule-set.ts <setId> <firmIdOrSlug>
 *
 * 20261130_rule_sets_per_firm.sql moved every custom rule set whose maker
 * named no single firm to rule_sets_legacy_unattributed rather than copy it
 * into every firm. Ask the firms whose it is, then move it here: it becomes
 * that firm's own set (source 'firm'), through reassign_legacy_rule_set(),
 * which refuses when the firm already has a set of that id.
 */
import './load-env';
import './probe-websocket';

async function main() {
  const { getSupabase } = await import('@/lib/supabase');
  const service = getSupabase();
  const [setId, firmRef] = process.argv.slice(2);

  if (!setId) {
    const { data, error } = await service.from('rule_sets_legacy_unattributed').select('id, name, created_by, moved_at').order('id');
    if (error) throw new Error(error.message);
    if (!data?.length) console.log('No unattributed rule sets.');
    else console.table(data);
    console.log('Usage: npx tsx scripts/reassign-rule-set.ts <setId> <firmIdOrSlug>');
    return;
  }
  if (!firmRef) {
    console.error('Usage: npx tsx scripts/reassign-rule-set.ts <setId> <firmIdOrSlug>');
    process.exit(1);
  }
  const { data: firmRows } = await service.from('firms').select('id, slug').order('slug');
  const firms = (firmRows ?? []) as { id: string; slug: string }[];
  const firm = firms.find((f) => f.id === firmRef || f.slug === firmRef);
  if (!firm) {
    console.error(`No firm matching "${firmRef}". Known firms: ${firms.map((f) => f.slug).join(', ') || '(none)'}`);
    process.exit(1);
  }
  const { error } = await service.rpc('reassign_legacy_rule_set', { p_set_id: setId, p_firm_id: firm.id });
  if (error) throw new Error(error.message);
  console.log(`${setId} is now ${firm.slug}'s own rule set.`);
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
