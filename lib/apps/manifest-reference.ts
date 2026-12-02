import { z } from 'zod';
import {
  ICON_MAX_PX, ICON_MIN_PX, MAX_ICON_BYTES, RESERVED_ID_PREFIXES, connectedManifestSchema, type ConnectedManifest,
} from './connected-manifest';
import { PANEL_LOCATIONS, PANEL_MAX_HEIGHT, PANEL_MIN_HEIGHT } from './panels';

/*
 * The field reference in docs/developers/manifest.md, generated
 * (docs/rfcs/0001-implementation-spec.md, G6). The shape of each field — its
 * type, which are required, every length and count limit — is read from
 * connectedManifestSchema's own JSON Schema, so it cannot drift from what is
 * enforced. What a schema cannot hold (parseConnectedManifest's checks against
 * the address the manifest is served from) is the wording below, one entry
 * per field: a field added to the schema without one fails
 * `npm run verify:content`, as does a stale block in the document.
 */

type Field = keyof ConnectedManifest;

const ICON_KB = MAX_ICON_BYTES / 1024;

/** The rules each field is held to beyond its shape. */
export const MANIFEST_FIELD_RULES: Record<Field, string> = {
  manifestVersion: '',
  id: `Your manifest host reversed, then one name: a manifest on \`notifier.example.com\` has an id \`com.example.notifier.<name>\`. ${RESERVED_ID_PREFIXES.map((p) => `\`${p}\``).join(' and ')} are reserved.`,
  version: 'A semantic version such as `1.2.0`.',
  name: '',
  publisher: '',
  description: '',
  homepage: '',
  privacyPolicy: '',
  support: '',
  icon: `A square PNG of ${ICON_MIN_PX}–${ICON_MAX_PX} pixels, at most ${ICON_KB} KB once decoded, embedded as base64. The firm keeps its own copy; no viewer's browser ever asks your server for it. No SVG, no URL.`,
  redirectUris: 'Each an exact https address on your manifest host or under it: no fragment, no wildcard, no port, no IP address, never the Lumilex instance\'s own address or a firm\'s. Each listed once.',
  jwks: 'Ed25519 public keys (`kty: "OKP"`, `crv: "Ed25519"`), each with its own `kid`. A key with a private part (`d`) is refused.',
  principal: '`service` acts as an account of its own, `delegate` only as each person who connects it, `both` either.',
  serviceRole: 'The access level of the app\'s own account. Required unless `principal` is `delegate`, and absent then. Never a partner.',
  scopes: 'Each [scope](authentication.md) once, with why you need it. `settings`, `audit` and `expenses` are never granted. `proposals:write` only with `agents`, and then nothing else but reads and `webhooks:manage`.',
  disclosures: 'Where what you read goes, each with its own `id`. At least one if you read anything.',
  webhookHosts: 'Lowercase host names events may be sent to: your manifest host or under it, never the instance\'s or a firm\'s. Required when you receive events.',
  events: '[Events](events.md) you receive, each needing its read scope, with `webhooks:manage` and `webhookHosts`. Not with `principal: "delegate"`.',
  panels: `[Panels](panels.md): your page in a frame on a record's page. Each with its own \`id\`, a \`location\` (${PANEL_LOCATIONS.map((l) => `\`${l}\``).join(', ')}) whose read scope you hold, a \`title\`, an exact https \`url\` on your manifest host or under it, and a \`height\` of ${PANEL_MIN_HEIGHT}–${PANEL_MAX_HEIGHT} pixels.`,
  actions: '[Actions](panels.md#actions): an entry on a record\'s page that opens your page in a new tab, posting it a context. The same `id`, `location` and `url` rules as panels, with a `label`.',
  agents: '[Agents](agents.md): software of yours that files suggestions a person accepts or dismisses. Each with its own kebab-case `key`, a `name`, a `description` and the kinds it `proposes`. Needs `proposals:write` and `principal` `service` or `both`, and then only read scopes and `webhooks:manage` beside it.',
};

interface Js {
  type?: string;
  const?: unknown;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  format?: string;
  items?: Js;
  properties?: Record<string, Js>;
  required?: string[];
}

const range = (min: number | undefined, max: number | undefined, unit: string) => {
  if (min !== undefined && max !== undefined) return min === max ? `${min} ${unit}` : `${min}–${max} ${unit}`;
  if (max !== undefined) return `at most ${max} ${unit}`;
  if (min !== undefined) return `at least ${min} ${unit}`;
  return '';
};

function shape(js: Js): string {
  if (js.const !== undefined) return `\`${JSON.stringify(js.const)}\``;
  if (js.enum) return `one of ${js.enum.map((v) => `\`${String(v)}\``).join(', ')}`;
  if (js.type === 'string') {
    if (js.pattern === '^https:\\/\\/[^\\s]+$') return `an https address (${range(undefined, js.maxLength, 'characters')})`;
    if (js.format === 'email') return `an email address (${range(js.minLength, js.maxLength, 'characters')})`;
    const len = range(js.minLength === 1 ? undefined : js.minLength, js.maxLength, 'characters');
    return len ? `text, ${len}` : 'text';
  }
  if (js.type === 'array' && js.items) {
    const n = range(js.minItems, js.maxItems, 'items');
    return `a list${n ? ` of ${n}` : ''}, each ${shape(js.items)}`;
  }
  if (js.type === 'object' && js.properties) {
    const req = new Set(js.required ?? []);
    const keys = Object.entries(js.properties).map(([k, v]) => `\`${k}\`${req.has(k) ? '' : '?'}: ${shape(v)}`);
    return `{ ${keys.join('; ')} }`;
  }
  return js.type ?? 'any';
}

const cell = (text: string) => text.replace(/\|/g, '\\|');

/** The Markdown table, from the schema and the rules. */
export function manifestFieldTable(): string {
  const js = z.toJSONSchema(connectedManifestSchema, { target: 'draft-2020-12', io: 'input' }) as Js;
  const required = new Set(js.required ?? []);
  const rows = Object.entries(js.properties ?? {}).map(([field, prop]) => {
    const rule = MANIFEST_FIELD_RULES[field as Field];
    if (rule === undefined) throw new Error(`manifest field ${field} has no entry in MANIFEST_FIELD_RULES`);
    return `| \`${field}\` | ${required.has(field) ? 'required' : 'optional'} | ${cell(shape(prop))} | ${cell(rule)} |`;
  });
  return ['| Field | | Shape | Rule |', '|---|---|---|---|', ...rows].join('\n');
}

export const MANIFEST_REFERENCE_START = '<!-- generated: manifest fields (npm run content:check -- --write) -->';
export const MANIFEST_REFERENCE_END = '<!-- /generated -->';

/** The document with its generated block replaced; null when it has no markers. */
export function withManifestReference(doc: string): string | null {
  const start = doc.indexOf(MANIFEST_REFERENCE_START);
  const end = doc.indexOf(MANIFEST_REFERENCE_END);
  if (start < 0 || end < start) return null;
  return `${doc.slice(0, start + MANIFEST_REFERENCE_START.length)}\n${manifestFieldTable()}\n${doc.slice(end)}`;
}
