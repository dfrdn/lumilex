import { ShieldAlert, ShieldCheck } from 'lucide-react';

/*
 * What a catalog's review says about an app from outside the firm, in the
 * same words wherever it is shown: the catalog, the authorize page and the
 * app's own page. Verified means one thing only — a reviewer checked this
 * exact manifest against a published checklist, and its publisher proved its
 * domain — and the text says what it does not mean too.
 */

export interface VerifiedFacts {
  by: string;
  on: string;
  expires: string;
  review: string;
  publisher: string;
  domain: string;
  catalog: string;
}

const formatDay = (d: string) =>
  new Date(`${d}T00:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' });

export default function VerifiedMark({ verified, compact = false }: { verified: VerifiedFacts | null; compact?: boolean }) {
  if (!verified) {
    return (
      <p data-verified="no" className="flex items-start gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Not reviewed.{compact ? '' : ' No catalog your Lumilex trusts has reviewed this exact version. Read what it asks for before you agree.'}
        </span>
      </p>
    );
  }
  return (
    <div data-verified="yes" className="space-y-1 text-[12px] text-emerald-800 dark:text-emerald-200">
      <p className="flex items-start gap-1.5">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          <span className="font-semibold">Verified</span> by {verified.by} on {formatDay(verified.on)}, until {formatDay(verified.expires)}
          {compact ? '' : ` (${verified.review}, in ${verified.catalog}). ${verified.publisher} proved it runs ${verified.domain}.`}
        </span>
      </p>
      {!compact && (
        <p className="pl-5 text-stone-500 dark:text-stone-400">
          A reviewer checked this exact version: that it asks for no more than it needs, says truly where your data goes, and
          runs on its publisher’s own servers. It is not a promise about the publisher, and it does not decide for you: you still
          approve what it may see.
        </p>
      )}
    </div>
  );
}
