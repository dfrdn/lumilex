import { describe, expect, it } from 'vitest';
import { outboundFindings } from './outbound-audit';

describe('verify:outbound’s rule', () => {
  it.each([
    ['await fetch(url, { method: "POST" })', 'fetch('],
    ['const r = await globalThis.fetch(url)', 'a global fetch'],
    ['https.request({ host })', 'http(s).request/get('],
    ['http.get(url, cb)', 'http(s).request/get('],
    ["import * as https from 'node:https';", 'an import of a network module'],
    ["import { request } from 'undici';", 'an import of a network module'],
    ["const net = require('net');", 'a require of a network module'],
    ["import axios from 'axios';", 'an HTTP client library'],
    ['tls.connect(443, host)', 'a raw socket'],
    ["const { request } = await import('node:https');", 'a dynamic import of a network module'],
    ["const { fetch } = await import( 'undici' );", 'a dynamic import of a network module'],
  ])('flags %s', (src, what) => {
    expect(outboundFindings(src).map((f) => f.what)).toContain(what);
  });

  it('passes safeFetch, and prose about fetch in a comment', () => {
    const src = [
      '// a plain fetch( would skip the pin',
      '/* https.request( is in outbound-url only */',
      'const res = await safeFetch(url, init, opts);',
      'prefetch(x);',
      'client.fetchAll();',
    ].join('\n');
    expect(outboundFindings(src)).toEqual([]);
  });

  it('reports the line', () => {
    expect(outboundFindings('const a = 1;\n\nawait fetch(x);')).toEqual([{ line: 3, what: 'fetch(' }]);
  });
});
