import { describe, expect, it } from 'vitest';
import { PROPOSAL_COLUMNS, proposalCreateSchema, proposalSchema, toProposal } from './proposals';

const row = {
  id: 42, kind: 'task', status: 'pending', agent_id: 'app:com.example.docket.watcher:docket-watcher', matter_id: 'matter-1',
  payload: { name: 'Reply' }, dedupe_key: 'k', expires_at: null, created_at: '2026-12-06T00:00:00.000Z', decided_at: null,
  dismiss_reason: null, created_task_id: null, chain_id: null,
  decided_by: 'user-secret', reasoning: 'never echoed', installation_id: 'inst-1',
};

describe('the proposal DTO', () => {
  it('gives the app what it sent and what became of it, never who decided', () => {
    const dto = toProposal(row);
    expect(proposalSchema.safeParse(dto).success).toBe(true);
    expect(dto.agent).toBe('docket-watcher');
    expect(JSON.stringify(dto)).not.toContain('user-secret');
    expect(PROPOSAL_COLUMNS).not.toMatch(/decided_by/);
  });

  it('says a pending one past its time has lapsed, and hides a claim in progress', () => {
    const past = toProposal({ ...row, expires_at: '2026-01-01T00:00:00.000Z', decided_at: '2026-12-06T01:00:00.000Z' });
    expect(past.is_expired).toBe(true);
    expect(past.decided_at).toBeNull();
  });

  it('names what accepting made', () => {
    expect(toProposal({ ...row, status: 'confirmed', created_task_id: 'task-1' }).created).toEqual({ type: 'task', id: 'task-1' });
    expect(toProposal({ ...row, kind: 'deadline_chain', status: 'confirmed', chain_id: 7 }).created).toEqual({ type: 'deadline_chain', id: '7' });
  });
});

describe('filing a proposal', () => {
  const base = { agent: 'docket-watcher', matter_id: 'matter-1' };
  it('takes a task or a deadline chain, each with its own payload', () => {
    expect(proposalCreateSchema.safeParse({ ...base, kind: 'task', payload: { name: 'Reply' } }).success).toBe(true);
    expect(proposalCreateSchema.safeParse({ ...base, kind: 'deadline_chain', payload: { rule_set_id: 'rs', trigger_date: '2026-12-01' } }).success).toBe(true);
    expect(proposalCreateSchema.safeParse({ ...base, kind: 'deadline_chain', payload: { name: 'Reply' } }).success).toBe(false);
  });

  it('refuses another kind, an unknown field, and an agent that is not a key', () => {
    expect(proposalCreateSchema.safeParse({ ...base, kind: 'file_entry', payload: {} }).success).toBe(false);
    expect(proposalCreateSchema.safeParse({ ...base, kind: 'task', payload: { name: 'x' }, status: 'confirmed' }).success).toBe(false);
    expect(proposalCreateSchema.safeParse({ ...base, agent: 'app:other:x', kind: 'task', payload: { name: 'x' } }).success).toBe(false);
  });
});
