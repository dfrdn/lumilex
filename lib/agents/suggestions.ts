import type { SupabaseClient } from '@supabase/supabase-js';
import type { Session } from '@/lib/session';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { coreContextForSession } from '@/lib/core/context';
import { logAudit } from '@/lib/audit';
import { emitDirectedEvent } from '@/lib/webhooks/deliver';
import { manifestHost } from '@/lib/apps/connected-manifest';
import { agentLabels } from './registry';
import { readEvidence, withEdits, type Evidence, type SuggestionKind } from './payloads';
import { isDismissReason, type DismissReason } from './dismissal';
import { executeSuggestion, ExecutionRefused } from './executors';

/*
 * The Suggestions screen's reads and decisions (docs/rfcs/0001-implementation-spec.md,
 * I4). Every decision starts with the person's own client reading the
 * suggestion — RLS (`has_matter_access`) decides whether they may see it, and
 * a suggestion they cannot see is not there (404). Accepting then runs the
 * suggestion as them (lib/agents/executors), and only after that succeeds is
 * the row marked confirmed, on the firm's scoped service client: there is no
 * authed write policy on agent_proposals.
 *
 * Accepting never writes the person's edits back onto the suggestion: `payload`
 * stays what the app filed, because GET /api/v1/proposals returns it to the
 * app, and what the person changed is the firm's (the created task holds it).
 *
 * A decision claims the row first (`decided_at` on a still-pending row), so two
 * people pressing Accept at once execute it once: the second finds it claimed.
 * A refused execution releases the claim and leaves the suggestion pending.
 */

const COLUMNS =
  'id, kind, matter_id, status, payload, evidence, reasoning, confidence, agent_id, installation_id, ' +
  'expires_at, created_at, decided_at, rule_set_id, rule_set_name, trigger_date, trigger_label, proposed_items';

/** A claim older than this was left by a request that died; another may take it. */
const CLAIM_TTL_MS = 2 * 60 * 1000;

type Row = Record<string, unknown>;

export interface SuggestionView {
  id: number;
  kind: SuggestionKind;
  matterId: string;
  matterName: string;
  clientName: string | null;
  agent: { id: string; name: string };
  /** The outside app that filed it, when one did. */
  app: { id: string; name: string; host: string | null } | null;
  reasoning: string;
  confidence: number;
  evidence: Evidence[];
  /** What Accept creates, as the app proposed it. */
  payload: Record<string, unknown>;
  preview: {
    task?: { name: string; dueDate: string | null; assignees: string[] };
    chain?: { ruleSetName: string; triggerDate: string; triggerLabel: string; items: { label: string; dueDate: string; kind: string }[] };
  };
  createdAt: string;
  expiresAt: string | null;
}

const isLive = (row: Row, now = Date.now()) =>
  row.status === 'pending' && (!row.expires_at || new Date(row.expires_at as string).getTime() > now);

/** What the executor runs: the stored payload, or for an older deadline suggestion its columns. */
function storedPayload(row: Row): Record<string, unknown> {
  const p = row.payload && typeof row.payload === 'object' ? (row.payload as Record<string, unknown>) : {};
  if (row.kind === 'deadline_chain' && !p.rule_set_id) {
    return { rule_set_id: row.rule_set_id, trigger_date: row.trigger_date, ...(row.trigger_label ? { trigger_label: row.trigger_label } : {}) };
  }
  return p;
}

interface AppInfo { id: string; name: string; host: string | null }

async function appsByInstallation(firmId: string, ids: string[]): Promise<Map<string, AppInfo>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_installations')
    .select('id, app_id, manifest, manifest_url')
    .in('id', [...new Set(ids)].slice(0, 100));
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  return new Map(((data ?? []) as Row[]).map((r) => {
    const manifest = (r.manifest ?? null) as { name?: string } | null;
    return [r.id as string, {
      id: r.app_id as string,
      name: manifest?.name ?? (r.app_id as string),
      host: r.manifest_url ? manifestHost(r.manifest_url as string) : null,
    }];
  }));
}

