import { describe, expect, it } from 'vitest';
import { panelScopes } from './token-exchange';

describe('what a panel’s token may hold', () => {
  it('keeps the reads of the grant and file content, never a write, webhook management or an unknown scope', () => {
    expect(panelScopes(['tasks:write', 'webhooks:manage', 'matters:read', 'files:content', 'bogus'])).toEqual(['files:content', 'matters:read']);
  });

  it('holds nothing when the grant reads nothing', () => {
    expect(panelScopes(['tasks:write', 'webhooks:manage'])).toEqual([]);
  });
});
