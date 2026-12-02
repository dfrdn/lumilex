import { cache } from 'react';
import type { Session } from '@/lib/session';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { getFirmConfig } from '@/lib/firm/config';
import { isFeatureEnabled } from '@/lib/firm/features';
import { loadFirmIntegrations } from '@/lib/firm/integrations';
import type { FeatureKey } from '@/lib/firm/feature-shape';
import { APPS, appById, isRemovable } from './registry';
import type { AppManifest } from './manifest';
import { installUnit, isSwitchable } from './install-unit';
import { consentDocument, diffConsent, effectiveGrant, type ConsentDiff, type ConsentDocument } from './consent';
import { consentHash } from './consent-hash';
import { featureConsent } from './feature-consent';
import { loadBlockedApps } from './instance-policy';
import { loadLiveInstallations, type InstallationRow } from './installations';
import { countHolders } from './holders';
import type { AppChange, AppChangeInput, InstallationStatus } from './install-rule';
import { internalManifest, isInternalAppId, specFromDocument, type InternalAppSpec } from './internal';
import {
  connectedAppManifest, connectedConsentDocument, connectedManifestSchema, isConnectedAppId, manifestHost,
  type ConnectedManifest,
} from './connected-manifest';

/*
 * Everything the install rule needs to know about one app in one firm, read
 * once, through the firm-scoped service client after the session. The routes
 * and the Apps page both build `decideAppChange`'s input from here, so the
 * page shows exactly the buttons the server would accept.
 */

export interface AppRequestRow {
  id: string;
  appId: string;
  status: 'pending' | 'approved' | 'declined' | 'withdrawn' | 'superseded';
  consentHash: string;
  consent: ConsentDocument;
  note: string;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** For a connected app: the manifest the requester read, and where it came from. */
  manifest: unknown | null;
  manifestUrl: string | null;
  manifestSha256: string | null;
}

const REQUEST_COLUMNS: string =
  'id, app_id, status, consent_hash, consent, note, requested_by, requested_at, decided_by, decided_at, decision_note, manifest, manifest_url, manifest_sha256';

function toRequest(r: Record<string, unknown>): AppRequestRow {
  return {
    id: r.id as string,
    appId: r.app_id as string,
    status: r.status as AppRequestRow['status'],
    consentHash: r.consent_hash as string,
    consent: r.consent as ConsentDocument,
    note: (r.note as string) ?? '',
    requestedBy: r.requested_by as string,
    requestedAt: r.requested_at as string,
    decidedBy: (r.decided_by as string | null) ?? null,
    decidedAt: (r.decided_at as string | null) ?? null,
    decisionNote: (r.decision_note as string | null) ?? null,
    manifest: r.manifest ?? null,
    manifestUrl: (r.manifest_url as string | null) ?? null,
    manifestSha256: (r.manifest_sha256 as string | null) ?? null,
  };
}

/** A connected app's manifest as this consent is about it. */
export interface ConnectedFacts {
  /** What a partner approves now: the waiting manifest on re-consent, the requested one on a request. */
  manifest: ConnectedManifest;
  /** The manifest the installation was last approved with; null before it is installed. */
  approved: ConnectedManifest | null;
  manifestUrl: string;
  /** sha256 of `manifest`, as fetched. */
  sha256: string;
  host: string;
}

