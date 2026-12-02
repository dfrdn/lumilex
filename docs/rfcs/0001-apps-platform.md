# RFC 0001: Apps on Lumilex

- **Status:** Draft, open for comment
- **Started:** 2026-11-28
- **Discussion:** the pull request that adds this file

## Summary

Lumilex becomes an operating system for law firms. It has a small set of
**system services** that hold the firm's shared records and enforce its rules,
and everything a person works in is an **app** on top of them. Lumilex ships
its own apps: Matters, Deliverables, Calendar, Billing, Drafting Studio,
Corporate Secretary and the rest. Other developers and lawyers can publish
theirs through a catalog. An app is either **connected** (its code runs on the
developer's servers and talks to a firm's instance through a public API) or
**content** (data such as rule sets, codes and templates). Third-party code
never runs inside a firm's instance.

The first phase changes no feature. It gives every existing screen a manifest
and one registry, and adds an Apps page. Everything after that builds the
public API, the install flow and the catalog on the same manifest.

## Why

- **Firms differ, and today a difference means a fork or a pull request.**
  CLAUDE.md's rule is that a firm's difference is configuration, never a fork.
  An app is configuration a firm installs, so the rule can hold even for
  features we would never build ourselves.
- **Open source invites people to build on it, but there is nothing to build
  on.** No public API, no events, no extension points. The only way in is to
  change the core.
- **Most of the pieces already exist**, half-formed and in separate places
  (next section). Pulling them into one model costs less than it looks.

## What exists today

| Piece | Where | What it already does |
| --- | --- | --- |
| Per-firm switches | `FEATURE_KEYS` in `lib/firm/feature-shape.ts`, `resolveFeature` in `lib/firm/features.ts` | Eleven keys, each passing entitlement (`firms.settings.features`), registration (`firm_integrations`) and credentials before a firm gets it. An install flow in all but name. |
| Consent for data leaving | `AI_FEATURE_KEYS`, `lib/ai/gate.ts` | Every model call names a firm and a feature, and is refused unless the firm opted in. |
| Sealed credentials | `lib/firm/secrets.ts`, `firm_integrations.credentials_enc` | Per-firm secrets, encrypted, never rendered back. |
| A page registry | `lib/nav/pages.ts` (+ admin, finance, liaison) | Every page with its section, roles, description, `addedOn` and the `features` it needs. Sidebars, search, More and "New for you" all read it. |
| Who may open what | `ROUTE_ACCESS` in `lib/nav/access.ts` | One map read by the proxy, layouts, page guards and sidebars. |
| A launcher | More (`/dashboard/tools` and the area equivalents) | Lists every page a role can open and the firm's features allow. |
| Announcements | `lib/whats-new.ts` | Introduces a new page to the people who can open it. |
| Non-human actors | `lib/audit.ts`: `actor_type` `human`, `agent`, `operator` | Actions are recorded under who actually took them. |
| Safe autonomy | `lib/agents/` | Agents are registered, every run is ledgered, and they can only propose. |
| Practice areas as data | `subjects` (`corporation`, `trademark`, `person`, `case`) + detail tables | "A new practice adds a `subjects.type`, a detail table and an obligations catalog." |
| Content as data | `data/rules-of-court/`, `data/codes/`, `scripts/import-*.ts` | Public law loaded per firm, idempotently. |
| A token-scoped read | `app/api/calendar/[token]` | The one place an outside client reads firm data today, with a revocable bearer token. |

What is missing is one shape that holds them together. A feature today is a
key in one file, pages in another, a toggle on `/platform` and a consent rule
somewhere else. Several practice areas (Corporations, Trademarks, Cases,
Liaison, Proposals, the Library) are always on.

## The model: four layers

### 1. System services

The records and rules every app shares. They are never removable and have no
screens of their own.

- **Identity and access:** people, roles, firms and firm separation, `ROUTE_ACCESS`, row-level security.
- **Consent:** the AI gate, and (new) app installations and their grants.
- **The audit trail.**
- **Shared records:** clients, matters, subjects, deliverables and their status
  pipeline (`lib/deliverable-status.ts`), tasks, calendar items (hearings,
  meetings, deadlines), files and storage, time entries, invoices, payments and
  the ledger.
