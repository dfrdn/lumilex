import type { SupabaseClient } from '@supabase/supabase-js';
import type { RulesOfCourtFile } from '@/lib/content/schema';
import { SOURCE_META } from '@/lib/rules/parse-rules-of-court';
import { RULE_SOURCES, RULES_OF_COURT_KIND, citationOf, rulePageTitle, rulesPartSlug } from '@/lib/rules/model';
import { fetchAllRows } from '@/lib/supabase-paginate';
import { generateEmbeddingsForEntity } from '@/lib/ai/embeddings';
import { sanitizeHandbookHtml } from '@/lib/sanitize-html';
import { emptyReport, escapeHtml, inBatches, type ImportOptions, type ImportReport } from './report';

/*
 * data/rules-of-court/sections.json into one firm's Library: one kb_pages row
 * per book (Civil Procedure, Criminal Procedure, Evidence), which the Library
 * renders whole from the sections; one court_rule_sections row per section;
 * and, when the caller says so, an embedding per section whose text changed.
 * Pages are matched by slug, sections by (source, rule, section). A section
 * the file no longer has is reported, never deleted. The one-page-per-rule
 * pages of the first import are removed. The text is the
 * Supreme Court's, the same for every firm; the rows are per firm because
 * each section points at its book's page in that firm's Library.
 */

function fmtDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-PH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export async function importRulesOfCourt(
  db: SupabaseClient,
  firmId: string,
  data: RulesOfCourtFile,
  opts: ImportOptions & { source?: string | null },
): Promise<ImportReport> {
  const report = emptyReport('Rules of Court');
  const toEmbed: { id: number; text: string; metadata: Record<string, unknown> }[] = [];
  const now = () => new Date().toISOString();

  for (const source of RULE_SOURCES.filter((s) => !opts.source || s === opts.source)) {
    const meta = SOURCE_META[source];
    const rules = data.rules.filter((r) => r.source === source && r.rule !== 144).sort((a, b) => a.rule - b.rule);
    const secs = data.sections.filter((s) => s.source === source).sort((a, b) => a.rule - b.rule || a.section - b.section);
    const slug = rulesPartSlug(source);
    const title = meta.label;
    const deletedRules = rules.filter((r) => !secs.some((s) => s.rule === r.rule));

    const parts: string[] = [
      `<p class="lead">${escapeHtml(meta.issuance)}, effective ${escapeHtml(fmtDate(meta.effective))}. Rules ${rules[0]?.rule}–${rules.at(-1)?.rule}, ${secs.length} sections.</p>`,
    ];
    for (const r of deletedRules) {
      const note = source === 'civil' && r.rule === 16
        ? ' Its grounds are now raised as affirmative defenses in the answer under Rule 8, Section 12, and the remaining motions to dismiss are governed by Rule 15, Section 12.'
        : '';
      parts.push(`<p>${escapeHtml(rulePageTitle(r.rule, r.title))} was deleted by the amendments.${escapeHtml(note)}</p>`);
    }
    const content = sanitizeHandbookHtml(parts.join('\n'));
    const summary = `${meta.short} · Rules ${rules[0]?.rule}–${rules.at(-1)?.rule} · ${secs.length} sections · ${meta.issuance}`;

    let pageId = 0;
    const { data: existing } = await db.from('kb_pages').select('id, title, content_md, summary').eq('firm_id', firmId).eq('slug', slug).maybeSingle();
    const row = {
      kind: RULES_OF_COURT_KIND, title, content_md: content, content_format: 'html', summary, jurisdiction: 'Philippines',
      status: 'published', generated_by: 'manual', author_name: 'Supreme Court of the Philippines', visible_to_roles: null,
    };
    if (existing) {
      pageId = existing.id;
      const changed = existing.title !== title || existing.content_md !== content || existing.summary !== summary;
      if (changed && !opts.dryRun) {
        const { error } = await db.from('kb_pages').update({ ...row, updated_at: now() }).eq('firm_id', firmId).eq('id', pageId);
        if (error) throw new Error(`page update ${slug}: ${error.message}`);
      }
    } else if (!opts.dryRun) {
      const { data: inserted, error } = await db.from('kb_pages').insert({ firm_id: firmId, slug, ...row }).select('id').single();
      if (error) throw new Error(`page insert ${slug}: ${error.message}`);
      pageId = inserted.id;
    }

    for (const s of secs) {
      const citation = citationOf(s.rule, s.section);
      const { data: cur } = await db
        .from('court_rule_sections')
        .select('id, text, title, heading, part, rule_title, kb_page_id')
        .eq('firm_id', firmId).eq('source', s.source).eq('rule', s.rule).eq('section', s.section)
        .maybeSingle();
      const values = { part: s.part, rule_title: s.ruleTitle, heading: s.heading, title: s.title, text: s.text, citation, kb_page_id: pageId || null };
      let id = 0;
      let textChanged: boolean;
      if (cur) {
        id = cur.id;
        textChanged = cur.text !== s.text || cur.title !== s.title;
        const changed = textChanged || cur.heading !== s.heading || cur.part !== s.part || cur.rule_title !== s.ruleTitle || cur.kb_page_id !== (pageId || null);
        if (changed && !opts.dryRun) {
          const { error } = await db.from('court_rule_sections').update({ ...values, updated_at: now() }).eq('firm_id', firmId).eq('id', id);
          if (error) throw new Error(`section update ${citation}: ${error.message}`);
        }
        if (changed) report.updated++; else report.unchanged++;
      } else {
        textChanged = true;
        if (!opts.dryRun) {
          const { data: ins, error } = await db.from('court_rule_sections')
            .insert({ firm_id: firmId, source: s.source, rule: s.rule, section: s.section, ...values }).select('id').single();
          if (error) throw new Error(`section insert ${citation}: ${error.message}`);
          id = ins.id;
        }
        report.created++;
      }
      if (textChanged && id) {
        toEmbed.push({
          id,
          text: `${citation}. ${s.title} (${meta.short})${s.heading ? ` — ${s.heading}` : ''}\n\n${s.text}`,
          metadata: { source: s.source, rule: s.rule, section: s.section, citation, title: s.title, ruleTitle: s.ruleTitle, kbPageId: pageId, sourceLabel: meta.short },
        });
      }
    }

    const inFile = new Set(secs.map((s) => `${s.rule}:${s.section}`));
    const stored = await fetchAllRows<{ rule: number; section: number }>((from, to) =>
      db.from('court_rule_sections').select('rule, section')
        .eq('firm_id', firmId).eq('source', source).order('rule').order('section').range(from, to));
    for (const r of stored) {
      if (!inFile.has(`${r.rule}:${r.section}`)) report.leftAlone.push(`${citationOf(r.rule, r.section)} (${meta.short})`);
    }

    // The first import made a page per rule; the book's page replaces them.
    const { data: rulePages } = await db.from('kb_pages').select('id').eq('firm_id', firmId).eq('kind', RULES_OF_COURT_KIND).like('slug', `${slug}-rule-%`);
    if (rulePages?.length && !opts.dryRun) {
      const { error } = await db.from('kb_pages').delete().eq('firm_id', firmId).in('id', rulePages.map((p) => p.id));
      if (error) throw new Error(`remove rule pages ${slug}: ${error.message}`);
    }
    opts.log?.(`${opts.dryRun ? '(dry) ' : ''}${title}: ${secs.length} sections`);
  }

  if (opts.embed && !opts.dryRun && toEmbed.length > 0) {
    opts.log?.(`Rules of Court: embedding ${toEmbed.length} section(s)…`);
    await inBatches(toEmbed, async (item) => {
      await generateEmbeddingsForEntity('court_rule', String(item.id), null, item.text, item.metadata, firmId);
      report.embedded++;
    });
  }
  return report;
}
