# Self-hosting Lumilex

Lumilex runs on a Supabase database and a Next.js app. You can run both
yourself: on your own machine to try it, or on hosted Supabase and any Node
host for a firm to use. One instance serves one firm. Each firm gets its own
database and its own deployment, all built from this repository.

Lumilex is licensed under the [GNU AGPL v3](../LICENSE). Running it for your
own firm needs nothing more. If you modify it and let other people use your
version over a network, offer them your source as well. Every sign-in page,
staff sidebar and the client portal link to the source; set
`NEXT_PUBLIC_SOURCE_URL` to your own repository when you run modified code
(it is read at build time, so set it before you build).

If you would rather not run it yourself, the people who build Lumilex host
and support instances for firms. See [lumilex.co](https://lumilex.co).

## What you need

| | For a local trial | For a firm in production |
| --- | --- | --- |
| Node.js | 22 (20 works for the app) | 22 |
| Docker | yes, for the local Supabase stack | no |
| [Supabase CLI](https://supabase.com/docs/guides/cli) | yes | no: `db:bootstrap` and `db:migrate` connect to the database directly |
| A Supabase project | no, the local stack is one | hosted or self-hosted Supabase |
| A Node host | no | Vercel, or any host that runs `next start` |

Everything else is optional. Without it, the feature it powers is simply
unavailable:

| Service | Environment variables | What it turns on |
| --- | --- | --- |
| Anthropic | `ANTHROPIC_API_KEY` | Document analysis, drafting, Red Team, the assistant, portal chat |
| Voyage AI | `VOYAGE_API_KEY` | Semantic search and the drafting studio's grounding |
| Resend | `RESEND_API_KEY` | Outbound mail: billing statements, notifications, the daily briefer |
| Firecrawl | `FIRECRAWL_API_KEY` | Government issuances (also needs Anthropic) |
| Web push | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Push notifications |
| Microsoft 365 | per firm, on `/platform` | SharePoint mirroring and Word-to-PDF conversion |
| Panel signing key | `APP_SIGNING_KEY` (and `APP_SIGNING_KEY_PREVIOUS` while rotating) | Connected apps: an Ed25519 private key, PKCS#8 in base64, that signs what an outside app's panels receive. `setup:local` makes one; elsewhere see [the app](#2-the-app). Unique to this instance. An unusable previous key is logged and ignored, so only the current one decides whether Connected apps works |

Having a key is not the same as switching a feature on. Every AI feature is
also off for a firm until you entitle it on `/platform` and a partner at the
firm installs it from the Apps page, because each one sends the firm's
documents to a third party. The keys only make the install possible. (Who
approves an install is set out under [the firm](#3-the-firm).)

## Try it on your machine

```bash
npm install
npm run setup:local
npm run dev
```

`setup:local` does the whole first-time setup, and is safe to run again:

1. Starts the local Supabase stack (`supabase start`). The first start
   downloads the images.
2. Writes `.env.local` for that stack, with a fresh `CRON_SECRET`,
   `INTEGRATION_CREDS_KEY` and `APP_SIGNING_KEY`. An existing `.env.local` is
   used, never replaced, and it stops if that file points at another
   Supabase project. `--env-path <file>` writes and reads another file
   instead; it then prints how to start the app with that file.
3. Builds the database, if it is empty (see [the database](#the-database)).
   A database that is already built is left alone: after you pull new code,
   bring it current with
   `npm run db:migrate -- --db-url postgresql://postgres:postgres@127.0.0.1:54322/postgres --apply`.
4. Provisions a firm from
   [`scripts/self-host/firm.example.json`](../scripts/self-host/firm.example.json)
   and prints its first admin's password once.
5. With `--operator you@example.com`, creates a platform operator for
   `/platform` and prints that password once too.

Then load the firm's content — the deadline rule sets, the Rules of Court and
the codes. Provisioning does not, so until this runs the firm has no deadline
rule sets and an empty Court Rules page:

```bash
npm run content:import -- example --no-embed
```

(`example` is the slug in the example config; use your own config's slug.
Leave out `--no-embed` once a Voyage key is set and the firm has `ai_search`.)
[The firm](#3-the-firm) below says more about what it does.

Then open <http://localhost:3000> and sign in as the admin it printed. Mail
that Supabase Auth sends, such as client-portal sign-in links, lands in
Mailpit at <http://127.0.0.1:54324>. The app's own mail goes through Resend
and is not sent at all without `RESEND_API_KEY`. Supabase Studio is at
<http://127.0.0.1:54323>.

To set up your own firm instead of the example, copy the example config, edit
it, and pass it in: `npm run setup:local -- --firm my-firm.json`. Every field
is described in [`lib/provisioning/config.ts`](../lib/provisioning/config.ts).
Running it again with the same file changes nothing that already exists.

The provisioning step's output ends with what the firm still has to do before it can work:
- bank details (invoicing refuses until they are real);
- billing rates (every position starts at 0.00);
- prices on the fee schedules;
- the apps it uses (you entitle the firm; a partner installs them);
- its logo and monogram;
- DNS for its domain, and that host added to the deployment;
- the firm profile (the engagement proposal will not export without it).

These are deliberately left blank rather than filled with someone else's
values.

## Run it for a firm

### 1. A database

Create an empty Supabase project. Then build it, from a checkout of this
repository:

```bash
npm run db:bootstrap -- \
  --db-url "postgresql://postgres:<password>@db.<project-ref>.supabase.co:5432/postgres" \
  --app-url https://lumilex.your-firm.ph \
  --cron-secret "<the CRON_SECRET you will give the app>"
```

`--app-url` is where the database reaches the app: three triggers call back
into it. `--cron-secret` must be the same value as the app's `CRON_SECRET`.
`BOOTSTRAP_DB_URL` and `CRON_SECRET` in the environment work in place of
`--db-url` and `--cron-secret`, which keeps the password out of your shell
history.

Then, in the project's Auth settings:
- turn off sign-up (new users signing themselves up). Lumilex creates every
  account itself, through provisioning, the firm's own screens or
  `bootstrap-platform-operator`;
- set the Site URL to the app's URL, and add
  `https://<each host the firm uses>/portal/auth/callback` to the allowed
  redirect URLs. Client-portal sign-in links come back there;
- set up custom SMTP (Resend's SMTP works). Supabase Auth sends the
  client-portal sign-in links itself, and the built-in sender is for testing
  only.

### 2. The app

Deploy the repository as a Next.js app. On Vercel, import it as a new project.
Elsewhere, run `npm run build` and `npm start`. Set these variables:

| Variable | Value |
| --- | --- |
| `APP_BASE_URL` | The app's own URL, e.g. `https://lumilex.your-firm.ph` |
| `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` | The project's API URL |
| `SUPABASE_SERVICE_ROLE_KEY` | The project's service-role (secret) key |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The project's publishable key |
| `CRON_SECRET` | `openssl rand -hex 32`. The same value you gave `db:bootstrap` |
| `INTEGRATION_CREDS_KEY` | `openssl rand -base64 32`. Unique to this instance, never shared or reused |

The app refuses to start without each of these but `CRON_SECRET`. Set that
one anyway: the scheduled jobs need it, and some of their paths answer any
caller while it is unset.

Then add whichever optional keys you want from the table above.
[`.env.local.example`](../.env.local.example) lists all of them but the web
push keys. Two of them you make yourself:

```bash
# APP_SIGNING_KEY (Connected apps). To rotate it, move the old value to
# APP_SIGNING_KEY_PREVIOUS for a day.
node -e "const {generateKeyPairSync}=require('crypto');console.log(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))"

# NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (push notifications).
# VAPID_SUBJECT is a mailto: address or an https URL of yours.
npx web-push generate-vapid-keys
```

Variables starting `NEXT_PUBLIC_` are built into the app, so set them before
you build.

### 3. The firm

From your checkout, with `.env.local` pointing at the new project:

```bash
npx tsx scripts/provision-firm.ts my-firm.json
npx tsx scripts/bootstrap-platform-operator.ts you@your-firm.ph '<a strong password>' "Your Name"
```

Then load the firm's content — the deadline rule sets, the Rules of Court and
the codes:

```bash
npm run content:import -- my-firm
```

It checks every file under `data/` first and imports nothing while one fails,
changes only what changed when you run it again, and never deletes what the
files no longer carry (it lists it). Until it runs the firm has no deadline
rule sets. It embeds the text for Search only when the firm has `ai_search`;
`--no-embed` skips that, `--dry-run` writes nothing, and `--only rule-sets`
(or `codes`, `rules-of-court`) narrows it. Run it again for every firm after
you pull new content.

The **Developer API** (`api_access`) is off for every firm until you entitle
it on `/platform`; a partner then installs it and approves each internal app
their developers build. Raise GoTrue's token-refresh and verification rate
limits on an instance whose firm will run integrations: each internal app
holds a server-side session of its own. Per-firm call ceilings are on the
firm's `/platform` page (**API limits**). Developer docs:
[docs/developers/](developers/).

**Assistants' suggestions** on the same page caps how many suggestions each
connected app's assistants may file in a firm per day (Manila time): 200
unless you set another, from 1 to 5000. The next one past it is refused until
midnight, and what was already filed stays for people to decide. **Use the
default** puts it back to 200. The change is recorded in that firm's audit
log as you.

The limits outside apps meet — the token endpoint per installation, the
manifest check per person, panel contexts per installation — are counted in
the database, so they hold however many copies of the app you run. The
per-address limit on the token endpoint, which applies before the firm is
known, is counted by each copy on its own.

Set the config's `primaryDomain` to the firm's hostname: sign-in shows the
firm's name and colours on that host. You can also provision firms from
`/platform/firms/new` once an operator exists.

**Entitlement is yours; installing is the firm's.** The config's `features`
(and the firm's page on `/platform`) say which apps a firm may use, and
`/platform` is where you store any credentials an app needs, such as a firm's
own Microsoft 365 app. Neither switches an app on. A partner at the firm
installs it from the firm's Apps page, after reading what it sends outside the
firm, and that consent is recorded in the firm's own records. An office
administrator can ask for an app, and a partner approves the request. In a
firm with no active partner, a lawyer approves. A `super_user` account never
approves or installs: the consent carries a person's name. Removing an app
needs no approval; a partner or an office administrator can do it. You cannot
install an app for a firm, and the operator API refuses a request that tries
(422). When you set a firm up, sit with a partner while they install what they
need.

**The practice areas come installed.** Liaison, Cases, Corporate Secretary,
Trademarks, Prospects & proposals (`intake`) and the Library (`library`) have
keys of their own (`liaison`, `cases`, `corporate_secretary`, `trademarks`,
`intake`, `library`). Every firm is entitled to them whatever the config's
`features` says, and provisioning installs them, recorded as yours, because
none sends anything outside the firm by being installed. A partner or an
office administrator may remove one the firm doesn't use; its records stay,
and installing it again brings them back. Re-running provisioning never puts
back an area the firm removed.
Emailing client reports from Corporate Secretary or Trademarks is a separate
approval a partner gives on the firm's Apps page.

**Blocking an app.** `/platform/apps` lists every app with a switch. Blocking
one turns it off for every firm on this instance, and no firm can install or
approve it while it is blocked; a firm can still remove it. Each block and
unblock is written into every firm's audit log. The same page shows which apps
each firm has installed, by whom and when; opening a firm's list is recorded
in that firm's audit log.

### 4. Scheduled jobs

On Vercel, the crons in [`vercel.json`](../vercel.json) run by themselves.
Elsewhere, send a `GET` to each path on its schedule with
`Authorization: Bearer <CRON_SECRET>`. Manila is UTC+8.

| Schedule (UTC) | Path | What it does |
| --- | --- | --- |
| `* * * * *` | `/api/cron/app-webhooks` | Sends the webhook deliveries that are due to the firm's apps, retrying failures; prunes old deliveries and API usage records |
| `*/3 * * * *` | `/api/admin/sharepoint-backfill` | Copies incoming files not yet mirrored to the firm's SharePoint, a batch at a time (`sharepoint`) |
| `*/5 * * * *` | `/api/file-analysis/backfill` | Analyses uploaded files that have not been analysed yet (`ai_analysis`) |
| `*/5 * * * *` | `/api/cron/subject-status` | Recomputes the stored status of companies and marks whose records changed, for the practice areas the firm has installed |
| `30 */6 * * *` | `/api/matter-health/refresh-stale?limit=40` | Rebuilds matter health readings marked stale, up to 40 a run (`ai_analysis`) |
| `0 2 * * *` | `/api/matters/auto-archive` | Archives ongoing matters with no work in 60 days |
| `0 3 * * *` | `/api/cron/cleanup-generated-docs` | Deletes generated documents older than 30 days that were never attached to a deliverable, with their files |
| `0 17 * * *` | `/api/cron/firm-expense-recurring` | Records the firm's recurring expenses that have fallen due |
| `0 18 * * *` | `/api/cron/app-catalog` | Fetches the [catalogs](#catalogs) you trust, then suspends revoked app versions in each firm (`connected_apps`) |
| `30 18 * * *` | `/api/cron/app-manifests` | Re-reads each installed connected app's manifest; a wider request waits for a partner (`connected_apps`) |
| `0 19 * * *` | `/api/cron/corporate-obligations` | Raises each company's next GIS, AFS, annual ITR and business-permit renewal (`corporate_secretary`) |
| `0 21 * * *` | `/api/cron/issuances-scrape` | Fetches new government issuances (`issuances`) |
| `45 21 * * *` | `/api/notifications/generate` | In-app reminders for deliverables, hearings and meetings due today or tomorrow |
| `0 22 * * *` | `/api/matter-summary/refresh-stale?limit=20` | Rebuilds matter summaries marked stale, up to 20 a run (`ai_analysis`) |
| `0 22 * * 0-4` | `/api/notifications/email-briefer` | The morning email of the day's work, Monday to Friday, to staff who have not turned it off |
| `0 23 * * *` | `/api/sla/evaluate` | Checks the firm's SLA rules against open deliverables, notifying or rerouting on a breach |

Every job runs once per firm and skips a firm you have suspended on
`/platform`; suspending a firm stops its jobs and nothing else (its people can
still sign in). A job with a feature key in brackets also skips a firm that
does not have that feature installed. `app-webhooks` is the only thing that
sends webhooks; a host that cannot run it every minute sends them later,
never not at all.

## The database

The schema is a baseline plus a list of migrations in
[`supabase/migrations/`](../supabase/migrations/). They must run in the order
given by [`supabase/migration-versions.json`](../supabase/migration-versions.json),
not by filename. That is why `supabase db push` and `supabase db reset` are
switched off for them in [`supabase/config.toml`](../supabase/config.toml), and
why `db:bootstrap` exists.

`db:bootstrap` builds an empty database:
1. It replays every migration in that order and records each one in the
   ledger Supabase uses (`supabase_migrations.schema_migrations`).
2. It puts the two secrets the triggers need into the database's Vault.
3. It removes a development firm the early migrations create.

It refuses a database that already has migrations.

To update an instance after pulling new code, take a backup, then run:

```bash
npm run db:migrate -- --db-url "<connection string>"            # what is pending
npm run db:migrate -- --db-url "<connection string>" --apply    # apply it
```

It applies only what the ledger is missing, in order. It stops at the first
failure, leaving the database one whole migration short rather than half-way
through one. It refuses to run if the ledger and this checkout disagree, and
it refuses a database with nothing applied (build that one with
`db:bootstrap`). `MIGRATE_DB_URL` in the environment works in place of
`--db-url`.

`npm run fleet:migrate` is for whoever runs several instances listed in
[`fleet/instances.json`](../fleet/instances.json): it makes the same checks
on each, applies to the test instance first, and refuses to touch a firm's
instance while the test instance has anything pending. For a single instance,
`db:migrate` is the command.

## Catalogs

A catalog is a signed list of apps from outside and content packs that the
firms on your instance can install from (Apps → Catalog). You decide which to
trust; with none, nothing changes. On `/platform/apps`:

- **Trust a catalog** with its https address and the Ed25519 public keys its
  maintainers publish (one to five, each a `kid` and the key as
  SubjectPublicKeyInfo, base64).
  Check the key some other way than the page you copied it from: whoever
  holds the matching private key decides what every firm here may install.
  It is fetched at once and then daily (`/api/cron/app-catalog`); **Check now**
  on its row fetches it again. A catalog is kept only when its signature
  (read from the same address with `.sig` added) verifies with a key you
  pinned, its sequence moved forward and it expires within 14 days. If it is
  refused, the last good copy stays and the reason shows beside it.
- **Use the Lumilex catalog** fills in the address of the catalog the
  Lumilex maintainers keep (`https://apps.lumilex.co/catalog.json`, built from
  [github.com/dfrdn/lumilex-apps](https://github.com/dfrdn/lumilex-apps)); you
  still paste the key. Nothing is signed or served at that address until its
  maintainer completes the setup; until then, trusting it only shows a
  refusal beside it.
- **Switch a catalog off** with the switch on its row: its apps leave every
  firm's catalog and its revocations stop applying, and switching it on again
  takes effect at once. **Remove** does the same for good. Either way, apps
  firms installed from it keep running.
- **Rotate keys** under **Keys** on the catalog's row: pin the new one before
  the maintainers sign with it, then unpin the old one. Don't remove and re-add
  the catalog to change its keys: that forgets the sequence it reached, so an
  older signed copy would be accepted again, and installs lose the record of
  which catalog listed them.
- **Install by manifest address.** On by default. Off, a partner can install
  an app only when a catalog you trust lists it, at the exact manifest digest
  listed. Apps already installed keep running.
- **Suspend what a catalog revokes.** On (the default), a version a trusted
  catalog revokes is suspended in every firm on the next daily run: its access
  stops, and the firm's partners are told and can remove it. Off, revoked apps
  keep running and are only counted.
- **Resume a suspended app.** A firm's page (`/platform/firms/<id>`) lists its
  suspended apps with the reason. **Resume** is refused while any trusted
  catalog still revokes the version the firm runs — the same rule the daily
  run suspends by, read from each catalog's last good copy — and while this
  instance blocks the app; the button says which. Resuming changes nothing the
  firm approved: its keys, webhooks and access come back as they were. It is
  recorded in that firm's consent trail and audit log as you, and its partners
  are told. Nothing else resumes an app. A firm can always remove it instead,
  and a partner can install a fixed version once its maker publishes one.
- **Your own catalog.** Serve `catalog.json` and `catalog.json.sig` from an
  https host you control, make a key and sign with
  `npx tsx scripts/catalog-sign.ts`, and re-sign with a higher `sequence` at
  least every 14 days. The format is in
  [docs/developers/catalog.md](developers/catalog.md).

Every change here is recorded in every firm's audit log.

## Checking an instance

`npm run verify` runs the full set of checks:
- type and unit tests;
- static audits that keep the tenancy, AI and authentication rules from
  slipping;
- probes that sign in as every kind of user and try to cross firm
  boundaries.

**Run the probes only against a throwaway database, never one holding a
firm's data.** They create and delete firms, users and files. The local stack
is the right place:

```bash
supabase db reset --no-seed && npm run setup:local      # a fresh local instance
PROBE_MANIFEST_ORIGIN=http://127.0.0.1:54390 npm run dev   # in one terminal
npm run verify                                          # in another
```

With migrations switched off in the config, `supabase db reset` only empties
the local database; `setup:local` then builds it. The probes that go through
the app need that dev server up, and the apps
probe (`verify:apps`) fails without it. `PROBE_MANIFEST_ORIGIN` lets the dev
server reach the stand-in app publisher the probe runs on that port; a
production build ignores it. Without `.brand-terms` (a file only the
maintainers hold) `verify:brand` prints SKIPPED and passes.

A freshly bootstrapped instance passed every probe when that was last checked,
on 2026-11-01. The checks that came with the apps platform (`verify:content`, `verify:api`,
`verify:app-gate`, `verify:outbound`, `verify:core-boundary` and
`verify:apps`) were added after that check.

## Security notes

- **Sign-up stays off.** The local stack's config has it off; on a hosted
  project you turn it off yourself (see [a database](#1-a-database)). Every
  account is created by provisioning, by the firm's own screens, or by
  `bootstrap-platform-operator`.
- **Set `CRON_SECRET`.** The app starts without it, but some scheduled-job
  paths then answer anyone who calls them.
- **Leave `SETUP_SECRET` unset.** Whoever holds it can set the password of
  any active staff member in any firm on the instance, with no session.
  Nothing in setting up an instance needs it.
- **`INTEGRATION_CREDS_KEY` seals each firm's integration secrets.** Keep it
  per instance and out of version control. Rotating it makes every sealed
  credential unreadable, so re-enter them after a rotation.
- **The service-role key and the database password bypass every access
  rule.** They belong in the app's environment and your password manager,
  nowhere else.
- **The demo is not for an instance holding real data.** Never set
  `LUMILEX_INSTANCE_ROLE=demo` on a firm's deployment: on a demo deployment,
  any firm whose settings enable the demo lets any visitor who fills in the
  access form sign in as the staff accounts those settings name, with no
  password. The demo reset (`scripts/demo/reset.sql`,
  `supabase/functions/demo-reset`) deletes and rewrites a whole firm; it is
  installed by hand and never by a migration, and must never be installed
  next to real data. [docs/demo-instance.md](demo-instance.md) is the demo's
  runbook.
