import { createHmac, hkdfSync, randomUUID } from 'node:crypto';
import { getIntegrationKey, openSecretBag, sealSecretBag, SealedSecretError } from '@/lib/firm/secrets';
import { appBaseUrl } from '@/lib/app-url';
import type { Jwks } from './connected-manifest';
import { signCompactJws, verifyCompactJws, type JwsRefusal } from './jws';
import { instanceJwks, instanceSigningKeys, type InstanceSigningKey } from './signing-key';
import type { PanelLocation } from './panels';

/*
 * The context a panel or an action receives (docs/rfcs/0001-implementation-spec.md,
 * H3): a compact JWS, EdDSA, signed with the instance's own key, never the
 * app's, so an app can check it and never make one.
 *
 *   iss       this instance's origin
 *   aud       the app's id
 *   sub       a pseudonym for the viewer: stable within one installation, so
 *             the app can keep a person's settings, and unrelated across
 *             installations, so two apps (or two firms) cannot join their notes
 *   rec       the record on screen: { type, id }, with the matter of a
 *             deliverable and the kind of a subject
 *   purpose   'panel' or 'action'
 *   ins       the installation, which the app already knows
 *   vw        who is looking and where, sealed for this instance alone: the
 *             token exchange opens it, the app cannot
 *   jti, iat, exp = iat + 300
 *
 * `mintContextToken` takes a record its caller has already read through the
 * viewer's own client, so a context is never made for a record its viewer
 * cannot open. It is not an API credential: the app trades it, once, at the
 * token endpoint for a five-minute, read-only token that acts as the viewer
 * and reaches only that record (lib/oauth/token-exchange.ts).
 */

export const CONTEXT_TOKEN_SECONDS = 300;
export const CONTEXT_PURPOSES = ['panel', 'action'] as const;
export type ContextPurpose = (typeof CONTEXT_PURPOSES)[number];

export type ContextRecordType = 'matter' | 'client' | 'deliverable' | 'subject';
export type SubjectKind = 'corporation' | 'trademark' | 'case';

export interface ContextRecord {
  type: ContextRecordType;
  id: string;
  /** For a deliverable: its matter, when it has one. */
  matter_id?: string;
  /** For a subject: which kind. */
  subject_type?: SubjectKind;
}

/** A panel location's record, in the claim's shape. */
export function recordTypeOf(location: PanelLocation): { type: ContextRecordType; subject_type?: SubjectKind } {
  if (location.startsWith('subject:')) return { type: 'subject', subject_type: location.slice('subject:'.length) as SubjectKind };
  return { type: location as Exclude<ContextRecordType, 'subject'> };
}

export interface ContextClaims {
  iss: string;
  aud: string;
  sub: string;
  rec: ContextRecord;
  purpose: ContextPurpose;
  ins: string;
  vw: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface ContextViewer {
  firmId: string;
  installationId: string;
  personId: string;
}

const derive = (info: string, key: Buffer) => Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), info, 32));

/** The viewer's pseudonym for one installation. Same person, same installation, same answer; nothing else in common. */
export function viewerPseudonym(installationId: string, personId: string, key: Buffer = getIntegrationKey()): string {
  return createHmac('sha256', derive('lumilex/context/pseudonym', key))
    .update(`${installationId}\n${personId}`)
    .digest('base64url')
    .slice(0, 32);
}

function sealViewer(viewer: ContextViewer, key: Buffer): string {
  return sealSecretBag({ f: viewer.firmId, i: viewer.installationId, p: viewer.personId }, derive('lumilex/context/viewer', key));
}

function openViewer(sealed: string, key: Buffer): ContextViewer | null {
  try {
    const bag = openSecretBag(sealed, derive('lumilex/context/viewer', key));
    if (!bag.f || !bag.i || !bag.p) return null;
    return { firmId: bag.f, installationId: bag.i, personId: bag.p };
  } catch (err) {
    if (err instanceof SealedSecretError) return null;
    throw err;
  }
}

