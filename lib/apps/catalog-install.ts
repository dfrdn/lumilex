import { createHash } from 'node:crypto';
import type { Session } from '@/lib/session';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { instanceHosts } from '@/lib/webhooks/endpoints';
import { manilaToday } from '@/lib/dates';
import { logAudit } from '@/lib/audit';
import type { RuleSetFile } from '@/lib/content/schema';
import { importRuleSets, refusedRuleSetIds } from '@/lib/content/importers/rule-sets';
import type { ContentProblem } from '@/lib/content/check';
import { probeFixtureTransport, safeFetch } from './outbound-url';
import { manifestHost } from './connected-manifest';
import { MAX_CONTENT_PACK_BYTES, contentPackOwner, type CatalogContentEntry } from './catalog';
import { verifiedMark } from './catalog-verify';
import type { CatalogListing } from './catalog-store';
import { consentHash } from './consent-hash';
import type { ConsentDocument } from './consent';
import { decideAppChange, type AppChangeDecision } from './install-rule';
import { loadBlockedApps } from './instance-policy';
import { loadLiveInstallations } from './installations';
import { contentPackApp, contentPackDocument, contentPackRule, contentPackSummary, parseContentPack } from './catalog-content';
import type { VerifiedSnapshot } from './catalog-provenance';

/*
 * Adding a content pack from a catalog to one firm
 * (docs/rfcs/0001-implementation-spec.md, J3). The pack is fetched through
 * safeFetch from its own host, held to the digest the catalog lists, and
 * checked like the sets in data/. A partner (or, with no active partner, a
 * lawyer) reads who made it and who checked it, and posts back the hash of
 * what they read. Its sets are imported through importRuleSets with their
 * owner named (`contentPackOwner`: the publisher's proved domain, else the
 * publisher in that catalog) — every one asked first, so a pack that would
 * replace a set the firm made, or another publisher's, writes nothing, and the
 * partner is told which of this publisher's sets it updates — and the install is
 * recorded through apply_app_change as a `content` installation, with the
 * person and what they were shown.
 */

export type PackLoad =
  | { ok: true; sets: RuleSetFile[]; sha256: string }
  | { ok: false; error: 'content_unreachable' | 'content_mismatch' | 'content_invalid'; detail: string; problems?: ContentProblem[] };

export async function fetchContentPack(firmId: string, entry: CatalogContentEntry): Promise<PackLoad> {
  const host = manifestHost(entry.content.url);
  if (!host) return { ok: false, error: 'content_unreachable', detail: 'The pack’s address is not https:// on a host name.' };
  const res = await safeFetch(
    entry.content.url,
    { method: 'GET', headers: { Accept: 'application/json' } },
    {
      allowedHosts: [host], instanceHosts: await instanceHosts(firmId), maxBytes: MAX_CONTENT_PACK_BYTES,
      timeoutMs: 10_000, readBody: true, ...(probeFixtureTransport(host) ?? {}),
    },
  );
  if (!res.ok) return { ok: false, error: 'content_unreachable', detail: res.kind === 'blocked_target' ? `${host} resolves to a private address.` : res.message };
  if (res.status !== 200) return { ok: false, error: 'content_unreachable', detail: `The pack’s address answered ${res.status}.` };
  const body = res.body ?? Buffer.alloc(0);
  const sha256 = createHash('sha256').update(body).digest('hex');
  if (sha256 !== entry.content.sha256) {
    return { ok: false, error: 'content_mismatch', detail: 'The pack is not the one the catalog lists: it changed after it was listed.' };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body.toString('utf8'));
  } catch {
    return { ok: false, error: 'content_invalid', detail: 'The pack is not valid JSON.' };
  }
  const parsed = parseContentPack(raw);
  if (!parsed.ok) return { ok: false, error: 'content_invalid', detail: 'The pack does not follow lumilex.rule-set/1.', problems: parsed.problems };
  return { ok: true, sets: parsed.sets, sha256 };
}

export interface ContentInstallPlan {
  document: ConsentDocument;
  consentHash: string;
  decision: AppChangeDecision;
  verified: VerifiedSnapshot | null;
  /** The rule sets' owner, as `rule_sets.publisher` records it. */
  owner: string;
  /** The ids the dry run refused: the firm's own, or another publisher's. */
  conflicts: string[];
}

/** What the person would be shown and whether the install rule lets them, for a pack already fetched. */
export async function planContentInstall(
  session: Session,
  listing: CatalogListing & { entry: CatalogContentEntry },
  pack: { sets: RuleSetFile[]; sha256: string },
  consentHashShown: string | undefined,
): Promise<ContentInstallPlan> {
  const firmId = session.firmId;
  const db = getServiceDbForFirm(firmId);
  const owner = contentPackOwner(listing);
  const [installations, blocked, partners, dryRun] = await Promise.all([
    loadLiveInstallations(firmId),
    loadBlockedApps(),
    db.from('team').select('person_id', { count: 'exact', head: true }).eq('role', 'partner').eq('active', true),
    importRuleSets(db, firmId, pack.sets, { dryRun: true, embed: false, publisher: owner }),
  ]);
  if (partners.error) throw new Error(`team count failed: ${partners.error.message}`);
  const updates = dryRun.answers.filter((a) => a.answer === 'updated').map((a) => a.id);
  const document = contentPackDocument(listing.entry, listing.publisher, pack.sets, pack.sha256, updates);
  const hash = consentHash(document);
  const decision = decideAppChange({
    change: { kind: 'install' },
    actor: { kind: 'person', personId: session.user.notionUserId, role: session.user.role, active: true },
    firm: { activePartners: partners.count ?? 0 },
    app: contentPackRule(listing.entry, blocked.has(listing.entry.id)),
    installation: { status: installations.get(listing.entry.id)?.status ?? 'none' },
    consentHashShown,
    consentHashCurrent: hash,
  });
  const mark = verifiedMark({ entry: listing.entry, publisher: listing.publisher, fetchedSha: pack.sha256, today: manilaToday() });
  const verified = mark && listing.entry.verified && listing.publisher?.verified_domain
    ? {
        by: listing.entry.verified.by, on: listing.entry.verified.on, expires: listing.entry.verified.expires,
        review: listing.entry.verified.review, manifest_sha256: pack.sha256,
        publisher: listing.publisher.name, domain: listing.publisher.verified_domain, catalog: listing.catalogName,
      }
    : null;
  return { document, consentHash: hash, decision, verified, owner, conflicts: refusedRuleSetIds(dryRun) };
}

export type ContentInstallResult =
  | { ok: true; installationId: string; created: number; updated: number; unchanged: number }
  | { ok: false; error: 'content_conflict'; ids: string[] }
  | { ok: false; error: 'state_changed' };

/** Import the pack's sets and record the install. Call only after `planContentInstall` said yes. */
export async function installContentPack(input: {
  session: Session;
  listing: CatalogListing & { entry: CatalogContentEntry };
  pack: { sets: RuleSetFile[]; sha256: string };
  plan: ContentInstallPlan;
  ip: string;
}): Promise<ContentInstallResult> {
  const { session, listing, pack, plan, ip } = input;
  const firmId = session.firmId;
  const db = getServiceDbForFirm(firmId);
  if (plan.conflicts.length > 0) return { ok: false, error: 'content_conflict', ids: plan.conflicts };

  const report = await importRuleSets(db, firmId, pack.sets, { dryRun: false, embed: false, publisher: plan.owner });
  const refused = refusedRuleSetIds(report);
  if (refused.length > 0) return { ok: false, error: 'content_conflict', ids: refused };
  const counts = { created: report.created, updated: report.updated, unchanged: report.unchanged };

  const app = contentPackApp(listing.entry);
  const { data: installationId, error } = await db.rpc('apply_app_change', {
    p_firm_id: firmId,
    p_effect: 'install',
    p_app_ids: [app.id],
    p_feature: null,
    p_expected: { installation: 'none' },
    p_install: {
      kind: 'content',
      origin: 'consent',
      app_version: pack.sha256.slice(0, 12),
      granted_disclosures: [],
      installed_by: session.user.notionUserId,
    },
    p_consent: {
      action: 'install',
      actor_type: 'human',
      actor_id: session.user.notionUserId,
      actor_name: session.user.name,
      actor_role: session.user.role,
      consent_hash: plan.consentHash,
      consent: plan.document,
      ip_address: ip,
    },
    p_request_id: null,
  });
  if (error) {
    if (error.code === 'PT409' || error.code === '23505') return { ok: false, error: 'state_changed' };
    throw new Error(`apply_app_change failed: ${error.message}`);
  }
  const { error: provenanceError } = await db.from('app_installations')
    .update({ catalog_id: listing.catalogId, verified: plan.verified }).eq('id', installationId as string);
  if (provenanceError) console.error('[catalog] provenance write failed:', provenanceError.message);

  logAudit({
    firmId, entityType: 'App', entityId: app.id, entityName: app.name, action: 'installed',
    newValue: JSON.stringify({
      from: 'catalog', catalog: listing.catalogId, summary: contentPackSummary(pack.sets, listing.publisher?.name ?? listing.entry.publisher), owner: plan.owner,
      sets: pack.sets.map((s) => s.id), hash: plan.consentHash, as: plan.decision.ok ? plan.decision.as : null,
    }),
    performedBy: session.user.notionUserId, performedByName: session.user.name, ipAddress: ip,
  });
  return { ok: true, installationId: installationId as string, ...counts };
}
