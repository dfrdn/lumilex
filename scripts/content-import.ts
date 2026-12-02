/**
 * Load the content under data/ into one firm: the deadline rule sets, the
 * codes and the Rules of Court.
 *
 *   npm run content:import -- <firmIdOrSlug> [--only rule-sets|codes|rules-of-court] [--id <id>] [--dry-run] [--no-embed]
 *
 * --id narrows to one rule set, one code (`labor`) or one book of the Rules
 * (`civil`, `criminal`, `evidence`).
 *
 * Every file is checked first (the same check as `npm run content:check`), and
 * nothing is imported while any file fails it. Idempotent: what is unchanged
 * is left alone, and what the files no longer carry is reported, never
 * deleted. A firm's own rule set of the same id as a content set is never
 * touched ("refused").
 *
 * Embedding sends the text to Voyage and keeps a derived copy, so it follows
 * the firm's `ai_search` consent, public text or not; --no-embed skips it.
 *
 * Each piece of content imported for the first time is recorded as an
 * installation of its content app, through apply_app_change, by the operator.
 */
import './load-env';
import './probe-websocket';

type Only = 'rule-sets' | 'codes' | 'rules-of-court';

async function main() {
  const { getSupabase } = await import('@/lib/supabase');
  const { getServiceDbForFirm } = await import('@/lib/tenancy/service-db');
  const { isFeatureAvailable } = await import('@/lib/firm/features');
  const { loadContent } = await import('@/lib/content/load');
  const { formatProblem } = await import('@/lib/content/check');
  const { importRuleSets } = await import('@/lib/content/importers/rule-sets');
  const { importCode } = await import('@/lib/content/importers/codes');
  const { importRulesOfCourt } = await import('@/lib/content/importers/rules-of-court');
  const { CONTENT_APPS } = await import('@/lib/apps/content.generated');
  type ImportReport = import('@/lib/content/importers/report').ImportReport;

  const args = process.argv.slice(2);
  const valueOf = (flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  const firmRef = args.find((a, i) => !a.startsWith('--') && !['--only', '--id'].includes(args[i - 1]));
  const only = valueOf('--only') as Only | null;
  const id = valueOf('--id');
  const dryRun = args.includes('--dry-run');

  if (!firmRef || (only && !['rule-sets', 'codes', 'rules-of-court'].includes(only))) {
    console.error('Usage: npm run content:import -- <firmIdOrSlug> [--only rule-sets|codes|rules-of-court] [--id <id>] [--dry-run] [--no-embed]');
    process.exit(1);
  }
  const { data: firmRows } = await getSupabase().from('firms').select('id, slug').order('slug');
  const firms = (firmRows ?? []) as { id: string; slug: string }[];
  const firm = firms.find((f) => f.id === firmRef || f.slug === firmRef);
  if (!firm) {
    console.error(`No firm matching "${firmRef}". Known firms: ${firms.map((f) => f.slug).join(', ') || '(none)'}`);
    process.exit(1);
  }

  const want = (kind: Only) => !only || only === kind;
  const content = loadContent(process.cwd(), { skipRulesOfCourt: !want('rules-of-court') });
  if (content.problems.length) {
    console.error(`Nothing imported: ${content.problems.length} problem(s) in the content files.`);
    for (const p of content.problems) console.error(`  ${formatProblem(p)}`);
    process.exit(1);
  }

  const embed = !args.includes('--no-embed') && (await isFeatureAvailable(firm.id, 'ai_search'));
  if (!args.includes('--no-embed') && !embed) {
    console.log(`${firm.slug} does not have ai_search on: importing without embeddings (keyword search still covers the text).`);
  }
  const db = getServiceDbForFirm(firm.id);
  const opts = { dryRun, embed, log: (m: string) => console.log(`  ${m}`) };
  const reports: { appId: string; report: ImportReport }[] = [];
  const appFor = (pred: (a: (typeof CONTENT_APPS)[number]) => boolean) => CONTENT_APPS.find(pred)?.id ?? null;

  if (want('rule-sets')) {
    const files = content.ruleSets.map((r) => r.value).filter((f) => !id || f.id === id);
    if (files.length) {
      const appId = appFor((a) => a.content?.type === 'rule-sets');
      reports.push({
        appId: appId ?? '',
        report: await importRuleSets(db, firm.id, files, { ...opts, knownIds: content.ruleSets.map((r) => r.value.id) }),
      });
    }
  }
  if (want('codes')) {
    for (const { value } of content.codes.filter((c) => !id || c.value.code === id)) {
      reports.push({ appId: value.app.id, report: await importCode(db, firm.id, value, opts) });
    }
  }
  if (want('rules-of-court') && content.rulesOfCourt && (!id || ['civil', 'criminal', 'evidence'].includes(id))) {
    reports.push({
      appId: content.rulesOfCourt.value.app.id,
      report: await importRulesOfCourt(db, firm.id, content.rulesOfCourt.value, { ...opts, source: id }),
    });
  }

  console.log(`\n${firm.slug}${dryRun ? ' (dry run: nothing written)' : ''}`);
  console.table(reports.map(({ report: r }) => ({
    content: r.target, created: r.created, updated: r.updated, unchanged: r.unchanged,
    refused: r.refused.length, 'not in files': r.leftAlone.length, embedded: r.embedded,
  })));
  for (const { report: r } of reports) {
    for (const why of r.refused) console.log(`  refused  ${r.target}: ${why}`);
    if (r.leftAlone.length) console.log(`  kept     ${r.target}: in the database but not the files, left alone: ${r.leftAlone.join(', ')}`);
  }

  if (dryRun) return;
  for (const { appId, report } of reports) {
    if (!appId || report.created + report.updated + report.unchanged === 0) continue;
    const { data: live } = await db.from('app_installations').select('id').eq('app_id', appId).neq('status', 'removed').maybeSingle();
    if (live) continue;
    const { error } = await db.rpc('apply_app_change', {
      p_firm_id: firm.id,
      p_effect: 'install',
      p_app_ids: [appId],
      p_feature: null,
      p_expected: { installation: 'none' },
      p_install: { kind: 'content', origin: 'provisioned', app_version: 'content', granted_disclosures: [] },
      p_consent: {
        action: 'provisioned', actor_type: 'operator', actor_name: 'npm run content:import',
        consent_hash: '', consent: { apps: [appId], content: report.target },
      },
      p_request_id: null,
    });
    if (error) throw new Error(`recording ${appId} as installed: ${error.message}`);
    console.log(`  installed ${appId} (content, provisioned by the operator)`);
  }
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
