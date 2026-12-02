# Lumilex

One system for the whole of a Philippine law firm. Every firm has the same
core: matters and clients, deliverables, the calendar, tasks, files, time,
billing and chat. On top of it sit apps: practice areas such as companies,
trademarks and cases, the client portal, opt-in AI, the firm's own tools, and
software from outside the firm.

One instance serves one firm. Each firm runs on its own database and its own
deployment, all built from this repository.

- **Try it:** [demo.lumilex.co](https://demo.lumilex.co) signs you in to a
  fictional firm as a partner, associate, finance officer, office admin or
  liaison. It resets every night.
- **Run it yourself:** [docs/self-hosting.md](docs/self-hosting.md).
- **Have it run for you:** [lumilex.co](https://lumilex.co).

## What it does

| Area | What's in it |
| --- | --- |
| **Matters and deliverables** | Matters with their team, fee terms and activity; a deliverable pipeline (drafting → review → filing) with versioned files, comments and a status board; tasks, hearings and meetings; court-rule deadline chains |
| **Subjects** | Companies, trademarks, cases and people, each with its own record and lifecycle, linked to the matters that cover them. Compliance calendars and stored status for companies, deadlines and office actions for marks, proceedings for cases |
| **Time and billing** | Daily time records, monthly and off-cycle invoices with partner review, receivables and payments, expenses and reimbursements, fee schedules, profitability |
| **Library and search** | The firm handbook, pages distilled from matters, and the Rules of Court in one library; search that pairs keyword matches with semantic results, narrowed to what the viewer may open |
| **Communication** | Firm chat with matter channels, push and email notifications, a daily briefer, and a personal calendar feed for Outlook, Google or Apple Calendar |
| **Client portal** | Clients see their matters, finished work, invoices and the companies and marks the firm chooses to show them. Off by default |
| **AI (opt-in per firm)** | Document analysis, matter briefs, drafting, Red Team review of pleadings, a staff assistant, and portal chat. Each is an app, and stays off until the firm installs it |
| **Apps** | Built-in practice areas and features, the firm's own tools on the API, and connected apps from outside the firm, installed with a partner's approval. See [Core and apps](#core-and-apps) |
| **Platform** | `/platform`, where an operator provisions firms, sets their branding, features, credentials and invoice details, chooses the app catalogs the instance trusts, and can block an app for every firm |

Firms differ by configuration, not by fork: branding, letterhead design,
features, integrations and invoice settings all live in the database and are
edited on `/platform`, and each firm chooses its own apps.

## Core and apps

The core is part of every firm and cannot be removed: home, matters and
clients, deliverables, the calendar, tasks, files, documents and templates,
time records, billing, expenses, chat, leave and requests, reports,
notifications, settings and the audit log. Everything else is an app, listed
on the **Apps** page.

- **Built-in apps** ship with Lumilex. The practice areas (Liaison, Cases,
  Corporate Secretary, Trademarks, Prospects & proposals and the Library) come
  installed. The rest, such as the client portal, the AI features, SharePoint
  and Word to PDF, are installed when the firm wants them and whoever runs its
  instance has made them available.
- **The firm's own tools** read and update its records through the API
  (`/api/v1`) as internal apps, with API keys, and hear about changes through
  signed webhooks.
- **Connected apps** come from outside the firm and connect with OAuth, from a
  manifest that says what they read and where they send it. They can add a
  panel or an action to a record's page, and they can carry agents, which only
  suggest tasks and deadline chains for a person to accept or dismiss.
- **Catalogs** are signed lists of apps and content packs. An instance's
  operator decides which catalogs it trusts, and firms install from them. The
  Lumilex catalog's repository is
  [github.com/dfrdn/lumilex-apps](https://github.com/dfrdn/lumilex-apps);
  nothing is signed or served at `apps.lumilex.co` until its setup is done.

**Installing an app needs a partner's approval**, given in the partner's own
name after reading what the app will see and where it sends it. An office
administrator can ask for an app, and a partner approves or declines. In a
firm with no active partner, a lawyer approves. A `super_user` never approves.
Removing an app needs no approval.

To build an app, start with the developer docs in
[docs/developers/](docs/developers/README.md). To run an instance, see
[docs/self-hosting.md](docs/self-hosting.md).

## Roles

| Role | Lands on | Works on |
| --- | --- | --- |
| `lawyer` | `/dashboard` | Their matters, deliverables, time, calendar and chat |
| `partner` | `/dashboard` | Everything a lawyer does, plus analytics, review, client management, and approving apps |
| `admin` | `/admin` | Records, users, templates, integrations, the audit log, and asking for apps |
| `finance` | `/finance` | Invoices, receivables, expenses, payroll costs, profitability |
| `chief_liaison_officer` | `/liaison` | The liaison team's errands and schedule |
| `liaison_officer` | `/liaison/my-errands` | Their own errands |
| `super_user` | `/dashboard` | Every role's pages, for development |

Clients sign in to `/portal`, and platform operators to `/platform`. Both are
separate kinds of account, not team roles.

## Stack

- **Next.js 16** (App Router), **React 19**, **TypeScript**, **Tailwind CSS 4**
- **Supabase**: Postgres with row-level security, Auth, Storage and Realtime
- **Anthropic Claude** and **Voyage AI**, both optional and gated per firm
- **Resend** for mail, **web-push** for notifications
- **Microsoft Graph**, optional and per firm, for SharePoint mirroring and
  Word-to-PDF conversion
- **OAuth 2** with PKCE, signed webhooks and Ed25519-signed catalogs for apps
- **docx**, **pdfkit**, **pdf-lib**, **exceljs** and **Tiptap** for documents

## Getting started

You need Node.js 22, Docker and the
[Supabase CLI](https://supabase.com/docs/guides/cli).

```bash
npm install
npm run setup:local   # local Supabase stack, .env.local, database, a starter firm
npm run dev
```

Open <http://localhost:3000> and sign in as the admin that `setup:local`
printed.

[docs/self-hosting.md](docs/self-hosting.md) covers the rest: running an
instance for a firm on hosted Supabase, every environment variable and the
feature it turns on, updating a database with `npm run db:migrate`, and the
scheduled jobs.

## Repository layout

```
app/            Pages and API routes: dashboard, admin, finance, liaison,
                portal, platform, chat
components/     UI; components/ui is the shared kit
lib/            Domain logic, tenancy, the AI gate, apps, document generation
supabase/       Baseline schema, migrations and their version map
scripts/        Setup, probes, imports and maintenance (npx tsx scripts/<name>.ts)
data/           Content files: rule sets, the Rules of Court and legal codes
examples/       Example apps built on the API, starting with a hearing notifier
public/         Static files, including the API's OpenAPI document and schemas
docs/           Self-hosting, developer docs, user guides, RFCs, design notes
fleet/          The instances this codebase is deployed to
```

## Development

`npm run verify` runs every gate in order: types, unit tests, static audits
(service-role use, `firm_id` stamping, the AI gate, route authentication,
branding, status literals, content files, the OpenAPI document, the app gate,
outbound connections, the core boundary) and probes of row-level security,
storage, the operator surface, apps and the crons against a test database.

[CLAUDE.md](CLAUDE.md) is the editing contract: how tenancy, security, the AI
gate and migrations are meant to work, and why. Read it before a change that
touches the database or a firm's data.

User guides for each role are in [docs/guides/](docs/guides/).

## Contributing and security

Issues and pull requests are welcome; [CONTRIBUTING.md](CONTRIBUTING.md) explains
how. Commits are signed off under the
[Developer Certificate of Origin](https://developercertificate.org/)
(`git commit -s`). This repository is published from the maintainers' working
tree as release snapshots, so an accepted pull request arrives in the next
release rather than as a merge, with you credited in the release commit.

Please report security problems privately, through GitHub's
[private vulnerability reporting](https://github.com/dfrdn/lumilex/security/advisories/new),
not in a public issue.

## License

Copyright © 2026 dfrdn.

Lumilex is free software, licensed under the
[GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`).
You may run, study, change and share it, including running it for your own
firm. If you run a modified version for other people over a network, you must
offer those people its source code, under the same licence.

The example apps in [examples/](examples/) are under the same licence for now.

It comes with no warranty. See [LICENSE](LICENSE) for the full terms.
