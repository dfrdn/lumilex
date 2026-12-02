import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { validateBody } from '@/lib/validation';
import { getClientIP, logAudit } from '@/lib/audit';

/*
 * A firm's deadline rule sets. Two kinds live side by side in its rows:
 * 'content' sets come from data/rule-sets/ through `npm run content:import`
 * and are the same in every firm, so nobody edits them here (409, "make a
 * firm copy"); 'firm' sets are the firm's own, edited by partners, admins and
 * super_users. RLS holds both rules too (20261130_rule_sets_per_firm.sql).
 */

const EDITORS = ['admin', 'super_user', 'partner'];

const RULE_SET_SELECT = 'id, name, trigger_event_label, applicable_matter_types, source, content_version, sources, checked_by, created_by, rule_deadlines(*)';

function canEdit(role: string | undefined): boolean {
  return EDITORS.includes(role ?? '');
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 80);
}

const COPY_SUFFIX = ' (firm copy)';

const CONTENT_SET = {
  error: 'This rule set comes with Lumilex and is the same for every firm, so it can’t be changed here. Make a firm copy to change it.',
  code: 'content_rule_set',
};

const deadlineSchema = z.object({
  id: z.string().max(80).optional(),
  label: z.string().trim().min(1).max(200),
  legalBasis: z.string().max(300).optional(),
  daysFromTrigger: z.number().int().min(0).max(3650),
  calendarType: z.enum(['calendar', 'business']).optional(),
  dependsOn: z.string().max(80).nullable().optional(),
  entityType: z.enum(['deliverable', 'hearing']).optional(),
  hearingType: z.string().max(80).nullable().optional(),
  isReglementary: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
});

const setFields = {
  name: z.string().trim().min(1).max(200),
  triggerEventLabel: z.string().trim().min(1).max(200),
  applicableMatterTypes: z.array(z.string().max(60)).min(1).max(20),
  deadlines: z.array(deadlineSchema).max(50).optional(),
};

const createSchema = z.union([
  z.object({ copyOf: z.string().min(1).max(120) }).strict(),
  z.object(setFields),
]);

const patchSchema = z.object({
  id: z.string().min(1).max(120),
  name: setFields.name.optional(),
  triggerEventLabel: setFields.triggerEventLabel.optional(),
  applicableMatterTypes: setFields.applicableMatterTypes.optional(),
  deadlines: setFields.deadlines,
});

type DeadlineInput = z.infer<typeof deadlineSchema>;

function deadlineRow(ruleSetId: string, d: DeadlineInput, idx: number) {
  return {
    rule_set_id: ruleSetId,
    id: d.id || `deadline_${idx}`,
    label: d.label,
    legal_basis: d.legalBasis ?? '',
    days_from_trigger: d.daysFromTrigger,
    calendar_type: d.calendarType ?? 'calendar',
    depends_on: d.dependsOn ?? null,
    entity_type: d.entityType ?? 'deliverable',
    hearing_type: d.hearingType ?? null,
    is_reglementary: d.isReglementary ?? false,
    notes: d.notes ?? '',
    sort_order: idx,
  };
}

