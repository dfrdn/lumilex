import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Plug, ShieldAlert, ShieldCheck } from 'lucide-react';
import { getSession } from '@/lib/session';
import { getFirmConfig } from '@/lib/firm/config';
import { planAuthorize, type AuthorizePlan } from '@/lib/oauth/authorize-flow';
import { authorizeQuery } from '@/lib/oauth/authorize';
import { SCOPE_TEXT } from '@/lib/apps/scopes';
import { CARD } from '@/components/ui/tone';
import Button from '@/components/ui/Button';
import { MetaChip } from '@/components/ui/primitives';
import { ConsentDocumentView } from '@/components/apps/ConsentSheet';
import SourceLink from '@/components/SourceLink';
import VerifiedMark from '@/components/apps/VerifiedMark';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Connect an app', referrer: 'no-referrer' };

/*
 * Where an app from outside the firm sends a person to be installed or
 * connected (docs/rfcs/0001-implementation-spec.md, G3). The request is
 * decided by lib/oauth/authorize-flow.ts; this page only shows the answer.
 * Every refusal stays here: nothing on this page sends anyone to an address
 * the app's manifest does not list exactly. Never framed (next.config.ts).
 */

function Shell({ children, view }: { children: React.ReactNode; view: string }) {
  return (
    <main data-oauth-view={view} className="min-h-screen bg-stone-50 px-4 py-10 dark:bg-stone-950">
      <div className="mx-auto w-full max-w-xl space-y-4">
        {children}
        <p className="text-center text-[11px] text-stone-400"><SourceLink /></p>
      </div>
    </main>
  );
}

/** The review that covers what this page is about: the catalog's, for a new install; the one kept with the installation, after. */
function reviewOf(plan: Extract<AuthorizePlan, { manifest: unknown }>) {
  if (plan.view === 'install' || plan.view === 'request') return plan.catalog?.verified ?? null;
  return plan.facts.installations[0]?.verified ?? null;
}

function AppHeading({ plan, firmName }: { plan: Extract<AuthorizePlan, { manifest: unknown }>; firmName: string }) {
  const m = plan.manifest;
  return (
    <div className="flex items-start gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element -- the icon is embedded in the manifest, never fetched from its maker */}
      <img src={`data:image/png;base64,${m.icon.png_base64}`} alt="" width={48} height={48} className="h-12 w-12 rounded-lg border border-stone-200 dark:border-white/10" />
      <div className="min-w-0">
        <h1 className="text-lg font-semibold text-stone-900 dark:text-stone-50">{m.name}</h1>
        <p className="text-[13px] text-stone-600 dark:text-stone-300">
          From <span className="font-semibold text-stone-900 dark:text-stone-50">{plan.host}</span>, made by {m.publisher.name}
        </p>
        <div className="mt-1"><VerifiedMark verified={reviewOf(plan)} /></div>
        <p className="mt-1 text-[12px] text-stone-500 dark:text-stone-400">For {firmName}</p>
      </div>
    </div>
  );
}