/** A stored manifest, typed again. Stored ones were validated when they were approved or asked for. */
export function storedManifest(raw: unknown): ConnectedManifest | null {
  const parsed = connectedManifestSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export interface AppFacts {
  app: AppManifest;
  /** Every app this install covers (lib/apps/install-unit.ts). */
  unit: readonly AppManifest[];
  /** The switch it turns, or null for an internal app (which rides on `api_access`). */
  feature: FeatureKey | null;
  /** For a firm's own app: what it is, as last approved or as asked for. */
  internal: { spec: InternalAppSpec } | null;
  /** For an app from outside: its manifest, as last approved or as waiting for approval. */
  connected: ConnectedFacts | null;
  document: ConsentDocument;
  consentHash: string;
  firm: { activePartners: number };
  /** `decideAppChange`'s `app` input. */
  rule: AppChangeInput['app'];
  /** The unit's state as the rule sees it; `needs_reconsent` is computed from the manifest. */
  status: InstallationStatus;
  /** The unit's live installation rows. */
  installations: InstallationRow[];
  pendingRequest: AppRequestRow | null;
  blockReason: string | null;
}

/** Every switchable app's facts for one firm, from one set of reads. React-cached per request. */
export const resolveAppStates = cache(async (firmId: string): Promise<Map<string, AppFacts>> => {
  const db = getServiceDbForFirm(firmId);
  const [firm, integrations, installations, blocked, partners, pending, holders, internalConsents] = await Promise.all([
    getFirmConfig(firmId),
    loadFirmIntegrations(firmId),
    loadLiveInstallations(firmId),
    loadBlockedApps(),
    db.from('team').select('person_id', { count: 'exact', head: true }).eq('role', 'partner').eq('active', true),
    db.from('app_install_requests').select(REQUEST_COLUMNS).eq('status', 'pending'),
    countHolders(firmId),
    db.from('app_consents')
      .select('app_id, consent, created_at')
      .like('app_id', 'internal.%')
      .in('action', [...APPROVED_ACTIONS])
      .order('created_at', { ascending: false }),
  ]);
  if (partners.error) throw new Error(`team count failed: ${partners.error.message}`);
  if (pending.error) throw new Error(`app_install_requests read failed: ${pending.error.message}`);
  if (internalConsents.error) throw new Error(`app_consents read failed: ${internalConsents.error.message}`);
  const pendingRows = ((pending.data ?? []) as unknown as Record<string, unknown>[]).map(toRequest);
  const internalLive = [...installations.values()].filter((r) => r.kind === 'internal');
  const connectedLive = [...installations.values()].filter((r) => r.kind === 'connected');

  const installedIds = new Set(
    APPS.filter((a) => !isSwitchable(a) || installations.has(a.id)).map((a) => a.id),
  );
  // Only an app with a switch of its own holds another up. Content (the law
  // the Library shows) has none yet: it is shown while the Library is and
  // hidden with it, so it never blocks removing the Library.
  const dependentIds = new Set(APPS.filter((a) => isSwitchable(a) && installations.has(a.id)).map((a) => a.id));

  const facts = new Map<string, AppFacts>();
  for (const app of APPS.filter(isSwitchable)) {
    const feature = app.feature!;
    const unit = installUnit(app.id);
    const unitIds = new Set(unit.map((a) => a.id));
    const rows = unit.map((a) => installations.get(a.id)).filter((r): r is InstallationRow => !!r);
    const document = consentDocument(unit);
    const blockedApp = unit.map((a) => blocked.get(a.id)).find(Boolean) ?? null;

    let status: InstallationStatus = 'none';
    if (rows.length > 0) {
      status = featureConsent(feature, installations) === 'needs_reconsent' ? 'needs_reconsent' : rows[0].status;
    }

    facts.set(app.id, {
      app,
      unit,
      feature,
      internal: null,
      connected: null,
      document,
      consentHash: consentHash(document),
      firm: { activePartners: partners.count ?? 0 },
      rule: {
        id: app.id,
        kind: app.kind,
        removable: unit.every(isRemovable),
        entitled: isFeatureEnabled(firm, feature) && integrations.has(feature),
        blocked: blockedApp !== null,
        requiresMissing: unit.flatMap((a) => a.requires ?? []).filter((id) => !installedIds.has(id) && !unitIds.has(id)),
        installedDependents: [
          ...APPS.filter(
            (a) => !unitIds.has(a.id) && dependentIds.has(a.id) && (a.requires ?? []).some((id) => unitIds.has(id)),
          ).map((a) => a.id),
          // Every internal app rides on the Developer API, every connected one on Connected apps.
          ...(feature === 'api_access' ? internalLive.map((r) => r.appId) : []),
          ...(feature === 'connected_apps' ? connectedLive.map((r) => r.appId) : []),
        ],
        holders: unit.reduce((n, a) => n + (holders.get(a.id) ?? 0), 0),
      },
      status,
      installations: rows,
      pendingRequest: pendingRows.find((r) => unitIds.has(r.appId)) ?? null,
      blockReason: blockedApp?.reason ?? null,
    });
  }

  // ── The firm's own apps ──
  const apiFacts = facts.get('developer-api');
  const apiReady = apiFacts?.status === 'active' && apiFacts.rule.entitled && !apiFacts.rule.blocked;
  const lastApproved = new Map<string, ConsentDocument>();
  for (const r of (internalConsents.data ?? []) as { app_id: string; consent: ConsentDocument }[]) {
    if (!lastApproved.has(r.app_id) && r.consent && 'apps' in r.consent) lastApproved.set(r.app_id, r.consent);
  }
  const internalIds = new Set([
    ...internalLive.map((r) => r.appId),
    ...pendingRows.filter((r) => isInternalAppId(r.appId)).map((r) => r.appId),
  ]);
  for (const appId of internalIds) {
    const row = installations.get(appId) ?? null;
    const request = pendingRows.find((r) => r.appId === appId) ?? null;
    const document = row ? lastApproved.get(appId) ?? null : request?.consent ?? null;
    const spec = specFromDocument(document);
    if (!document || !spec) continue;
    const app = internalManifest(appId, spec);
    const blockedApp = blocked.get(appId) ?? blocked.get('developer-api') ?? null;
    facts.set(appId, {
      app,
      unit: [app],
      feature: null,
      internal: { spec },
      connected: null,
      document,
      consentHash: consentHash(document),
      firm: { activePartners: partners.count ?? 0 },
      rule: {
        id: appId,
        kind: 'internal',
        removable: true,
        entitled: isFeatureEnabled(firm, 'api_access') && integrations.has('api_access'),
        blocked: blockedApp !== null,
        requiresMissing: apiReady ? [] : ['developer-api'],
        installedDependents: [],
        holders: 0,
      },
      status: row ? row.status : 'none',
      installations: row ? [row] : [],
      pendingRequest: request,
      blockReason: blockedApp?.reason ?? null,
    });
  }

  // ── Apps from outside ──
  const connectedHub = facts.get('connected-apps');
  const hubReady = connectedHub?.status === 'active' && connectedHub.rule.entitled && !connectedHub.rule.blocked;
  const connectedIds = new Set([
    ...connectedLive.map((r) => r.appId),
    ...pendingRows.filter((r) => isConnectedAppId(r.appId) && r.manifest).map((r) => r.appId),
  ]);
  for (const appId of connectedIds) {
    const row = installations.get(appId) ?? null;
    const request = pendingRows.find((r) => r.appId === appId) ?? null;
    const approved = row?.connected ? storedManifest(row.connected.manifest) : null;
    // A suspended app stays suspended: a wider manifest picked up before a
    // catalog revoked it is not something to re-consent to.
    const pending = row?.status !== 'suspended' && row?.connected?.pendingManifest ? storedManifest(row.connected.pendingManifest) : null;
    const manifest = row ? pending ?? approved : storedManifest(request?.manifest);
    const manifestUrl = row?.connected?.manifestUrl ?? request?.manifestUrl ?? null;
    const host = manifestUrl ? manifestHost(manifestUrl) : null;
    if (!manifest || !manifestUrl || !host) continue;
    const sha256 = row?.connected
      ? (pending ? row.connected.pendingManifestSha256 : row.connected.manifestSha256) ?? ''
      : request?.manifestSha256 ?? '';
    const document = connectedConsentDocument(manifest, host);
    const app = connectedAppManifest(manifest);
    const blockedApp = blocked.get(appId) ?? blocked.get('connected-apps') ?? null;
    facts.set(appId, {
      app,
      unit: [app],
      feature: null,
      internal: null,
      connected: { manifest, approved, manifestUrl, sha256, host },
      document,
      consentHash: consentHash(document),
      firm: { activePartners: partners.count ?? 0 },
      rule: connectedRule(appId, {
        entitled: isFeatureEnabled(firm, 'connected_apps') && integrations.has('connected_apps'),
        blocked: blockedApp !== null,
        hubReady,
      }),
      status: row ? (pending ? 'needs_reconsent' : row.status) : 'none',
      installations: row ? [row] : [],
      pendingRequest: request,
      blockReason: blockedApp?.reason ?? null,
    });
  }
  return facts;
});

/** `decideAppChange`'s `app` input for a connected app. */
export function connectedRule(appId: string, s: { entitled: boolean; blocked: boolean; hubReady: boolean }): AppChangeInput['app'] {
  return {
    id: appId,
    kind: 'connected',
    removable: true,
    entitled: s.entitled,
    blocked: s.blocked,
    requiresMissing: s.hubReady ? [] : ['connected-apps'],
    installedDependents: [],
    holders: 0,
  };
}

/** The consent actions that leave an installation granting what their document says. */
const APPROVED_ACTIONS = ['install', 'approve', 'reconsent', 'narrow'] as const;

/** A firm's own apps, installed or asked for, newest first. */
export async function listInternalApps(firmId: string): Promise<AppFacts[]> {
  const states = await resolveAppStates(firmId);
  return [...states.values()]
    .filter((f) => f.internal)
    .sort((a, b) => (b.installations[0]?.installedAt ?? b.pendingRequest?.requestedAt ?? '')
      .localeCompare(a.installations[0]?.installedAt ?? a.pendingRequest?.requestedAt ?? ''));
}

/** One app's facts, or null for an id that is not a switchable app or one of this firm's own. */
export async function loadAppChangeFacts(firmId: string, appId: string): Promise<AppFacts | null> {
  if (!appById(appId) && !isInternalAppId(appId) && !isConnectedAppId(appId)) return null;
  return (await resolveAppStates(firmId)).get(appId) ?? null;
}

/** One request of this firm, or null — another firm's request id reads as absent. */
export async function loadRequest(firmId: string, requestId: string): Promise<AppRequestRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) return null;
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_install_requests')
    .select(REQUEST_COLUMNS)
    .eq('id', requestId)
    .maybeSingle();
  if (error) throw new Error(`app_install_requests read failed: ${error.message}`);
  return data ? toRequest(data as unknown as Record<string, unknown>) : null;
}

