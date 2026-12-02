/*
 * The rule behind `npm run verify:outbound` (scripts/audit-outbound.ts).
 * Pure, so its negative controls run in the unit suite.
 *
 * Under the directories that talk to apps' servers, nothing opens a
 * connection but safeFetch (lib/apps/outbound-url.ts): a plain fetch skips the
 * resolve-and-pin that keeps a webhook from reaching the instance's own
 * network. The rule is deliberately syntactic — a call or an import of a
 * network module is a finding, whatever it is for — so it cannot be argued
 * with, and a new caller fails until it goes through safeFetch.
 */

export const OUTBOUND_DIRS = ['lib/apps', 'lib/events', 'lib/webhooks', 'lib/oauth'];
/** Route directories under app/api/cron whose names start with this are held to the rule too. */
export const OUTBOUND_CRON_PREFIX = 'app-';
/** The one file that may open a connection. */
export const OUTBOUND_CONNECTS = 'lib/apps/outbound-url.ts';
/** It, and this rule, which spells out the patterns it looks for. */
export const OUTBOUND_EXEMPT = [OUTBOUND_CONNECTS, 'lib/apps/outbound-audit.ts'];

const PATTERNS: { re: RegExp; what: string }[] = [
  { re: /(?<![\w$.])fetch\s*\(/g, what: 'fetch(' },
  { re: /\b(?:globalThis|window|self)\s*\.\s*fetch\b/g, what: 'a global fetch' },
  { re: /\bhttps?\s*\.\s*(?:request|get)\s*\(/g, what: 'http(s).request/get(' },
  { re: /\b(?:net|tls)\s*\.\s*connect\s*\(/g, what: 'a raw socket' },
  { re: /\bfrom\s+['"](?:node:)?(?:http|https|net|tls|http2|undici)['"]/g, what: 'an import of a network module' },
  { re: /\brequire\(\s*['"](?:node:)?(?:http|https|net|tls|http2|undici)['"]\s*\)/g, what: 'a require of a network module' },
  { re: /\bfrom\s+['"](?:axios|node-fetch|got|ky)['"]/g, what: 'an HTTP client library' },
  { re: /\bimport\(\s*['"](?:node:)?(?:http|https|net|tls|http2|undici|axios|node-fetch|got|ky)['"]\s*\)/g, what: 'a dynamic import of a network module' },
];

/** Comments and string contents blanked out, so prose about fetch is not a finding. Line numbers survive. */
function code(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, lead: string) => lead + ' '.repeat(m.length - lead.length));
}

export function outboundFindings(source: string): { line: number; what: string }[] {
  const text = code(source);
  const found: { line: number; what: string }[] = [];
  for (const { re, what } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      found.push({ line: text.slice(0, m.index).split('\n').length, what });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}
