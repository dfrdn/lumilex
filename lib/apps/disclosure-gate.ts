import { NextResponse } from 'next/server';
import { appById } from './registry';
import { installUnit } from './install-unit';
import { consentDocument, disclosureGranted } from './consent';
import { loadLiveInstallations } from './installations';

/*
 * The gate on an optional path that sends data out (a `gate: 'call'`
 * disclosure, docs/rfcs/0001-implementation-spec.md 0.6). The app runs without
 * it; the one call site that sends asks here first, and a partner grants it on
 * the app's own page. registry.test.ts fails on a call-gated disclosure that
 * no `requireDisclosure` names.
 */

/** Thrown by {@link requireDisclosure}; shaped like `FeatureDisabledError` so routes map it the same way. */
export class DisclosureNotGrantedError extends Error {
  readonly appId: string;
  readonly disclosureId: string;
  constructor(appId: string, disclosureId: string) {
    super(`Disclosure "${disclosureId}" of app "${appId}" has not been granted by this firm.`);
    this.name = 'DisclosureNotGrantedError';
    this.appId = appId;
    this.disclosureId = disclosureId;
  }
}

/** Throw unless a partner of this firm has granted this disclosure, in its current form. */
export async function requireDisclosure(firmId: string, appId: string, disclosureId: string): Promise<void> {
  const app = appById(appId);
  const disclosure = app?.sendsOut.find((d) => d.id === disclosureId);
  // An unknown id is a programming error, and fails closed like everything else here.
  if (!app || !disclosure) throw new DisclosureNotGrantedError(appId, disclosureId);

  const installation = (await loadLiveInstallations(firmId)).get(appId);
  const unitDisclosures = consentDocument(installUnit(appId)).disclosures;
  if (!installation || !disclosureGranted(installation, unitDisclosures, disclosure)) {
    throw new DisclosureNotGrantedError(appId, disclosureId);
  }
}

/** The 403 for a refusal from {@link requireDisclosure}; null for any other error. */
export function disclosureRefusal(err: unknown): NextResponse | null {
  if (!(err instanceof DisclosureNotGrantedError)) return null;
  return NextResponse.json(
    {
      error: 'disclosure_not_granted',
      message: 'A partner has to approve sending this outside the firm first, on the app’s page under Apps.',
      consent_url: `/dashboard/apps/${err.appId}#${err.disclosureId}`,
    },
    { status: 403 },
  );
}