/** The firm's requests, pending first then the most recent decisions. */
export async function listRequests(firmId: string, limit = 50): Promise<AppRequestRow[]> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_install_requests')
    .select(REQUEST_COLUMNS)
    .order('requested_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`app_install_requests read failed: ${error.message}`);
  const rows = ((data ?? []) as unknown as Record<string, unknown>[]).map(toRequest);
  return [...rows.filter((r) => r.status === 'pending'), ...rows.filter((r) => r.status !== 'pending')];
}

export interface ConsentRecord {
  action: string;
  appId: string;
  actorType: 'human' | 'operator' | 'system';
  actorName: string | null;
  actorRole: string | null;
  consent: ConsentDocument | null;
  createdAt: string;
}

/** The consent trail of an install unit, newest first. */
export async function listConsents(firmId: string, appIds: readonly string[], limit = 30): Promise<ConsentRecord[]> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_consents')
    .select('action, app_id, actor_type, actor_name, actor_role, consent, created_at')
    .in('app_id', [...appIds])
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`app_consents read failed: ${error.message}`);
  return ((data ?? []) as Record<string, unknown>[]).map((r) => {
    const consent = r.consent as ConsentDocument | Record<string, never> | null;
    return {
      action: r.action as string,
      appId: r.app_id as string,
      actorType: r.actor_type as ConsentRecord['actorType'],
      actorName: (r.actor_name as string | null) ?? null,
      actorRole: (r.actor_role as string | null) ?? null,
      consent: consent && 'apps' in consent ? (consent as ConsentDocument) : null,
      createdAt: r.created_at as string,
    };
  });
}