export interface MintInput {
  firmId: string;
  installation: { id: string; appId: string };
  viewerPersonId: string;
  record: ContextRecord;
  purpose: ContextPurpose;
}

export interface MintOptions {
  signer?: InstanceSigningKey;
  issuer?: string;
  integrationKey?: Buffer;
  now?: number;
}

/** Sign a context for one record one viewer has open. */
export function mintContextToken(input: MintInput, opts: MintOptions = {}): { token: string; jti: string; exp: number } {
  const signer = opts.signer ?? instanceSigningKeys().current;
  const key = opts.integrationKey ?? getIntegrationKey();
  const iat = opts.now ?? Math.floor(Date.now() / 1000);
  const jti = randomUUID();
  const claims: ContextClaims = {
    iss: opts.issuer ?? new URL(appBaseUrl()).origin,
    aud: input.installation.appId,
    sub: viewerPseudonym(input.installation.id, input.viewerPersonId, key),
    rec: input.record,
    purpose: input.purpose,
    ins: input.installation.id,
    vw: sealViewer({ firmId: input.firmId, installationId: input.installation.id, personId: input.viewerPersonId }, key),
    jti,
    iat,
    exp: iat + CONTEXT_TOKEN_SECONDS,
  };
  return { token: signCompactJws({ ...claims }, signer.privateKey, signer.kid), jti, exp: claims.exp };
}

export type ContextRefusal = JwsRefusal | 'wrong_audience_shape' | 'not_a_context' | 'viewer_unreadable';

export type ContextCheck =
  | { ok: true; claims: ContextClaims; viewer: ContextViewer }
  | { ok: false; reason: ContextRefusal };

/** Read the payload without trusting it: only to learn which audience to check the signature for. */
function peekAudience(token: string): string | null {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1])) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { aud?: unknown };
    return typeof p.aud === 'string' && p.aud.length > 0 && p.aud.length <= 120 ? p.aud : null;
  } catch {
    return null;
  }
}

const RECORD_TYPES: readonly string[] = ['matter', 'client', 'deliverable', 'subject'];

function isRecord(value: unknown): value is ContextRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return typeof r.type === 'string' && RECORD_TYPES.includes(r.type) && typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 200
    && (r.matter_id === undefined || typeof r.matter_id === 'string');
}

export interface ReadOptions {
  jwks?: Jwks;
  issuer?: string;
  integrationKey?: Buffer;
  now?: number;
}

/**
 * Check a context: signed by this instance's current or previous key, issued
 * here, unexpired, at most five minutes long, with a record and a viewer this
 * instance sealed. Whether its audience is the app presenting it, and whether
 * its jti was seen before, are the token exchange's to decide.
 */
export function readContextToken(token: string, opts: ReadOptions = {}): ContextCheck {
  const aud = peekAudience(token);
  if (!aud) return { ok: false, reason: 'wrong_audience_shape' };
  const verified = verifyCompactJws(token, opts.jwks ?? instanceJwks(), {
    aud,
    iss: opts.issuer ?? new URL(appBaseUrl()).origin,
    maxAgeSec: CONTEXT_TOKEN_SECONDS,
    now: opts.now,
  });
  if (!verified.ok) return { ok: false, reason: verified.reason };
  const c = verified.claims;
  if ((c.purpose !== 'panel' && c.purpose !== 'action') || typeof c.ins !== 'string' || typeof c.vw !== 'string'
    || typeof c.sub !== 'string' || !isRecord(c.rec) || typeof c.iat !== 'number') {
    return { ok: false, reason: 'not_a_context' };
  }
  const viewer = openViewer(c.vw, opts.integrationKey ?? getIntegrationKey());
  if (!viewer || viewer.installationId !== c.ins) return { ok: false, reason: 'viewer_unreadable' };
  return { ok: true, claims: c as unknown as ContextClaims, viewer };
}