/** The pending suggestions this person may see, newest first, with everything the screen shows. */
export async function listSuggestions(session: Session, authed: SupabaseClient): Promise<SuggestionView[]> {
  const now = new Date().toISOString();
  const { data, error } = await authed
    .from('agent_proposals')
    .select(COLUMNS)
    .eq('status', 'pending')
    .in('kind', ['task', 'deadline_chain'])
    .or(`expires_at.is.null,expires_at.gt.${now}`)
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw new Error(`agent_proposals read failed: ${error.message}`);
  const rows = ((data ?? []) as unknown as Row[]);
  if (rows.length === 0) return [];

  const matterIds = [...new Set(rows.map((r) => r.matter_id as string))];
  const assigneeIds = [...new Set(rows.flatMap((r) => {
    const ids = (r.payload as { assignee_ids?: unknown } | null)?.assignee_ids;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  }))];
  const [matters, people, labels, apps] = await Promise.all([
    authed.from('matters').select('notion_id, name, client_name').in('notion_id', matterIds.slice(0, 100)),
    assigneeIds.length
      ? authed.from('team').select('person_id, name').in('person_id', assigneeIds.slice(0, 100))
      : Promise.resolve({ data: [] as Row[] }),
    agentLabels(rows.map((r) => r.agent_id as string)),
    appsByInstallation(session.firmId, rows.map((r) => r.installation_id as string).filter(Boolean)),
  ]);
  const matterById = new Map(((matters.data ?? []) as Row[]).map((m) => [m.notion_id as string, m]));
  const nameOf = new Map(((people.data ?? []) as Row[]).map((p) => [p.person_id as string, p.name as string]));

  return rows.map((r) => {
    const payload = storedPayload(r);
    const matter = matterById.get(r.matter_id as string);
    const agentId = (r.agent_id as string | null) ?? '';
    const items = Array.isArray(r.proposed_items) ? (r.proposed_items as Row[]) : [];
    return {
      id: r.id as number,
      kind: r.kind as SuggestionKind,
      matterId: r.matter_id as string,
      matterName: (matter?.name as string | undefined) ?? 'Matter',
      clientName: (matter?.client_name as string | null | undefined) ?? null,
      agent: { id: agentId, name: labels.get(agentId)?.name ?? 'An agent' },
      app: r.installation_id ? apps.get(r.installation_id as string) ?? null : null,
      reasoning: (r.reasoning as string) ?? '',
      confidence: Number(r.confidence ?? 0),
      evidence: readEvidence(r.evidence),
      payload,
      preview: r.kind === 'task'
        ? {
            task: {
              name: String(payload.name ?? ''),
              dueDate: (payload.due_date as string | null | undefined) ?? null,
              assignees: (Array.isArray(payload.assignee_ids) ? (payload.assignee_ids as string[]) : []).map((id) => nameOf.get(id) ?? 'Someone outside this firm’s list'),
            },
          }
        : {
            chain: {
              ruleSetName: (r.rule_set_name as string) || String(payload.rule_set_id ?? ''),
              triggerDate: String(payload.trigger_date ?? ''),
              triggerLabel: (r.trigger_label as string) ?? '',
              items: items.map((it) => ({
                label: String(it.label ?? ''),
                dueDate: String(it.computedDate ?? it.due_date ?? ''),
                kind: String(it.entityType ?? 'deliverable'),
              })),
            },
          },
      createdAt: r.created_at as string,
      expiresAt: (r.expires_at as string | null) ?? null,
    };
  });
}

/** How many suggestions are waiting on this person, for the sidebar. */
export async function countSuggestions(authed: SupabaseClient): Promise<number> {
  const now = new Date().toISOString();
  const { count } = await authed
    .from('agent_proposals')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending')
    .in('kind', ['task', 'deadline_chain'])
    .or(`expires_at.is.null,expires_at.gt.${now}`);
  return count ?? 0;
}

export type Decision =
  | { ok: true; status: 'confirmed' | 'dismissed'; created?: { type: string; id: string | number } }
  | { ok: false; status: 400 | 403 | 404 | 409 | 500; error: string; problems?: { pointer: string; detail: string }[] };

async function readOwn(authed: SupabaseClient, id: number): Promise<Row | null> {
  const { data, error } = await authed.from('agent_proposals').select(COLUMNS).eq('id', id).maybeSingle();
  if (error && error.code !== '22P02') throw new Error(`agent_proposals read failed: ${error.message}`);
  return (data as unknown as Row | null) ?? null;
}

/** Take the row for this decision, or null when it is decided, expired, or someone else is deciding it. */
async function claim(firmId: string, id: number, personId: string): Promise<boolean> {
  const now = new Date();
  const stale = new Date(now.getTime() - CLAIM_TTL_MS).toISOString();
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('agent_proposals')
    .update({ decided_by: personId, decided_at: now.toISOString() })
    .eq('id', id)
    .eq('status', 'pending')
    .or(`decided_at.is.null,decided_at.lt.${stale}`)
    .select('id');
  if (error) throw new Error(`agent_proposals claim failed: ${error.message}`);
  return (data ?? []).length === 1;
}

async function release(firmId: string, id: number, personId: string): Promise<void> {
  await getServiceDbForFirm(firmId)
    .from('agent_proposals')
    .update({ decided_by: null, decided_at: null })
    .eq('id', id)
    .eq('status', 'pending')
    .eq('decided_by', personId);
}

async function describe(firmId: string, row: Row): Promise<string> {
  const agentId = (row.agent_id as string | null) ?? '';
  const [labels, apps] = await Promise.all([
    agentLabels([agentId]),
    row.installation_id ? appsByInstallation(firmId, [row.installation_id as string]) : Promise.resolve(new Map<string, AppInfo>()),
  ]);
  const agent = labels.get(agentId)?.name ?? agentId;
  const app = row.installation_id ? apps.get(row.installation_id as string) : null;
  return app ? `${agent} · ${app.name}${app.host ? ` (${app.host})` : ''}` : agent;
}

