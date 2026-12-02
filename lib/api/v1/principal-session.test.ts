import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The principal's JWT never leaves lib/api/v1/principal-session.ts. Read as
 * text, like the status-literal gate: what matters is what the module offers,
 * and a new export that returns the token is the regression this catches.
 */
const source = readFileSync(join(process.cwd(), 'lib/api/v1/principal-session.ts'), 'utf8');

describe('principal-session', () => {
  it('exports a client and a way to forget, nothing else', () => {
    const exported = [...source.matchAll(/^export\s+(?:async\s+)?(?:function|const|let|class|interface|type)\s+(\w+)/gm)].map((m) => m[1]);
    expect(exported.sort()).toEqual(['clientForPrincipal', 'forgetPrincipalSession']);
    expect(source).not.toMatch(/^export\s+(?:default|\{)/m);
  });

  it('returns no string from either export', () => {
    expect(source).toMatch(/export async function clientForPrincipal\([\s\S]*?\): Promise<SupabaseClient \| null>/);
    expect(source).toMatch(/export async function forgetPrincipalSession\([\s\S]*?\): Promise<void>/);
  });
});
