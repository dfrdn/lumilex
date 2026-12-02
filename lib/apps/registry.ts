import {
  Home, Scale, FileText, Calendar, CheckSquare, Paperclip, FileInput, Clock, Receipt, Wallet,
  MessageSquare, Send, BarChart3, Settings, ShieldCheck, Bell, Eye, Landmark, Building2, Stamp,
  UserPlus, Library, PenTool, Swords, ScanSearch, Scroll, Search, Sparkles, Bot, Globe,
  MessagesSquare, Share2, FileOutput, BellRing, KeyRound, Plug,
} from 'lucide-react';
import type { FeatureKey } from '@/lib/firm/feature-shape';
import type { AppCategory, AppManifest, Disclosure } from './manifest';
import { CONTENT_APPS } from './content.generated';

/*
 * Every app in Lumilex, built-in or not (docs/rfcs/0001-apps-platform.md,
 * phase 0). The page registry derives each page's feature gate from the app
 * that owns it, the Apps page lists these, and registry.test.ts holds the two
 * registries in agreement: every page belongs to exactly one app, every
 * feature key to at least one.
 *
 * `sendsOut` is a claim to a firm about its clients' data. Keep it to what the
 * code does: the AI keys' recipients follow FEATURE_SPECS in
 * lib/firm/features.ts, and client mail goes through `sendClientMail`.
 */

/**
 * Every disclosure took its current form on this day, when installs began. An
 * installation carried over from the operator's switch counts as having
 * granted each disclosure dated on or before it (lib/apps/consent.ts).
 */
export const GRANDFATHERED_ON = '2026-11-28';
const SINCE = GRANDFATHERED_ON;
const ABROAD = 'Outside the Philippines';

const ANTHROPIC = 'Anthropic (Claude)';
const VOYAGE = 'Voyage AI';
const RESEND = 'Resend, the email service';
const FIRM_MICROSOFT = 'Your firm’s own Microsoft 365';