export interface ReconsentSummary {
  /** Who last approved, and when; null for an install carried over from the operator's switch. */
  approvedBy: string | null;
  approvedAt: string | null;
  diff: ConsentDiff;
}

/** What changed since the unit was last approved: the part a re-consent shows. */
export async function reconsentSummary(firmId: string, facts: AppFacts): Promise<ReconsentSummary | null> {
  if (facts.status !== 'needs_reconsent') return null;
  const consents = await listConsents(firmId, facts.unit.map((a) => a.id), 30);
  const last = consents.find((c) => ['install', 'approve', 'reconsent'].includes(c.action) && c.consent);
  if (last?.consent) {
    return { approvedBy: last.actorName, approvedAt: last.createdAt, diff: diffConsent(last.consent, facts.document) };
  }
  const row = facts.installations[0];
  const grantedDoc: ConsentDocument = {
    ...facts.document,
    disclosures: row ? effectiveGrant(row, facts.document.disclosures) : [],
  };
  return { approvedBy: null, approvedAt: row?.installedAt ?? null, diff: diffConsent(grantedDoc, facts.document) };
}

/** `decideAppChange`'s input for a person in this session. */
export function changeInput(
  facts: AppFacts,
  session: Session,
  change: AppChange,
  consentHashShown?: string,
  request?: AppRequestRow | null,
): AppChangeInput {
  return {
    change,
    actor: { kind: 'person', personId: session.user.notionUserId, role: session.user.role, active: true },
    firm: facts.firm,
    app: facts.rule,
    installation: { status: facts.status },
    request: request ? { id: request.id, status: request.status, requestedBy: request.requestedBy } : undefined,
    consentHashShown,
    consentHashCurrent: facts.consentHash,
  };
}
