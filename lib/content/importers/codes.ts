import type { SupabaseClient } from '@supabase/supabase-js';
import type { CodeFile, CodeFileVersion } from '@/lib/codes/data';
import { LEGAL_CODE_KIND, codeSlug, provisionCitation, unitLabel } from '@/lib/codes/model';
import { fetchAllRows } from '@/lib/supabase-paginate';
import { generateEmbeddingsForEntity } from '@/lib/ai/embeddings';
import { sanitizeHandbookHtml } from '@/lib/sanitize-html';
import { emptyReport, escapeHtml, inBatches, type ImportOptions, type ImportReport } from './report';

/*
 * One data/codes/<code>.json into one firm's Library: a legal_codes row and a
 * kb_pages row for the code, a code_provisions row per article or section
 * with its versions, and, when the caller says so, an embedding per provision
 * whose text changed. Provisions are matched by (code, number); a provision
 * the file no longer has is reported, never deleted. The text is the law's,
 * the same for every firm; the rows are per firm because each code points at
 * its page in that firm's Library and a review is that firm's sign-off.
 */

type ProvisionRow = {
  id: number; number: string; former_number: string | null; position: number; path: string[];
  heading: string | null; text: string; status: string; citation: string;
};
type VersionRow = {
  id: number; provision_id: number; seq: number; change: string; number: string | null; heading: string | null;
  text: string | null; effective_on: string | null; instrument: string | null; instrument_section: string | null;
  approved_on: string | null; instrument_url: string | null; note: string | null;
};

const versionKey = (v: CodeFileVersion) =>
  JSON.stringify([v.seq, v.change, v.number, v.heading, v.text, v.effectiveOn, v.instrument, v.instrumentSection, v.approvedOn, v.instrumentUrl, v.note]);
const storedKey = (v: VersionRow) =>
  JSON.stringify([v.seq, v.change, v.number, v.heading, v.text, v.effective_on, v.instrument, v.instrument_section, v.approved_on, v.instrument_url, v.note]);