- **Notifications and events.**
- **Search.**

**The rule for where data lives:** data more than one app needs is a system
service. Data only one app needs belongs to that app. Invoices are a service
(Billing, the portal, profitability and any accounting export read them); a
trademark's office actions belong to the Trademarks app.

The comparison is iOS: Calendar.app is an app, and can be removed; the events
live in the system, and any app with permission reads them.

### 2. System apps

First-party, pre-installed, screens over the system services: Dashboard,
Matters, Clients, Deliverables, Calendar, Tasks, Files, Time, Billing, Chat,
Audit Log, Settings.

Most can be hidden or replaced. A firm happy with its accounting software can
switch Billing off and install an app that reads the same time entries.
Matters and Settings cannot be removed.

### 3. Optional first-party apps

First-party, switched on per firm:

| Group | Apps |
| --- | --- |
| Practice areas | Corporate Secretary, Trademarks, Cases, Liaison |
| Drafting and research | Drafting Studio, Red Team, Affidavit Review, Issuances, AI Search, Assistant |
| Library content | Rules of Court, Labor Code, Revised Corporation Code, deadline rule sets |
| Client-facing | Client Portal, portal chat, Engagement Proposals and Prospects |
| Integrations | SharePoint, Word to PDF, push notifications, the calendar feed |

### 4. Third-party apps

Built by anyone, against the same services, under the same permissions.

## What an app is

| Kind | Where its code runs | Who can make one |
| --- | --- | --- |
| **Built-in** | Inside the instance, in this repository | Lumilex, through ordinary review |
| **Connected** | On the developer's own servers; talks to the instance over the public API, events and embedded panels | Anyone |
| **Content** | Nowhere: it is data (rule sets, codes, templates, workflows, forms) the instance imports | Anyone, including lawyers who don't write code |

**There are no third-party plugins that run inside an instance.** One bad
plugin would read every firm on that database, it would bring back the forks
problem, and the AGPL would likely reach it. Built-in apps run in-process
because they are this repository's own code, but they hold themselves to the
connected-app contract (below), so the contract is proven before outside
developers depend on it.

## The manifest

Every app, built-in or not, declares one. A sketch:

```ts
interface AppManifest {
  id: string;                 // 'corporate-secretary', 'acme.viber-notifier'
  name: string;
  publisher: string;          // 'lumilex' for first-party
  kind: 'system' | 'builtin' | 'connected' | 'content';
  description: string;
  icon: string;
  category: 'practice' | 'drafting' | 'client' | 'finance' | 'integration' | 'content';
  removable: boolean;         // false for Matters and Settings

  // What it adds
  pages?: NavPage[];          // the existing page shape, sidebar and More included
  panels?: PanelSpec[];       // on matter, client, deliverable, subject pages
  actions?: ActionSpec[];     // "Send to…" on documents, matters
  subjectTypes?: string[];    // a practice area's own records
  events?: EventName[];       // what it subscribes to

  // What it may touch
  scopes: Scope[];            // 'matters:read', 'time:write', 'documents:read', …
  roles?: UserRole[];         // who in the firm can use it

  // What leaves the instance
  disclosures: Disclosure[];  // recipient, purpose, retention; empty for built-ins
                              // that send nothing out
  requires?: FeatureKey[];    // platform prerequisites (a key, mail, credentials)
}
```

From the registry of manifests the codebase derives what it now keeps by hand:
the feature keys, page gating in `visiblePages`, the `/platform` toggles, the
consent list, the More page grouping and the Apps page.

## Installing and enabling

- **The three-level check stays.** An app is available to a firm when it is
  entitled, enabled and has what it needs, exactly as `resolveFeature` decides
  today. Installing an app writes the same records.
- **An installation is a record.** A new tenant table, `app_installations`,
  holds the firm, the app, its version, the scopes granted, who installed it and
  when, with sealed credentials through `lib/firm/secrets.ts`.
- **The consent screen lists scopes and disclosures.** An app whose
  `disclosures` name a third party is consent in the same sense as an AI
  feature: approving it is a firm decision, recorded and audited.

### Who installs an app

Installing an app is the firm's decision, made by the people who answer for
its clients' data:

| Who | Can install? |
| --- | --- |
| **A partner** | Yes, after the consent screen. |
| **An admin** | Can request an app and go through the consent screen; it is installed once a partner approves the request. |
| **A lawyer in a solo practice** | Yes, after the consent screen. A firm with no active partner is a solo practice, and its lawyer stands in the partner's place. |
| Anyone else | No. They can see what is installed on the Apps page. |

- **Every install goes through the consent screen**, whoever starts it, and the
  person who approves is recorded by name, along with the scopes and
  disclosures they accepted.
- **An app update that asks for new scopes or disclosures needs consent
  again**, by the same rule. Until then it keeps running with what was granted.
- **Removing an app is easier than adding one.** A partner, an admin or a solo
  practitioner can uninstall without approval, because that only narrows what
  leaves the instance.
- **The approval is an identity check, not a role check.** It carries a name
  into the record, so `super_user` does not pass it, the same rule as
  `isManagingPartner()`.
- **The operator keeps the instance's switches, not the firm's choices.** On
  `/platform` the operator decides which catalog an instance reads, can block an
  app for the whole instance, and sees every installation. Installing within
  those limits is the firm's.
- These rules live in one pure function in `lib/apps/`, tested like
  `evaluateFeature`, and every install path asks it.

## Scopes and access

- **A connected app acts as the person who installed it, or as a service
  account the firm creates for it**, never with the service-role key. Its token
  carries that identity, so row-level security still decides what it sees.
  Scopes narrow it further: an app granted `matters:read` cannot write, whatever
  the person could.
- **Built-in apps hold to the same scopes in code.** They reach the system
  services through module interfaces in `lib/` that mirror the public API, not
  by reading any table they like. Where a built-in needs the service client, the
  usual rules hold (`getServiceDbForFirm`, firm-prefixed storage).
- **Every app action is logged as the app's.** `audit_log.actor_type` gains
  `app`, with the installation id, and `onBehalfOf` set when a person drove it,
  as `logAgentAudit` does.
- **Tokens are bearer credentials** and are treated like the calendar feed's:
  their own table, no policies, revocable, rotated on demand.

## Events and webhooks

- A published catalog of events: `deliverable.status_changed`,
  `deliverable.filed`, `hearing.scheduled`, `task.created`, `invoice.sent`,
  `payment.recorded`, `document.uploaded`, `subject.status_changed`, and so on.
- Each payload carries ids and the changed fields. An app reads anything more
  through the API under its own scopes, so an event never leaks more than the
  app could read.
- Deliveries are signed, retried with backoff, and logged per installation.
  Webhook sends fan out per firm, like every cron.

## The public API

- `/api/v1`, described by an OpenAPI document that is generated, not
  hand-written.
- Resources follow the system services: clients, matters, subjects,
  deliverables, tasks, calendar items, files, time entries, invoices.
- Versioned. A breaking change is a new version, never an edit to `v1`.
- Paged: PostgREST's silent 1,000-row limit must never reach a caller.
- Rate-limited per installation.
- Covered by the probes: an API route is a handler like any other, and
  `verify:route-auth` and `verify:rls` hold it.

## UI extension points

- **Pages:** an app's pages appear in the sidebar, More and search through the
  existing page registry.
- **Panels:** a frame on the matter, client, deliverable or subject page,
  given a short-lived signed context (who is viewing, which record).
- **Actions:** entries in "Send to…" and record menus that open the app with
  the record's context.
- Built-in apps render these as ordinary components. Connected apps render in
  an embedded frame.

## Content apps

- One format per kind, each a schema checked by `content:check` in `verify`:
  `data/rule-sets/<id>.json`, `data/codes/<code>.json` (exists),
  `data/rules-of-court/` (exists), and templates later.
- One command loads them into a firm: `npm run content:import -- <firm>`.
  Imports stay idempotent and per firm, and the law stays read-only, changed by
  re-import, never by hand.
- A code registers itself from its own file, so adding the Civil Code is one
  file and no code change.
- Sourcing rules travel with the format: the signed copy or an official
  edition, never a website's HTML alone. Every provision keeps its history, and
  a review records who checked a text.
