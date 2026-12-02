/**
 * Print the deadline chain a rule set file computes from a trigger date, the
 * way a matter would get it: calendar days as counted, business days skipping
 * weekends and Philippine holidays (the built-in list, plus the `ph_holidays`
 * table when the environment reaches a database).
 *
 *   npm run content:preview -- data/rule-sets/labor_decision.json --trigger 2026-12-01
 *
 * Checks the file first, as content:check does. Writes nothing.
 */
import './load-env';
import './probe-websocket';
import { readFileSync } from 'node:fs';

async function main() {
  const { checkRuleSetFile, formatProblem } = await import('@/lib/content/check');
  const { toRuleSet } = await import('@/lib/content/rule-sets');
  const { calculateDeadlinesFromRuleSet } = await import('@/lib/legal/date-calculator');

  const args = process.argv.slice(2);
  const path = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--trigger');
  const trigger = args.includes('--trigger') ? args[args.indexOf('--trigger') + 1] : null;
  if (!path || !trigger || !/^\d{4}-\d{2}-\d{2}$/.test(trigger)) {
    console.error('Usage: npm run content:preview -- data/rule-sets/<id>.json --trigger YYYY-MM-DD');
    process.exit(1);
  }

  const checked = checkRuleSetFile(path.replace(/^\.\//, ''), JSON.parse(readFileSync(path, 'utf8')));
  if (!checked.value) {
    for (const p of checked.problems) console.error(formatProblem(p));
    process.exit(1);
  }
  const set = toRuleSet(checked.value);
  const computed = await calculateDeadlinesFromRuleSet(set, trigger);

  console.log(`${set.name}\n${set.triggerEventLabel}: ${trigger}\n`);
  console.table(computed.map((d) => ({
    due: d.computedDate,
    deadline: d.label,
    days: `${d.daysFromTrigger} ${d.calendarType === 'business' ? 'business' : 'calendar'}`,
    from: d.dependsOn ?? 'trigger',
    kind: d.entityType === 'hearing' ? `hearing (${d.hearingType})` : 'filing',
    reglementary: d.isReglementary ? 'yes' : '',
    basis: d.legalBasis,
  })));
}

main().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });
