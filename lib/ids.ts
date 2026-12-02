/**
 * Entity names `mintId` refuses. `svc-<uuid>` is the person id an app's
 * service account acts as under RLS (lib/api/service-accounts.ts); were
 * anything else able to mint one, a team row could collide with it.
 */
const RESERVED_ENTITIES = new Set(['svc']);

/**
 * Mint a primary key for an app-created row in the legacy text-PK tables
 * (`notion_id` columns). Notion-era rows hold Notion page UUIDs; rows minted
 * before this helper existed hold `temp-<entity>-<Date.now()>` strings, which
 * collide at second granularity. The entity prefix keeps provenance readable;
 * the UUID guarantees uniqueness. Works in both server and browser runtimes.
 */
export function mintId(entity: string): string {
  if (RESERVED_ENTITIES.has(entity)) throw new Error(`mintId: '${entity}' is reserved`);
  return `${entity}-${globalThis.crypto.randomUUID()}`;
}

/** The id of a new service account: the only way to mint `svc-<uuid>`. */
export function mintServiceAccountId(): string {
  return `svc-${globalThis.crypto.randomUUID()}`;
}

/** Whether a person id belongs to an app's service account rather than a person. */
export function isServiceAccountId(personId: string | null | undefined): boolean {
  return typeof personId === 'string' && personId.startsWith('svc-');
}
