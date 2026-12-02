import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * PostgREST retries a transaction that fails with a serialization failure
 * (40001) or a deadlock (40P01), and keeps retrying: a function that raises
 * either on purpose never returns, and the request holds a pooled connection
 * while it spins. On the test instance one stale-state refusal looped for
 * twenty minutes. A deliberate refusal raises PTnnn instead, which PostgREST
 * answers with that HTTP status and does not retry.
 */
describe('migrations', () => {
  it('never raise a SQLSTATE PostgREST retries', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .filter((f) => /errcode\s*=\s*'40(001|P01)'/i.test(readFileSync(join(dir, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