// GET /api/partner/rules — the firm's rule sets with their deadlines
export async function GET() {
  const session = await getSession();
  if (!session?.user?.notionUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canEdit(session.user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const supabase = await getSupabaseServerAuthClient();
  const { data, error } = await supabase
    .from('rule_sets')
    .select(RULE_SET_SELECT)
    .eq('firm_id', session.firmId)
    .order('name');

  if (error) {
    console.error('[partner/rules] GET error:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ data: data ?? [] });
}

// POST /api/partner/rules — a new firm rule set, or a firm copy of one ({ copyOf })
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canEdit(session.user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const validation = await validateBody(req, createSchema);
  if (!validation.success) return validation.response;
  const body = validation.data;
  const firmId = session.firmId;
  const supabase = await getSupabaseServerAuthClient();

  let id: string;
  let set: { name: string; triggerEventLabel: string; applicableMatterTypes: string[]; deadlines: DeadlineInput[] };
  if ('copyOf' in body) {
    const { data: original } = await supabase
      .from('rule_sets')
      .select('id, name, trigger_event_label, applicable_matter_types, rule_deadlines(*)')
      .eq('firm_id', firmId)
      .eq('id', body.copyOf)
      .maybeSingle();
    if (!original) return NextResponse.json({ error: 'Rule set not found' }, { status: 404 });
    id = `${original.id}-firm`;
    const { data: taken } = await supabase.from('rule_sets').select('id').eq('firm_id', firmId).eq('id', id).maybeSingle();
    if (taken) return NextResponse.json({ error: 'Your firm already has a copy of this rule set.', id }, { status: 409 });
    set = {
      name: `${original.name.slice(0, 200 - COPY_SUFFIX.length)}${COPY_SUFFIX}`,
      triggerEventLabel: original.trigger_event_label,
      applicableMatterTypes: original.applicable_matter_types ?? [],
      deadlines: ((original.rule_deadlines ?? []) as Record<string, unknown>[])
        .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
        .map((d) => ({
          id: d.id as string,
          label: d.label as string,
          legalBasis: d.legal_basis as string,
          daysFromTrigger: d.days_from_trigger as number,
          calendarType: d.calendar_type as 'calendar' | 'business',
          dependsOn: (d.depends_on as string | null) ?? null,
          entityType: d.entity_type as 'deliverable' | 'hearing',
          hearingType: (d.hearing_type as string | null) ?? null,
          isReglementary: d.is_reglementary as boolean,
          notes: (d.notes as string) ?? '',
        })),
    };
  } else {
    id = `custom_${slugify(body.name)}_${Date.now()}`;
    set = { ...body, deadlines: body.deadlines ?? [] };
  }

  const { error: setError } = await supabase.from('rule_sets').insert({
    firm_id: firmId,
    id,
    name: set.name,
    trigger_event_label: set.triggerEventLabel,
    applicable_matter_types: set.applicableMatterTypes,
    source: 'firm',
    created_by: session.user.notionUserId,
  });
  if (setError) {
    console.error('[partner/rules] POST rule_sets error:', setError.message);
    return NextResponse.json({ error: setError.message }, { status: 500 });
  }

  if (set.deadlines.length > 0) {
    const { error: dlError } = await supabase.from('rule_deadlines').insert(
      set.deadlines.map((d, idx) => ({ firm_id: firmId, ...deadlineRow(id, d, idx) })),
    );
    if (dlError) {
      console.error('[partner/rules] POST rule_deadlines error:', dlError.message);
      await supabase.from('rule_sets').delete().eq('firm_id', firmId).eq('id', id);
      return NextResponse.json({ error: dlError.message }, { status: 500 });
    }
  }

  const { data } = await supabase
    .from('rule_sets')
    .select(RULE_SET_SELECT)
    .eq('firm_id', firmId)
    .eq('id', id)
    .single();

  logAudit({
    firmId,
    entityType: 'RuleSet',
    entityId: id,
    entityName: set.name,
    action: 'copyOf' in body ? 'copied' : 'created',
    newValue: 'copyOf' in body ? body.copyOf : undefined,
    performedBy: session.user.notionUserId,
    ipAddress: getClientIP(req),
  });

  return NextResponse.json({ data }, { status: 201 });
}

async function firmSetOr409(firmId: string, id: string) {
  const supabase = await getSupabaseServerAuthClient();
  const { data: existing } = await supabase
    .from('rule_sets')
    .select('name, source')
    .eq('firm_id', firmId)
    .eq('id', id)
    .maybeSingle();
  if (!existing) return { supabase, refusal: NextResponse.json({ error: 'Rule set not found' }, { status: 404 }), name: '' };
  if (existing.source !== 'firm') return { supabase, refusal: NextResponse.json(CONTENT_SET, { status: 409 }), name: '' };
  return { supabase, refusal: null, name: existing.name as string };
}

// PATCH /api/partner/rules — edit one of the firm's own rule sets
export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canEdit(session.user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const validation = await validateBody(req, patchSchema);
  if (!validation.success) return validation.response;
  const { id, name, triggerEventLabel, applicableMatterTypes, deadlines } = validation.data;
  const firmId = session.firmId;

  const { supabase, refusal } = await firmSetOr409(firmId, id);
  if (refusal) return refusal;

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (name !== undefined) updates.name = name;
  if (triggerEventLabel !== undefined) updates.trigger_event_label = triggerEventLabel;
  if (applicableMatterTypes !== undefined) updates.applicable_matter_types = applicableMatterTypes;

  const { error: updateError } = await supabase.from('rule_sets').update(updates).eq('firm_id', firmId).eq('id', id);
  if (updateError) {
    console.error('[partner/rules] PATCH error:', updateError.message);
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  if (deadlines !== undefined) {
    await supabase.from('rule_deadlines').delete().eq('firm_id', firmId).eq('rule_set_id', id);
    if (deadlines.length > 0) {
      const { error: dlError } = await supabase.from('rule_deadlines').insert(
        deadlines.map((d, idx) => ({ firm_id: firmId, ...deadlineRow(id, d, idx) })),
      );
      if (dlError) {
        console.error('[partner/rules] PATCH deadlines error:', dlError.message);
        return NextResponse.json({ error: dlError.message }, { status: 500 });
      }
    }
  }

  logAudit({
    firmId,
    entityType: 'RuleSet',
    entityId: id,
    entityName: name,
    action: 'updated',
    performedBy: session.user.notionUserId,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ ok: true });
}

// DELETE /api/partner/rules?id= — delete one of the firm's own rule sets
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!canEdit(session.user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const firmId = session.firmId;

  const { supabase, refusal, name } = await firmSetOr409(firmId, id);
  if (refusal) return refusal;

  const { error } = await supabase.from('rule_sets').delete().eq('firm_id', firmId).eq('id', id);
  if (error) {
    console.error('[partner/rules] DELETE error:', error.message);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  logAudit({
    firmId,
    entityType: 'RuleSet',
    entityId: id,
    entityName: name,
    action: 'deleted',
    performedBy: session.user.notionUserId,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ ok: true });
}
