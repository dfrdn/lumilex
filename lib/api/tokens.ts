import { createHash, randomBytes } from 'node:crypto';

/*
 * The shape of every Lumilex token (docs/rfcs/0001-implementation-spec.md, 0.1):
 *
 *   lmx_<kind>_<43 base62 characters><6 base62 characters of CRC32>
 *
 * 256 random bits in base62, then a checksum over everything before it, so a
 * mistyped or truncated token is refused without a database read. The prefix
 * is registered with secret scanners (docs/developers/authentication.md), so a
 * key pasted into a public repository is found. Stored as sha256(raw): 256
 * random bits need no slow hash. The first 16 characters are shown to people
 * to tell keys apart; they identify nothing on their own.
 */

export type TokenKind = 'api_key' | 'access' | 'refresh' | 'auth_code';

const TAG: Record<TokenKind, string> = { api_key: 'key', access: 'at', refresh: 'rt', auth_code: 'code' };
const KIND_OF_TAG = new Map(Object.entries(TAG).map(([kind, tag]) => [tag, kind as TokenKind]));

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BODY_LENGTH = 43;
const CHECK_LENGTH = 6;
export const DISPLAY_PREFIX_LENGTH = 16;

const TOKEN = /^lmx_(key|at|rt|code)_([0-9A-Za-z]{43})([0-9A-Za-z]{6})$/;

const SIXTY_TWO = BigInt(62);

function base62(value: bigint, length: number): string {
  let out = '';
  let v = value;
  for (let i = 0; i < length; i++) {
    out = ALPHABET[Number(v % SIXTY_TWO)] + out;
    v /= SIXTY_TWO;
  }
  return out;
}

let CRC_TABLE: Uint32Array | null = null;

/** CRC-32 (IEEE), the checksum secret scanners verify. */
export function crc32(text: string): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of Buffer.from(text, 'utf8')) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function checksum(head: string): string {
  return base62(BigInt(crc32(head)), CHECK_LENGTH);
}

export interface MintedToken {
  /** The token itself. Shown once and never stored. */
  raw: string;
  /** sha256(raw), lowercase hex: what `api_tokens.token_hash` holds. */
  hash: string;
  /** What people are shown to tell tokens apart. */
  prefix: string;
}

export function mintToken(kind: TokenKind): MintedToken {
  const body = base62(BigInt(`0x${randomBytes(32).toString('hex')}`), BODY_LENGTH);
  const head = `lmx_${TAG[kind]}_${body}`;
  const raw = `${head}${checksum(head)}`;
  return { raw, hash: hashToken(raw), prefix: displayPrefix(raw) };
}

export type ParsedToken = { ok: true; kind: TokenKind; raw: string } | { ok: false };

/** Whether `raw` is a well-formed token with a valid checksum. No database read. */
export function parseToken(raw: string | null | undefined): ParsedToken {
  const m = typeof raw === 'string' ? TOKEN.exec(raw.trim()) : null;
  if (!m) return { ok: false };
  const head = `lmx_${m[1]}_${m[2]}`;
  if (checksum(head) !== m[3]) return { ok: false };
  return { ok: true, kind: KIND_OF_TAG.get(m[1])!, raw: raw!.trim() };
}

export function hashToken(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function displayPrefix(raw: string): string {
  return raw.slice(0, DISPLAY_PREFIX_LENGTH);
}

/** The bearer token in an Authorization header, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return m ? m[1] : null;
}
