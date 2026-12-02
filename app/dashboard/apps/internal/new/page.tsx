import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Code2 } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import { resolveFeature } from '@/lib/firm/features';
import { getFirmConfig } from '@/lib/firm/config';
import { decideAppChange } from '@/lib/apps/install-rule';
import { changeInput } from '@/lib/apps/state';
import { checkInternalSpec } from '@/lib/apps/internal';
import { installOrRequest, newInternalFacts } from '@/lib/apps/internal-route';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import InternalAppForm from '@/components/apps/InternalAppForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'New internal app' };

/*
 * The consent screen for one of the firm's own apps. Who may install it, who
 * may only ask, and who may do neither is the install rule's answer, asked
 * here for a sample app: what a person may do does not depend on which
 * scopes they tick, only on who they are and on the Developer API.
 */
export default async function NewInternalAppPage() {
  const session = await requireRouteAccess('/dashboard/apps/internal/new');
  const api = await resolveFeature(session.firmId, 'api_access');
  if (!api.available) notFound();

  const sample = checkInternalSpec({ name: 'Sample', scopes: ['tasks:read'], role: 'lawyer', disclosure: 'Our own systems' });
  if (!sample.ok) throw new Error('sample internal app does not validate');
  const [facts, firm] = await Promise.all([newInternalFacts(session.firmId, sample.spec), getFirmConfig(session.firmId)]);
  const change = installOrRequest(facts, session, facts.consentHash);
  const decision = decideAppChange(changeInput(facts, session, change, facts.consentHash));

  return (
    <>
      <PageHeader
        icon={<Code2 className="w-5 h-5" />}
        title="New internal app"
        subtitle="Software your firm runs that reads or updates its records through the API. It acts as an account of its own, at the access level you choose, and only for what you tick."
      />
      <SectionCard title="What it is, and what it may do" icon={<Code2 />}>
        <InternalAppForm
          mode={decision.ok ? (change.kind === 'request' ? 'request' : 'install') : null}
          refusal={decision.ok ? null : decision.message}
          firmName={firm.name}
        />
      </SectionCard>
    </>
  );
}