- Lawyers contribute through issue forms ("New deadline rule set",
  "Correction to a provision") without touching JSON.

## Agents as apps

An app may register an agent. It inherits everything `lib/agents/` already
enforces: registration, a run ledger, and a cap at `propose`. Its suggestions
wait for a person in a review screen (to be built; the last one went with the
inbox). The promise to firms: **apps can suggest; only a lawyer decides.**

## The catalog

- A public catalog at lumilex.co/apps: listings, publishers, the scopes and
  disclosures each app asks for, and a "Verified" mark for apps that passed a
  security review.
- Each instance reads the catalog and installs into its own database.
- **The catalog is optional.** A self-hosted instance can point at another
  catalog or install an app from its manifest URL. Nothing about an
  installation's safety depends on our servers.
- Payments come last. At first, developers bill firms directly.

## Licensing

- Lumilex stays AGPL-3.0. Built-in apps are part of it.
- A connected app talks to Lumilex only through its API, so on the usual
  reading it is not a derivative work and may be licensed however its developer
  chooses, paid and closed included. This is what makes the catalog worth
  building for.
- Contributions to this repository come in under a DCO sign-off (see
  CONTRIBUTING.md, to be added).

## Invariants

These hold for every phase and every kind of app:

1. No third-party code runs inside an instance.
2. An app never holds the service-role key. It acts as a person or a firm's
   service account, under row-level security, narrowed by scopes.
3. Every action an app takes is in the audit trail as the app's.
4. Data leaves an instance only under a disclosure a firm admin approved.
5. An app's install is per firm; one firm's grant never reaches another.
6. Agents propose; people decide.
7. The catalog is optional.

## Phases

### Phase 0: built-in apps

- `lib/apps/`: the manifest type and a registry with a manifest for every
  existing feature and screen, system apps included.
- Feature keys, page gating, `/platform` toggles and the consent list derived
  from the registry rather than kept in parallel.
- Practice areas switchable per firm: Corporate Secretary, Trademarks, Cases,
  Liaison, Proposals, the Library packs.
- An **Apps** page: what is installed, what each reads, what it sends out.
- The install rule (partners; admins with a partner's approval; a solo
  practitioner) and its consent screen, for turning built-in apps on and off.
- **Done when** no feature changed behaviour, every gate is green, and adding a
  built-in app means writing one manifest.

### Phase 1: the public API

- Core module interfaces for the system services, used by the built-in apps.
- `/api/v1`, OpenAPI, API keys for a firm's own developers, webhooks and the
  event catalog.
- `actor_type = 'app'` in the audit trail.
- One app rebuilt on the public API alone as proof: Issuances, or a new Viber
  and Telegram notifier.
- The content formats (rule sets, codes, `content:import`).

### Phase 2: connected apps

- OAuth install with the consent screen, `app_installations`, service accounts.
- Panels and actions for connected apps.
- Agents registered by apps, and the proposal review screen.

### Phase 3: the catalog

- lumilex.co/apps, publisher accounts, the review process, the Verified mark.
- Install from the catalog, or from a manifest URL.
- Payments, if publishers want them.

## Open questions

1. **Which system apps are removable?** Billing and Time are the hard ones,
   because invoices and time entries feed the portal and profitability whether
   or not the screens are on.
2. **Does an app get its own database tables?** Practice areas do today,
   through `subjects` and detail tables in the one migration stream. Connected
   apps keep their own data on their own servers. Whether a content or built-in
   app can bring a migration of its own is undecided.
3. **Where does development happen?** The release-snapshot model
   (`scripts/publish-release.sh`) is awkward for outside contributors. An
   ecosystem probably needs day-to-day development in the public repository.
4. **How are app versions and API versions tied** when instances update at
   different times?

## Alternatives considered

- **In-process plugins (the WordPress model).** Rejected for third parties:
  shared-database blast radius, forks by another name, and AGPL reach.
- **One hosted multi-tenant platform with a single app store.** Rejected by the
  topology decision of 2026-09-25: each firm runs its own instance. The catalog
  is shared; the installs are not.
- **Integrations only (Zapier-style) without apps.** Webhooks and an API alone
  would help firms' own IT, but give no place in the UI and no way for a
  practice area to be added by someone else.