function tellFiler(firmId: string, row: Row, to: 'confirmed' | 'dismissed'): void {
  if (!row.installation_id) return;
  emitDirectedEvent(
    firmId, row.installation_id as string, 'proposal.decided',
    { object: 'proposal', id: String(row.id), matterId: (row.matter_id as string | null) ?? null },
    { status: { from: 'pending', to } },
  ).catch((err: unknown) => {
    console.error('[suggestions] proposal.decided could not be queued:', err instanceof Error ? err.message : err);
  });
}

/**
 * Accept a suggestion as `session`'s person: read it through their own client,
 * re-validate it with their edits, run it as them, then mark it confirmed.
 */
export async function acceptSuggestion(input: {
  session: Session;
  authed: SupabaseClient;
  id: number;
  edits?: unknown;
  ip?: string;
}): Promise<Decision> {
  const { session, authed, id } = input;
  const personId = session.user.notionUserId;
  const row = await readOwn(authed, id);
  if (!row || (row.kind !== 'task' && row.kind !== 'deadline_chain')) return { ok: false, status: 404, error: 'Suggestion not found' };
  if (!isLive(row)) return { ok: false, status: 409, error: row.status === 'pending' ? 'This suggestion has expired.' : 'This suggestion was already decided.' };

  const parsed = withEdits(row.kind as string, storedPayload(row), input.edits);
  if (!parsed.ok) return { ok: false, status: 400, error: 'The suggestion is not valid.', problems: parsed.problems };

  if (!(await claim(session.firmId, id, personId))) {
    return { ok: false, status: 409, error: 'Someone else is deciding this suggestion, or already has.' };
  }

  let executed;
  try {
    executed = await executeSuggestion(
      { core: coreContextForSession(session, authed, 'tasks', { ip: input.ip ?? null }), role: session.user.role },
      row.matter_id as string,
      parsed.value,
    );
  } catch (err) {
    await release(session.firmId, id, personId);
    if (err instanceof ExecutionRefused) return { ok: false, status: err.status, error: err.message };
    throw err;
  }

  const created = executed.created;
  const { data: confirmed, error } = await getServiceDbForFirm(session.firmId)
    .from('agent_proposals')
    .update({
      status: 'confirmed',
      decided_by: personId,
      decided_at: new Date().toISOString(),
      ...(created.type === 'task' ? { created_task_id: created.id } : { chain_id: created.id }),
    })
    .eq('id', id)
    .eq('status', 'pending')
    .eq('decided_by', personId)
    .select('id');
  if (error) throw new Error(`agent_proposals confirm failed: ${error.message}`);
  if ((confirmed ?? []).length !== 1) console.error(`[suggestions] proposal ${id} was created but its claim was lost`);

  logAudit({
    firmId: session.firmId,
    entityType: 'AgentProposal',
    entityId: String(id),
    entityName: created.type === 'task' ? created.name : String(row.rule_set_name || 'Deadline chain'),
    action: input.edits ? 'accepted with edits' : 'accepted',
    newValue: `Suggested by ${await describe(session.firmId, row)}`,
    performedBy: personId,
    performedByName: session.user.name,
    ipAddress: input.ip,
  });
  tellFiler(session.firmId, row, 'confirmed');
  return { ok: true, status: 'confirmed', created: { type: created.type, id: created.id } };
}

/** Dismiss a suggestion as `session`'s person, with one of the fixed reasons. */
export async function dismissSuggestion(input: {
  session: Session;
  authed: SupabaseClient;
  id: number;
  reason: unknown;
  ip?: string;
}): Promise<Decision> {
  const { session, authed, id } = input;
  if (!isDismissReason(input.reason)) return { ok: false, status: 400, error: 'Pick why it doesn’t apply.' };
  const reason: DismissReason = input.reason;
  const row = await readOwn(authed, id);
  if (!row || (row.kind !== 'task' && row.kind !== 'deadline_chain')) return { ok: false, status: 404, error: 'Suggestion not found' };
  if (!isLive(row)) return { ok: false, status: 409, error: row.status === 'pending' ? 'This suggestion has expired.' : 'This suggestion was already decided.' };

  const stale = new Date(Date.now() - CLAIM_TTL_MS).toISOString();
  const { data, error } = await getServiceDbForFirm(session.firmId)
    .from('agent_proposals')
    .update({ status: 'dismissed', dismiss_reason: reason, decided_by: session.user.notionUserId, decided_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', 'pending')
    .or(`decided_at.is.null,decided_at.lt.${stale}`)
    .select('id');
  if (error) throw new Error(`agent_proposals dismiss failed: ${error.message}`);
  if ((data ?? []).length !== 1) return { ok: false, status: 409, error: 'Someone else is deciding this suggestion, or already has.' };

  logAudit({
    firmId: session.firmId,
    entityType: 'AgentProposal',
    entityId: String(id),
    entityName: row.kind === 'task' ? String(storedPayload(row).name ?? 'Task') : String(row.rule_set_name || 'Deadline chain'),
    action: 'dismissed',
    newValue: `${reason} · suggested by ${await describe(session.firmId, row)}`,
    performedBy: session.user.notionUserId,
    performedByName: session.user.name,
    ipAddress: input.ip,
  });
  tellFiler(session.firmId, row, 'dismissed');
  return { ok: true, status: 'dismissed' };
}
