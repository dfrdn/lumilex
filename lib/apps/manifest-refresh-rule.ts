import { connectedConsentDocument, type ConnectedManifest } from './connected-manifest';
import { diffConsent, type ConsentDiff } from './consent';

/*
 * What a connected app's manifest, fetched again, means for its installation
 * (docs/rfcs/0001-implementation-spec.md, G3). Pure: lib/apps/manifest-refresh.ts
 * is the IO around it, and manifest-refresh-rule.test.ts holds every branch.
 *
 *   unchanged        the approved manifest, and nothing waits;
 *   withdrawn        the approved manifest again, after a wider one was left
 *                    waiting: the publisher took it back, so it stops waiting
 *                    and nobody can approve what the app no longer asks for;
 *   still_waiting    the same wider manifest that already waits;
 *   needs_reconsent  a wider one (or a different wider one): it waits;
 *   updated          nothing a partner consented to moves either way — a new
 *                    version, new keys, new wording. Taken, and any wider
 *                    manifest that was waiting stops waiting;
 *   narrowed         it asks for less: applied at once.
 */

export type RefreshDecision =
  | { kind: 'unchanged' }
  | { kind: 'withdrawn' }
  | { kind: 'still_waiting' }
  | { kind: 'needs_reconsent'; diff: ConsentDiff }
  | { kind: 'updated'; keysRotated: boolean }
  | { kind: 'narrowed'; diff: ConsentDiff };

export function decideManifestRefresh(input: {
  approved: ConnectedManifest;
  approvedSha256: string | null;
  pendingSha256: string | null;
  fresh: ConnectedManifest;
  freshSha256: string;
  host: string;
}): RefreshDecision {
  const { approved, fresh, host } = input;
  if (input.freshSha256 === input.approvedSha256) return input.pendingSha256 ? { kind: 'withdrawn' } : { kind: 'unchanged' };

  const diff = diffConsent(connectedConsentDocument(approved, host), connectedConsentDocument(fresh, host));
  if (diff.widens) {
    return input.pendingSha256 === input.freshSha256 ? { kind: 'still_waiting' } : { kind: 'needs_reconsent', diff };
  }
  const narrower = diff.removedApps.length + diff.removedUses.length + diff.removedScopes.length
    + diff.removedDisclosures.length + diff.removedHosts.length + diff.removedEvents.length + diff.removedPlacements.length
    + diff.removedAgents.length > 0;
  if (narrower) return { kind: 'narrowed', diff };
  return { kind: 'updated', keysRotated: JSON.stringify(approved.jwks) !== JSON.stringify(fresh.jwks) };
}