function Answer({
  plan, consentHash, manifestSha256, agreement, allow, note,
}: {
  plan: Extract<AuthorizePlan, { params: unknown }>;
  consentHash?: string;
  manifestSha256?: string;
  agreement?: string;
  allow: string;
  note?: boolean;
}) {
  return (
    <form method="post" action="/api/oauth/authorize" className="space-y-4" data-consent-hash={consentHash ?? ''} data-manifest-sha256={manifestSha256 ?? ''}>
      <input type="hidden" name="query" value={authorizeQuery(plan.params)} />
      {consentHash && <input type="hidden" name="consent_hash" value={consentHash} />}
      {manifestSha256 && <input type="hidden" name="manifest_sha256" value={manifestSha256} />}
      {note && (
        <label className="block text-[13px] text-stone-700 dark:text-stone-200">
          A note for the partner (optional)
          <textarea name="note" maxLength={500} rows={2} className="mt-1 w-full rounded-lg border border-stone-200 bg-transparent px-3 py-2 text-sm dark:border-white/10" />
        </label>
      )}
      {agreement && (
        <label className="flex items-start gap-2 text-[13px] font-medium text-stone-800 dark:text-stone-100">
          <input type="checkbox" name="agree" required className="mt-0.5" />
          {agreement}
        </label>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="submit" name="decision" value="deny" variant="subtle" formNoValidate>Cancel</Button>
        <Button type="submit" name="decision" value="allow" variant="primary">{allow}</Button>
      </div>
    </form>
  );
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const session = await getSession();
  if (!session) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(raw)) if (typeof v === 'string') q.set(k, v);
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${q.toString()}`)}`);
  }
  const { stale, ...request } = raw;
  const [plan, firm] = await Promise.all([planAuthorize(session, request), getFirmConfig(session.firmId)]);

  if (plan.view === 'error') {
    return (
      <Shell view="error">
        <section className={`${CARD} p-5`} data-oauth-error={plan.error}>
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 text-rose-600" />
            <div>
              <h1 className="text-base font-semibold text-stone-900 dark:text-stone-50">This app can’t be connected</h1>
              <p className="mt-1 text-[13px] text-stone-600 dark:text-stone-300">{plan.message}</p>
              {plan.problems.length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-[12px] text-stone-500 dark:text-stone-400">
                  {plan.problems.slice(0, 20).map((p, i) => <li key={i}><code>{p.pointer || '/'}</code> {p.detail}</li>)}
                </ul>
              )}
            </div>
          </div>
        </section>
      </Shell>
    );
  }

  if (plan.view === 'refused') {
    return (
      <Shell view="refused">
        <section className={`${CARD} space-y-4 p-5`}>
          <h1 className="text-base font-semibold text-stone-900 dark:text-stone-50">{plan.appName}</h1>
          <p className="text-[13px] text-stone-600 dark:text-stone-300">{plan.message}</p>
          <div className="flex justify-end"><Button href={plan.deny} variant="subtle">Back to the app</Button></div>
        </section>
      </Shell>
    );
  }

  const staleNote = stale ? (
    <p className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
      The app changed while you were reading. This is what it asks for now.
    </p>
  ) : null;

  if (plan.view === 'install' || plan.view === 'request') {
    const request = plan.view === 'request';
    return (
      <Shell view={plan.view}>
        <section className={`${CARD} space-y-5 p-5`}>
          <AppHeading plan={plan} firmName={firm.name} />
          {staleNote}
          {request && (
            <p className="text-[13px] text-stone-600 dark:text-stone-300">
              A partner approves apps for the firm. They will see what you see here; once they approve, open the app again to connect it.
            </p>
          )}
          <ConsentDocumentView document={plan.facts.document} />
          <Answer
            plan={plan}
            consentHash={plan.facts.consentHash}
            manifestSha256={plan.manifestSha256}
            agreement={request
              ? `I’m asking a partner to approve this for ${firm.name}. My name is recorded.`
              : `I approve this for ${firm.name}. My name is recorded.`}
            allow={request ? 'Ask a partner to approve' : 'Install'}
            note={request}
          />
        </section>
      </Shell>
    );
  }

  if (plan.view === 'connect') {
    return (
      <Shell view="connect">
        <section className={`${CARD} space-y-5 p-5`}>
          <AppHeading plan={plan} firmName={firm.name} />
          <p className="flex items-start gap-2 text-[13px] text-stone-600 dark:text-stone-300">
            <ShieldCheck className="mt-0.5 h-4 w-4 text-emerald-600" />
            Your firm installed it. Connecting lets it act as its own account again, within what was approved:
          </p>
          <div className="flex flex-wrap gap-1.5">{plan.scopes.map((s) => <MetaChip key={s}>{SCOPE_TEXT[s]}</MetaChip>)}</div>
          <Answer plan={plan} allow="Connect" />
        </section>
      </Shell>
    );
  }

  if (plan.view !== 'delegate') return null;
  return (
    <Shell view="delegate">
      <section className={`${CARD} space-y-5 p-5`}>
        <AppHeading plan={plan} firmName={firm.name} />
        {staleNote}
        <p className="flex items-start gap-2 text-[13px] text-stone-600 dark:text-stone-300">
          <Plug className="mt-0.5 h-4 w-4" />
          Connect it for yourself. It acts as you, sees only what you can see, and you can revoke it any time on its page under Apps.
        </p>
        <ConsentDocumentView document={plan.document} />
        <Answer
          plan={plan}
          consentHash={plan.consentHash}
          agreement="I let this app act as me, within what is listed here."
          allow="Connect for myself"
        />
      </section>
    </Shell>
  );
}