export const APPS: readonly AppManifest[] = [
  // ── System apps ─────────────────────────────────────────────────────
  {
    id: 'home', name: 'Home', kind: 'system', category: 'workspace', icon: Home,
    description: 'Each person’s dashboard, the team dashboards, and the pages that list every app and tool.',
    pages: ['/dashboard', '/admin', '/admin/team-dashboard', '/finance', '/finance/team-dashboard', '/dashboard/tools', '/dashboard/apps', '/liaison/apps'],
    uses: ['matters', 'deliverables', 'tasks', 'calendar', 'time'],
    sendsOut: [],
  },
  {
    id: 'matters', name: 'Matters & clients', kind: 'system', category: 'workspace', icon: Scale,
    description: 'Clients and their matters: the team, fee terms, parties and conflict checks.',
    pages: ['/dashboard/my-matters', '/dashboard/matters', '/dashboard/clients', '/dashboard/matter-groups', '/admin/clients', '/admin/matters', '/admin/parties', '/dashboard/partner/clients', '/dashboard/partner/matters'],
    uses: ['clients', 'matters', 'people'],
    sendsOut: [],
  },
  {
    id: 'deliverables', name: 'Deliverables', kind: 'system', category: 'workspace', icon: FileText,
    description: 'Every piece of work from drafting through review to filing, with its versions and hand-offs.',
    pages: [
      '/dashboard/deliverables', '/dashboard/deliverables?view=filings', '/dashboard/deliverables?view=status-reports',
      '/dashboard/deliverables?view=internal', '/admin/deliverables', '/admin/status_reports', '/admin/filings',
      '/admin/finalize', '/admin/signatures', '/dashboard/partner/pre-finalizing',
    ],
    uses: ['deliverables', 'files', 'matters'],
    sendsOut: [],
  },
  {
    id: 'calendar', name: 'Calendar', kind: 'system', category: 'workspace', icon: Calendar,
    description: 'Hearings, meetings and deadlines, the court-rule deadline chains, and each person’s calendar feed.',
    pages: [
      '/dashboard/calendar', '/dashboard/calendar?tab=meetings', '/dashboard/calendar?tab=hearings',
      '/admin/calendar', '/admin/meetings', '/admin/hearings', '/admin/ph_holidays', '/liaison/calendar',
      '/dashboard/partner/rules',
    ],
    uses: ['calendar', 'deliverables', 'matters'],
    sendsOut: [
      { id: 'calendar-feed', since: SINCE, to: 'Your own calendar app', what: 'Your hearings, meetings and deadlines, only if you subscribe to your personal feed.' },
    ],
  },
  {
    id: 'tasks', name: 'Tasks', kind: 'system', category: 'workspace', icon: CheckSquare,
    description: 'To-dos on matters and for each person.',
    pages: ['/dashboard/tasks', '/admin/tasks', '/admin/my-tasks', '/finance/my-tasks'],
    uses: ['tasks', 'matters'],
    writes: ['tasks'],
    sendsOut: [],
  },
  {
    id: 'files', name: 'Files', kind: 'system', category: 'workspace', icon: Paperclip,
    description: 'Incoming and filed documents, stored under your firm.',
    pages: ['/dashboard/files', '/admin/files'],
    uses: ['files', 'matters'],
    sendsOut: [],
  },
  {
    id: 'documents', name: 'Documents & templates', kind: 'system', category: 'workspace', icon: FileInput,
    description: 'Documents generated from your firm’s templates, on its letterhead.',
    pages: ['/dashboard/documents', '/admin/templates', '/finance/templates'],
    uses: ['files', 'matters', 'clients'],
    sendsOut: [],
  },
  {
    id: 'time', name: 'Time records', kind: 'system', category: 'workspace', icon: Clock,
    description: 'Daily time records, billable and not.',
    pages: ['/dashboard/my-dtr', '/liaison/my-dtr'],
    uses: ['time', 'matters'],
    sendsOut: [],
  },
  {
    id: 'billing', name: 'Billing', kind: 'system', category: 'finance', icon: Receipt,
    description: 'Time review, invoices on your letterhead, receivables, the ledger, rates and fee schedules.',
    pages: [
      '/finance/dtr-review', '/finance/invoices', '/finance/receivables', '/finance/ledger', '/finance/billing-configs',
      '/finance/rates', '/finance/settings/firm-invoice', '/dashboard/partner/billing-review', '/admin/fee-schedule',
    ],
    uses: ['time', 'invoices', 'clients', 'matters'],
    sendsOut: [
      { id: 'resend-billing-mail', since: SINCE, location: ABROAD, to: RESEND, what: 'Billing statements and payment follow-ups, when your finance team sends them to a client.' },
    ],
  },
  {
    id: 'finance', name: 'Expenses & insights', kind: 'system', category: 'finance', icon: Wallet,
    description: 'Matter and operating expenses, reimbursements, staff costs, cash flow and profitability.',
    pages: [
      '/finance/insights', '/finance/insights?tab=cash-flow', '/finance/insights?tab=profitability', '/finance/expenses',
      '/finance/operating-expenses', '/finance/reimbursements', '/finance/employees', '/finance/settings/expense-categories',
      '/dashboard/partner/finance-overview',
    ],
    uses: ['expenses', 'invoices', 'time', 'people'],
    sendsOut: [],
  },
  {
    id: 'chat', name: 'Chat', kind: 'system', category: 'workspace', icon: MessageSquare,
    description: 'Direct messages, group channels and a channel for each matter.',
    pages: ['/chat'],
    uses: ['matters', 'people', 'files'],
    sendsOut: [],
  },
  {
    id: 'requests', name: 'Leave & requests', kind: 'system', category: 'firm', icon: Send,
    description: 'Leave and other requests, the partners’ decisions on them, and feedback.',
    pages: ['/dashboard/my-submissions', '/liaison/my-requests', '/dashboard/partner/leaves', '/dashboard/partner/feedbacks'],
    uses: ['people'],
    sendsOut: [],
  },
  {
    id: 'oversight', name: 'Reports & oversight', kind: 'system', category: 'firm', icon: BarChart3,
    description: 'The partners’ view of the firm: workload, lawyers, and reports.',
    pages: ['/dashboard/partner', '/dashboard/partner/lawyers', '/dashboard/partner/reports', '/admin/reports'],
    uses: ['matters', 'deliverables', 'time', 'invoices', 'people'],
    sendsOut: [],
  },
  {
    id: 'notifications', name: 'Notifications', kind: 'system', category: 'firm', icon: Bell,
    description: 'Notifications inside the app and the daily briefing email.',
    pages: [],
    uses: ['deliverables', 'tasks', 'calendar', 'people'],
    sendsOut: [
      { id: 'resend-staff-mail', since: SINCE, location: ABROAD, to: RESEND, what: 'The daily briefing and notification emails, to your own staff.' },
    ],
  },
  {
    id: 'settings', name: 'Settings', kind: 'system', category: 'firm', icon: Settings,
    description: 'Each person’s settings, and the firm’s: users, lists, rules and profile.',
    pages: [
      '/dashboard/settings', '/liaison/settings', '/admin/settings', '/admin/settings/enums', '/finance/settings',
      '/admin/firm-profile', '/admin/sla-rules', '/admin/users',
    ],
    uses: ['settings', 'people'],
    sendsOut: [],
  },
  {
    id: 'audit', name: 'Audit log', kind: 'system', category: 'firm', icon: ShieldCheck,
    description: 'What changed in the firm’s records, who changed it and when.',
    pages: ['/admin/audit-log'],
    uses: ['audit'],
    sendsOut: [],
  },

  // ── Built-in apps ───────────────────────────────────────────────────
  {
    id: 'liaison', name: 'Liaison', kind: 'builtin', category: 'practice', icon: Eye,
    description: 'Errands, filings and court runs assigned and closed out, with their transport cost posted to the matter.',
    feature: 'liaison',
    preinstalled: true,
    pages: [
      '/liaison', '/liaison/my-errands', '/liaison/schedule', '/dashboard/liaison-schedule', '/admin/liaison-command',
      '/admin/liaison_tasks', '/finance/liaison-errand-costs', '/finance/transportation-tariff',
    ],
    routePrefixes: [
      '/liaison', '/dashboard/liaison-schedule', '/admin/liaison-command', '/admin/liaison_tasks',
      '/admin/transportation_zones', '/finance/liaison-errand-costs', '/finance/transportation-tariff',
    ],
    apiPrefixes: ['liaison-officers', 'liaison-tasks', 'transportation-zones'],
    adminEntities: ['liaison_tasks', 'transportation_zones'],
    uses: ['tasks', 'matters', 'expenses', 'calendar'],
    sendsOut: [],
  },
  {
    id: 'cases', name: 'Cases', kind: 'builtin', category: 'practice', icon: Landmark,
    description: 'Disputes as records of their own, with their proceedings and the matters that cover them.',
    feature: 'cases',
    preinstalled: true,
    pages: ['/dashboard/cases'],
    routePrefixes: ['/dashboard/cases'],
    apiPrefixes: ['cases'],
    uses: ['subjects', 'matters', 'deliverables', 'calendar'],
    sendsOut: [],
  },
  {
    id: 'corporate-secretary', name: 'Corporate Secretary', kind: 'builtin', category: 'practice', icon: Building2,
    description: 'Companies the firm looks after: registrations, officers and stockholders, compliance calendars and client reports.',
    feature: 'corporate_secretary',
    preinstalled: true,
    pages: ['/dashboard/corporations'],
    routePrefixes: ['/dashboard/corporations'],
    apiPrefixes: ['corporation', 'corporation-calendar'],
    uses: ['subjects', 'matters', 'deliverables', 'tasks', 'files'],
    sendsOut: [
      { id: 'resend-client-report', since: SINCE, gate: 'call', location: ABROAD, to: RESEND, what: 'A client report about a company, when someone sends one.' },
    ],
  },
  {
    id: 'trademarks', name: 'Trademarks', kind: 'builtin', category: 'practice', icon: Stamp,
    description: 'Marks through filing, registration, declarations of use and renewal, with office actions and client reports.',
    feature: 'trademarks',
    preinstalled: true,
    pages: ['/dashboard/trademarks', '/admin/trademarks'],
    routePrefixes: ['/dashboard/trademarks', '/admin/trademarks'],
    apiPrefixes: ['trademark', 'international-registrations'],
    adminEntities: ['trademarks'],
    uses: ['subjects', 'matters', 'deliverables', 'files'],
    sendsOut: [
      { id: 'resend-client-report', since: SINCE, gate: 'call', location: ABROAD, to: RESEND, what: 'A client report about a mark, when someone sends one.' },
    ],
  },
  {
    id: 'intake', name: 'Prospects & proposals', kind: 'builtin', category: 'clients', icon: UserPlus,
    description: 'Prospective clients from first contact to engagement, and engagement proposals on your letterhead.',
    feature: 'intake',
    preinstalled: true,
    pages: ['/dashboard/prospects', '/dashboard/prospects/proposals', '/dashboard/prospects/scope-library', '/admin/prospects'],
    routePrefixes: ['/dashboard/prospects', '/admin/prospects', '/intake'],
    apiPrefixes: ['intakes', 'proposals', 'scope-library', 'public/intake'],
    uses: ['clients', 'matters'],
    sendsOut: [],
  },
  {
    id: 'library', name: 'Library', kind: 'builtin', category: 'library', icon: Library,
    description: 'The firm’s handbook, pages distilled from its matters, and the law the firm has imported.',
    feature: 'library',
    preinstalled: true,
    pages: ['/dashboard/library'],
    routePrefixes: ['/dashboard/library'],
    apiPrefixes: ['library', 'kb', 'codes'],
    uses: ['library'],
    sendsOut: [],
  },
  {
    id: 'client-portal', name: 'Client Portal', kind: 'builtin', category: 'clients', icon: Globe,
    description: 'Clients sign in to see their matters, filed work, invoices and files, under your firm’s name.',
    feature: 'portal',
    pages: ['/admin/portal-users'],
    uses: ['clients', 'matters', 'deliverables', 'invoices', 'files', 'subjects'],
    sendsOut: [
      { id: 'portal-clients', since: SINCE, gate: 'install', to: 'Your clients, through the client portal', what: 'Their matters, filed work, invoices and files.' },
    ],
  },
  {
    id: 'document-analysis', name: 'Document analysis', kind: 'builtin', category: 'drafting', icon: Sparkles,
    description: 'AI reads matter documents to analyse files as they arrive, and to write matter briefs, executive summaries, proofreading and status-report drafts.',
    feature: 'ai_analysis',
    pages: [],
    uses: ['files', 'matters', 'deliverables'],
    sendsOut: [
      { id: 'anthropic-analysis', since: SINCE, location: ABROAD, to: ANTHROPIC, what: 'Matter documents and records, each time one is analysed or summarised.' },
    ],
  },
  {
    id: 'affidavit-review', name: 'Affidavit Review', kind: 'builtin', category: 'drafting', icon: ScanSearch,
    description: 'Checks a judicial affidavit against the rules and flags what to fix.',
    feature: 'ai_analysis',
    pages: ['/dashboard/affidavit-review'],
    uses: ['files', 'matters'],
    sendsOut: [
      { id: 'anthropic-affidavit', since: SINCE, location: ABROAD, to: ANTHROPIC, what: 'The affidavit under review.' },
    ],
  },
  {
    id: 'search', name: 'Search', kind: 'builtin', category: 'drafting', icon: Search,
    description: 'Search across documents, records and the Library by exact words and, with AI search, by meaning.',
    feature: 'ai_search',
    pages: ['/dashboard/search'],
    uses: ['files', 'matters', 'deliverables', 'library'],
    sendsOut: [
      { id: 'voyage-embeddings', since: SINCE, location: ABROAD, to: VOYAGE, what: 'Your documents and records, to index them for search by meaning, and each search query.' },
    ],
  },
  {
    id: 'drafting', name: 'Drafting Studio', kind: 'builtin', category: 'drafting', icon: PenTool,
    description: 'First drafts grounded in the firm’s own finished work.',
    feature: 'drafting',
    pages: ['/dashboard/drafting'],
    uses: ['deliverables', 'files', 'matters'],
    sendsOut: [
      { id: 'voyage-drafting', since: SINCE, location: ABROAD, to: VOYAGE, what: 'The drafting request, to find the firm’s similar finished work.' },
      { id: 'anthropic-drafting', since: SINCE, location: ABROAD, to: ANTHROPIC, what: 'The request and passages of the firm’s finished work, to write the draft.' },
    ],
  },
  {
    id: 'red-team', name: 'Red Team', kind: 'builtin', category: 'drafting', icon: Swords,
    description: 'Stress-tests a pleading for the arguments the other side will make.',
    feature: 'red_team',
    pages: ['/dashboard/red-team'],
    uses: ['deliverables', 'files'],
    sendsOut: [
      { id: 'anthropic-red-team', since: SINCE, location: ABROAD, to: ANTHROPIC, what: 'The pleading being tested.' },
    ],
  },
  {
    id: 'issuances', name: 'Issuances', kind: 'builtin', category: 'library', icon: Scroll,
    description: 'New circulars and issuances from government agencies, gathered as they are published.',
    feature: 'issuances',
    pages: ['/dashboard/issuances'],
    uses: ['library'],
    sendsOut: [
      { id: 'firecrawl', since: SINCE, location: ABROAD, to: 'Firecrawl and Anthropic (Claude)', what: 'Public government pages, fetched and read to extract each issuance. None of your firm’s records.' },
    ],
  },
  {
    id: 'assistant', name: 'Assistant', kind: 'builtin', category: 'drafting', icon: Bot,
    description: 'Answers your people’s questions about their own matters and can create tasks and entries for them, within what each may see.',
    feature: 'ai_assistant',
    pages: [],
    uses: ['matters', 'deliverables', 'tasks', 'calendar', 'files'],
    sendsOut: [
      { id: 'anthropic-assistant', since: SINCE, location: ABROAD, to: ANTHROPIC, what: 'Each question, and the records the assistant reads to answer it.' },
    ],
  },
  {
    id: 'portal-chat', name: 'Portal chat', kind: 'builtin', category: 'clients', icon: MessagesSquare,
    description: 'Lets the client portal answer clients’ questions about their matters.',
    feature: 'ai_client_chat',
    pages: [],
    uses: ['matters', 'deliverables', 'invoices'],
    sendsOut: [
      { id: 'anthropic-client-chat', since: SINCE, location: ABROAD, to: ANTHROPIC, what: 'A client’s question and what the portal shows that client.' },
    ],
  },
  {
    id: 'sharepoint', name: 'SharePoint', kind: 'builtin', category: 'integrations', icon: Share2,
    description: 'Mirrors matter documents into the firm’s own SharePoint library.',
    feature: 'sharepoint',
    pages: ['/admin/integrations'],
    uses: ['files', 'matters'],
    sendsOut: [
      { id: 'firm-m365', since: SINCE, to: FIRM_MICROSOFT, what: 'Matter documents, copied into your firm’s SharePoint library.' },
    ],
  },
  {
    id: 'word-to-pdf', name: 'Word to PDF', kind: 'builtin', category: 'integrations', icon: FileOutput,
    description: 'Converts generated Word documents to PDF.',
    feature: 'docx_pdf',
    pages: [],
    uses: ['files'],
    sendsOut: [
      { id: 'firm-m365-convert', since: SINCE, to: FIRM_MICROSOFT, what: 'Each Word document being converted, through your firm’s OneDrive.' },
    ],
  },
  {
    id: 'push', name: 'Push notifications', kind: 'builtin', category: 'integrations', icon: BellRing,
    description: 'Notifications on people’s phones and computers, even with the app closed.',
    feature: 'push',
    pages: [],
    uses: ['people'],
    sendsOut: [
      { id: 'push-service', since: SINCE, location: ABROAD, to: 'Each person’s browser push service', what: 'Encrypted notifications, for the devices that turned them on.' },
    ],
  },
  {
    id: 'developer-api', name: 'Developer API', kind: 'builtin', category: 'integrations', icon: KeyRound,
    description: 'Your firm’s own software reads and updates its records through a documented API, as internal apps a partner approves, each with its own keys.',
    feature: 'api_access',
    pages: [],
    // It sees nothing itself. Each internal app's own consent names what that
    // app reads and where it sends it (lib/apps/internal.ts).
    uses: [],
    sendsOut: [],
  },
  {
    id: 'connected-apps', name: 'Connected apps', kind: 'builtin', category: 'integrations', icon: Plug,
    description: 'Software from outside your firm, connected by its maker’s manifest after a partner reads what it will see and where it sends it. Each person may also connect one for themselves.',
    feature: 'connected_apps',
    // Where people decide what connected apps' agents suggest (RFC 0001, I).
    pages: ['/dashboard/suggestions'],
    apiPrefixes: ['agent-proposals'],
    // It sees nothing itself. Each connected app's own consent names what that
    // app reads and where it sends it (lib/apps/connected-manifest.ts).
    uses: [],
    sendsOut: [],
  },

  // ── Content: one app per file under data/ (lib/apps/content.generated.ts) ──
  ...CONTENT_APPS,
];