export async function importCode(
  db: SupabaseClient,
  firmId: string,
  file: CodeFile,
  opts: ImportOptions,
): Promise<ImportReport> {
  const { meta } = file;
  const codeId = file.code;
  const report = emptyReport(meta.shortTitle);
  const now = () => new Date().toISOString();

  const slug = codeSlug(codeId);
  const content = file.provenance ? sanitizeHandbookHtml(`<p>${escapeHtml(file.provenance)}</p>`) : '';
  const summary = `${meta.instrument} · ${file.provisions.length} ${unitLabel(meta.unit).toLowerCase()}s · ${meta.edition}`;
  const pageRow = {
    kind: LEGAL_CODE_KIND, title: meta.title, content_md: content, content_format: 'html', summary,
    jurisdiction: 'Philippines', status: 'published', generated_by: 'manual', author_name: meta.sourceLabel,
    visible_to_roles: null,
  };
  let pageId = 0;
  const { data: existingPage } = await db.from('kb_pages').select('id, title, content_md, summary').eq('firm_id', firmId).eq('slug', slug).maybeSingle();
  if (existingPage) {
    pageId = existingPage.id;
    const changed = existingPage.title !== meta.title || existingPage.content_md !== content || existingPage.summary !== summary;
    if (changed && !opts.dryRun) {
      const { error } = await db.from('kb_pages').update({ ...pageRow, updated_at: now() }).eq('firm_id', firmId).eq('id', pageId);
      if (error) throw new Error(`page update ${slug}: ${error.message}`);
    }
  } else if (!opts.dryRun) {
    const { data: ins, error } = await db.from('kb_pages').insert({ firm_id: firmId, slug, ...pageRow }).select('id').single();
    if (error) throw new Error(`page insert ${slug}: ${error.message}`);
    pageId = ins.id;
  }

  if (!opts.dryRun) {
    const { error } = await db.from('legal_codes').upsert({
      firm_id: firmId, id: codeId, title: meta.title, short_title: meta.shortTitle, instrument: meta.instrument,
      enacted_on: meta.enactedOn, effective_on: meta.effectiveOn, unit: meta.unit, edition: meta.edition,
      source_label: meta.sourceLabel, source_url: meta.sourceUrl, kb_page_id: pageId || null, position: meta.position,
      updated_at: now(),
    }, { onConflict: 'firm_id,id' });
    if (error) throw new Error(`code upsert ${codeId}: ${error.message}`);
  }

  const current = await fetchAllRows<ProvisionRow>((from, to) =>
    db.from('code_provisions').select('id, number, former_number, position, path, heading, text, status, citation')
      .eq('firm_id', firmId).eq('code_id', codeId).order('id').range(from, to));
  const byNumber = new Map(current.map((r) => [r.number, r]));
  const currentVersions = await fetchAllRows<VersionRow>((from, to) =>
    db.from('code_provision_versions')
      .select('id, provision_id, seq, change, number, heading, text, effective_on, instrument, instrument_section, approved_on, instrument_url, note, code_provisions!inner(code_id)')
      .eq('firm_id', firmId).eq('code_provisions.code_id', codeId).order('id').range(from, to));
  const versionsOf = new Map<number, VersionRow[]>();
  for (const v of currentVersions) versionsOf.set(v.provision_id, [...(versionsOf.get(v.provision_id) ?? []), v]);

  const toEmbed: { id: number; text: string; metadata: Record<string, unknown> }[] = [];
  for (const [position, p] of file.provisions.entries()) {
    const citation = provisionCitation(meta.shortTitle, meta.unit, p.number);
    const values = { former_number: p.formerNumber, position, path: p.path, heading: p.heading, text: p.text, status: p.status, citation };
    const cur = byNumber.get(p.number);
    let id = 0;
    let textChanged: boolean;
    if (cur) {
      id = cur.id;
      textChanged = cur.text !== p.text || cur.heading !== p.heading;
      const changed = textChanged || cur.former_number !== p.formerNumber || cur.position !== position || cur.status !== p.status
        || cur.citation !== citation || JSON.stringify(cur.path) !== JSON.stringify(p.path);
      if (changed && !opts.dryRun) {
        const { error } = await db.from('code_provisions').update({ ...values, updated_at: now() }).eq('firm_id', firmId).eq('id', id);
        if (error) throw new Error(`update ${citation}: ${error.message}`);
      }
      if (changed) report.updated++; else report.unchanged++;
    } else {
      textChanged = true;
      if (!opts.dryRun) {
        const { data: ins, error } = await db.from('code_provisions')
          .insert({ firm_id: firmId, code_id: codeId, number: p.number, ...values }).select('id').single();
        if (error) throw new Error(`insert ${citation}: ${error.message}`);
        id = ins.id;
      }
      report.created++;
    }

    if (id) {
      const stored = (versionsOf.get(id) ?? []).sort((a, b) => a.seq - b.seq).map(storedKey);
      const wanted = [...p.versions].sort((a, b) => a.seq - b.seq).map(versionKey);
      if (JSON.stringify(stored) !== JSON.stringify(wanted) && !opts.dryRun) {
        const { error: delErr } = await db.from('code_provision_versions').delete().eq('firm_id', firmId).eq('provision_id', id);
        if (delErr) throw new Error(`versions clear ${citation}: ${delErr.message}`);
        const { error } = await db.from('code_provision_versions').insert(p.versions.map((v) => ({
          firm_id: firmId, provision_id: id, seq: v.seq, change: v.change, number: v.number, heading: v.heading,
          text: v.text, effective_on: v.effectiveOn, instrument: v.instrument, instrument_section: v.instrumentSection,
          approved_on: v.approvedOn, instrument_url: v.instrumentUrl, note: v.note,
        })));
        if (error) throw new Error(`versions insert ${citation}: ${error.message}`);
      }
    }

    if (textChanged && id && p.status === 'in_force') {
      toEmbed.push({
        id,
        text: `${citation}${p.heading ? `. ${p.heading}` : ''}${p.path.length ? ` — ${p.path.join(' › ')}` : ''}\n\n${p.text}`,
        metadata: { codeId, number: p.number, citation, heading: p.heading, kbPageId: pageId, codeTitle: meta.title },
      });
    }
  }

  report.leftAlone = current.filter((r) => !file.provisions.some((p) => p.number === r.number)).map((r) => r.number);

  if (opts.embed && !opts.dryRun && toEmbed.length > 0) {
    opts.log?.(`${meta.shortTitle}: embedding ${toEmbed.length} provision(s)…`);
    await inBatches(toEmbed, async (item) => {
      await generateEmbeddingsForEntity('code_provision', String(item.id), null, item.text, item.metadata, firmId);
      report.embedded++;
    });
  }
  return report;
}
