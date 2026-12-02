import type { FeatureReason } from '@/lib/firm/features';
import type { AppKind, DataKind } from './manifest';

/** The shared records, in the words the Apps page and the consent screen use. */
export const DATA_LABEL: Record<DataKind, string> = {
  clients: 'Clients', matters: 'Matters', subjects: 'Companies, marks & cases', deliverables: 'Deliverables',
  tasks: 'Tasks', calendar: 'Calendar', files: 'Files', time: 'Time records', invoices: 'Invoices',
  expenses: 'Expenses', people: 'People', library: 'Library', settings: 'Settings', audit: 'Audit log',
};

export const KIND_LABEL: Record<AppKind, string> = {
  system: 'System', builtin: 'Built-in', content: 'Law & content', internal: 'Your firm’s own', connected: 'From outside your firm',
};

/** Why an app with a switch is off, as the person on the Apps page reads it. */
export const OFF_REASON: Record<Exclude<FeatureReason, 'ok'>, string> = {
  blocked_on_instance: 'Blocked by whoever runs your Lumilex',
  not_entitled: 'Not available to your firm yet. Ask whoever runs your Lumilex',
  not_registered: 'Not available to your firm yet. Ask whoever runs your Lumilex',
  switched_off: 'Not installed',
  needs_reconsent: 'What it sends out changed. A partner has to approve it again',
  platform_unconfigured: 'This Lumilex isn’t set up for it yet',
  credentials_missing: 'Waiting for its connection details',
  allowance_spent: 'Paused until its usage allowance resets',
};

/** The pill an app with a switch shows, from its feature's state. */
export function switchStatus(state: { available: boolean; reason: FeatureReason }): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'muted';
  hint?: string;
} {
  if (state.available) return { label: 'On', tone: 'emerald' };
  if (state.reason === 'switched_off') return { label: 'Not installed', tone: 'muted' };
  if (state.reason === 'needs_reconsent') return { label: 'Needs approval', tone: 'amber', hint: OFF_REASON.needs_reconsent };
  if (state.reason === 'blocked_on_instance') return { label: 'Blocked', tone: 'rose', hint: OFF_REASON.blocked_on_instance };
  return { label: 'Off', tone: 'muted', hint: OFF_REASON[state.reason as Exclude<FeatureReason, 'ok'>] };
}