export const APP_CATEGORIES: readonly { id: AppCategory; label: string }[] = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'practice', label: 'Practice areas' },
  { id: 'drafting', label: 'Drafting & research' },
  { id: 'library', label: 'Library & the law' },
  { id: 'clients', label: 'Clients' },
  { id: 'finance', label: 'Finance' },
  { id: 'firm', label: 'The firm' },
  { id: 'integrations', label: 'Integrations' },
];

const APP_FOR_PAGE: ReadonlyMap<string, AppManifest> = new Map(
  APPS.flatMap((app) => app.pages.map((href) => [href, app] as const)),
);

/** The app that owns a page, by its href exactly as the page registry lists it. */
export function appForPage(href: string): AppManifest | null {
  return APP_FOR_PAGE.get(href) ?? null;
}

/** The feature keys a page is gated on: its app's switch, or none. */
export function pageFeatures(href: string): readonly FeatureKey[] | undefined {
  const feature = appForPage(href)?.feature;
  return feature ? [feature] : undefined;
}

export function appById(id: string): AppManifest | null {
  return APPS.find((a) => a.id === id) ?? null;
}

/**
 * Apps that send something out with no switch of their own to install it, and
 * why that is right. Everything else that sends data out has a `feature`, so a
 * partner consents before it does (registry.test.ts holds this).
 */
export const SYSTEM_DISCLOSURES: Readonly<Record<string, string>> = {
  calendar: 'Only a person who subscribes to their own feed sends their own calendar to their own calendar app.',
  billing: 'Billing mail is how invoices reach clients; finance sends each one by hand.',
  notifications: 'Notification and briefing mail goes only to the firm’s own staff.',
};

/** Whether a disclosure is granted by installing (the default) or on its own. */
export function disclosureGate(d: Disclosure): 'install' | 'call' {
  return d.gate ?? 'install';
}

/** Whether a firm may uninstall the app. */
export function isRemovable(app: AppManifest): boolean {
  return app.removable ?? app.kind !== 'system';
}
