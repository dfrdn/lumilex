# RFC 0001 implementation spec: phases 0b to 3 (PRs A to J)

This is design only. No file was written or edited.

The spec starts from the **devex** design, the strongest on fidelity and completeness. It takes the **security** design's refusal mechanics: the consent-hash round trip, a single locked RPC writer, `needs_reconsent`, the identity refusal for apps, OAuth `private_key_jwt`, DNS-pinned outbound fetches, viewer-bound panel tokens, and a signed catalog with rollback and freeze protection. It takes the **minimal** design's verified code facts and its fail-closed habits: opaque tokens because `Authorization: Bearer` is honoured as a JWT, switch groups, uninstall blockers, the narrowed `agent_proposals` policy, and the extracted session minting.

Every judge-reported error below was checked against the worktree.

---

## Corrections applied, each verified against the repo

| # | Error | Verified fact | Fix in this spec |
|---|---|---|---|
| 1 | Phase I keeps or ignores `agent_proposals_matter_write` | `20260823_rls_firm_conjunct_sweep.sql` recreates it `for all to authenticated using (firm_id = current_firm_id() and has_matter_access(matter_id))`, so staff can insert or confirm through PostgREST | I drops it. No authed write policy remains. Decisions update status on the scoped service client after an authed read. |
| 2 | Wrong practice-area `apiPrefixes` | `app/api` has `corporation`, `corporation-calendar`, `trademark`, `international-registrations`, `cases`, `intakes`, `proposals`, `scope-library`, `liaison-officers`, `liaison-tasks`, `transportation-zones`, `library`, `kb`, `codes`. There is no `corporations`, `trademarks`, `compliance`, `prospects`, `engagement-proposals` or `rules`. | B uses the real directories, and a test asserts each prefix exists. |
| 3 | `/api/court-rules` placed under Library | It serves deadline **rule sets** (with provisions) to deadline chains, which is calendar machinery | Not gated by `library`. |
| 4 | `/api/tasks` | The route is `app/api/task/route.ts` | F adopts `/api/task`. |
| 5 | Trigger on `payments` | The table is `invoice_payments` | E triggers on `invoice_payments`. |
| 6 | `generateLink` + `verifyOtp` placed in `lib/demo/sign-in.ts` | That file is pure. Minting is in `app/api/auth/demo/route.ts` (lines ~130–145). | D extracts it from the route into `lib/auth/mint-session.ts`, and the demo route becomes its first caller. |
| 7 | `/api/proposals/[id]/decide` and a "Proposals" page | `app/api/proposals/[id]` and `/dashboard/prospects/proposals` are engagement proposals | I names the screen **Suggestions** (`/dashboard/suggestions`, API `/api/agent-proposals`). |
| 8 | Layouts under `app/admin/liaison_tasks` and `app/admin/trademarks` | Neither directory exists. Both are served by `app/admin/[entity]`. | An entity→app map inside `[entity]` (page and `/api/admin/[entity]`). |
| 9 | "Trademark deadline cron" | `app/api/cron` holds `cleanup-generated-docs`, `corporate-obligations`, `firm-expense-recurring`, `issuances-scrape`, `subject-status`. `subject-status` refreshes companies **and** marks. | B changes `corporate-obligations` and `subject-status` only. |
| 10 | A central gate in `requireRouteAccess` is enough | Only 68 files call `requireRouteAccess`/`requireAreaAccess`. For example, `app/dashboard/trademarks/page.tsx` does not. | Segment layouts plus the guard plus a `verify:app-gate` ratchet over every page of every app. |
| 11 | Rule sets "should" be per firm | Baseline policy `rule_sets_admin_write` is `for all to authenticated using (current_role() in (admin, super_user, partner))` with **no firm conjunct**, so a firm-A admin writes firm B's rule sets on the test instance | C converts both tables to tenant tables. |
| 12 | The rule-set backfill copies unattributed custom sets into every firm | That would spread one firm's rules to the others | Unattributed sets go to a revoked legacy table, never into a firm. |
| 13 | App agents written as rows per installation into global `agents` | `agent_runs.agent_id` is `NOT NULL` with an FK to `agents(id)`, so a global row is needed for the ledger | One global row per *(app id, agent key)* from public manifest data, with no firm or installation id. The firm's state lives in a tenant table. |
| 14 | `agent_runs.trigger` | CHECK allows `cron`, `chat`, `manual`, `webhook` | I adds `api`. |
| 15 | Audit actors | `audit_log_actor_type_check` = `human`, `agent`, `operator` (`20260824_platform_operators.sql`) | A adds `app` and `system`. A catalog suspension (J) is `system`, never a fake `app` or `operator` actor. |
| 16 | Panel context signed HS256 with the app's own secret | The app could forge contexts | H signs EdDSA with an instance-held key, publishes the JWKS, and an exchange returns a viewer-bound, read-only, matter-restricted token. |
| 17 | `kickWebhooks` self-POSTs `CRON_SECRET` | This repeats the `call_app_api` lesson | Removed. The cron runs every minute and nothing sends the secret. |
| 18 | Demo sandbox with a global `demo_sandbox_keys` table | It widens the demo surface and adds a second token path | Dropped. The demo refuses keys, webhooks and connected installs. Developers use `npm run setup:local`. |
| 19 | Staff SELECT policies on install tables, plus a definer `firm_is_solo_practice()` | That is more exposure than deny-by-default | All app tables are deny-by-default. Reads go through `getServiceDbForFirm` after the session. No new definer helper. |
| 20 | Plain FKs to `app_installations(id)` | A row could hang off another firm's installation | Composite `(firm_id, installation_id)` FKs on every child. |
| 21 | In-lambda rate limit only | `consume_ai_call` / `ai_usage_hourly` is the existing ledger shape | `consume_api_call` with a per-minute ledger. |
| 22 | DNS rebinding accepted as residual | n/a | `safeFetch` on `node:https` with a `lookup` that rejects non-public addresses and returns the vetted one (pinned, with SNI kept). No new dependency. |
| 23 | Webhook port 8443+ and a registrable-domain check needing a public-suffix list | n/a | Port 443 only. Hosts come from consented host lists, each equal to the manifest host or a subdomain of it, a plain suffix check. |
| 24 | `lib/core` first adopted by the calendar feed | The feed is an unauthenticated token route on the service client, with no JWT | The first adopter is Tasks (`/api/task`). |
| 25 | Backfill digests computed in TS and embedded in a migration | n/a | Grandfathering by date: `Disclosure.since` plus `origin = 'migrated'`, with no digest in SQL. |
| 26 | A private-app key acts as the requesting person, a partner (confused deputy) | n/a | Firm software always acts as a **service account** capped at `lawyer`, `finance` or `admin`. A person principal (delegate) exists only for that person's own grant. |
| 27 | Practice-area APIs left ungated | CLAUDE.md: "Don't rely on UI-only gating" | Every method under an app's API prefixes refuses with 404 `app_not_installed`. |
| 28 | Feature key `prospects` against app id `intake` | The registry id is `intake` | Key `intake`. |
| 29 | Operator `enabled` removed without moving fixtures | `platform-probe.ts` ~l.809 PATCHes `enabled`; `rls-probe.ts` (l.228) and `cron-probe.ts` (l.196, 211) insert `firm_integrations` directly | A adds `scripts/probe-install.ts` (`installForProbe`), which calls the same RPC. Fixtures move to it. |
| 30 | `skip_activity` reused to silence events | That conflates two concerns | A separate `lumilex.skip_events`. |
| 31 | Practice areas assumed to disclose nothing | `corporate-secretary` and `trademarks` declare a Resend disclosure (client reports). The send routes are `corporation/[id]/client-report/send`, `trademark/send-report`, `trademark/[id]/client-report/send`, `trademark/[id]/reports/send`. | Those disclosures are **call-gated** (A, 0.6). The area can be preinstalled while the report send waits for a partner. |
| 32 | `calendar_feed_tokens` described as hashed | Its column is `token text` (plaintext) | Recorded as a follow-up. New token tables hash. |

**Deferred with a reason.** The security design's RESTRICTIVE `app_scope_gate` on every tenant table is deferred to a follow-up in `docs/multitenancy-followups.md`, not shipped in D.

- Under an app's JWT it would filter the reads of every SECURITY INVOKER trigger and function that touches a table outside the app's scopes. Writes would then fail, or worse, half-succeed, which is the silent-failure shape CLAUDE.md warns about. Proving the trigger paths of ~125 tables is its own PR.
- D gets the same assurance structurally:
  - the app never holds a JWT, so PostgREST is unreachable;
  - every `app/api/v1` handler must be `withApi(endpoint)`, which is typed to require a scope literal, held by `verify:api`;
  - `lib/core` re-asserts the scope;
  - service-account roles are capped;
  - RLS still decides rows.

---

## 0. Cross-cutting

### 0.1 Identifiers

| Thing | Shape | Rule |
|---|---|---|
| First-party app id | `corporate-secretary` | kebab-case, **no dot** (current registry). Reserved for this repository. |
| Third-party app id | `com.acme.hearing-notifier` | Reversed manifest host, then a name. The host part must equal the reversed host of the HTTPS manifest URL exactly, so no public-suffix list is needed. CHECK regex `^[a-z0-9-]+(\.[a-z0-9-]+)+$`. `co.lumilex.*` is reserved. |
| Internal app (a firm's own developers) | `internal.<uuid>` | Minted by the instance, never accepted from input. |
| Installation | `uuid` | `app_installations.id`, unique `(firm_id, app_id)` among live rows. Everything else hangs off it with composite FKs. |
| Service account | `svc-<uuid>` (`mintId('svc')`) | This is the RLS `person_id` an app acts as. `svc` joins the refused entity names in `lib/ids.ts`, so it never collides with a minted `team.person_id`. |
| Tokens | `lmx_key_…` (API key), `lmx_at_…` (access), `lmx_rt_…` (refresh), `lmx_code_…` (auth code) | `lmx_<kind>_<43 base62><6-char CRC32>`. The checksum rejects typos with no DB read, and the prefix is registered with secret scanners (`docs/developers/`). Stored as `sha256(raw)`: 256-bit random needs no KDF, and a pepper tied to `INTEGRATION_CREDS_KEY` would invalidate every token on key rotation. Display prefix is the first 16 chars. |
| Webhook secret | `whsec_<base64 32B>` | Standard Webhooks format. |
| Event | `evt_<uuid>` | `app_events.event_id`. Delivery header `webhook-id: msg_<delivery uuid>`. |
| Context token (H) | compact JWS, `alg: EdDSA`, `kid` from the instance JWKS | Not an API credential. |
| Disclosure | `{ id, to, what, purpose?, retention?, location?, since, gate }` | `id` is stable kebab-case. `gate: 'install' \| 'call'` (0.6). |

TS unions use words (`'api_key' | 'access' | 'refresh' | 'auth_code'`, `'service' | 'delegate'`), never 2–4 letter tokens, so `verify:person-shaped` stays quiet without allowlist entries.

### 0.2 Scope vocabulary (`lib/apps/scopes.ts`, pure, client-safe)

`<resource>:<action>`, with the resource taken from the existing `DataKind`. There is no wildcard and no delete scope in v1. `write` does not imply `read`; a manifest lists both. `files:content` implies `files:read`.

| Scope | Consent-screen wording (`SCOPE_TEXT`) |
|---|---|
| `clients:read` | client names, codes and contacts |
| `matters:read` / `matters:write` | matters, their team and status. Write: the fields OpenAPI lists, never fee terms. |
| `subjects:read` | companies, marks and cases, with their stored status. Never TIN, ID numbers or addresses (DTOs omit them). |
| `deliverables:read` / `deliverables:write` | status, assignee and due dates. Write: role-vocabulary transitions only. |
| `tasks:read` / `tasks:write` | tasks |
| `calendar:read` | hearings, meetings and deadlines |
| `files:read` | file **metadata** only |
| `files:content` | the documents themselves. Each download is audited. |
| `files:write` | two-phase upload |
| `time:read` | time entries (DTR) |
| `invoices:read` | invoices and payments (no write: money) |
| `people:read` | staff id, name, role and email. Never `monthly_salary`, which is column-withheld anyway. |
| `library:read` | published handbook pages and the law |
| `webhooks:manage` | the app's own webhook endpoints |
| `proposals:write` | file suggestions (I). The only write an agent app may hold. |

Rules, in `validateScopes()` with tests:
- `settings`, `audit` and `expenses` are never grantable.
- An app declaring `agents` may hold only `*:read`, `proposals:write` and `webhooks:manage`.
- A connected manifest gives a `why` for each scope, shown beside it.
- Built-ins derive `scopes` from `uses` (read) plus an explicit `writes?: DataKind[]` (F).

### 0.3 Event catalog (`lib/events/catalog.ts`)

Each event names the read scope a subscriber needs and a zod payload. Payloads hold ids, changed field names and from/to only for enum-like fields. Never free text, names or amounts.

`matter.created`, `matter.status_changed`, `client.created`, `deliverable.created`, `deliverable.status_changed`, `deliverable.assigned`, `deliverable.filed` (entered `FINALIZED_STATUSES`, the same rule as `deliverable_status_is_finalized()`), `task.created`, `task.assigned`, `task.completed`, `hearing.scheduled`, `hearing.rescheduled`, `hearing.cancelled`, `meeting.scheduled`, `time_entry.created`, `invoice.sent`, `payment.recorded` (`invoice_payments` insert), `file.uploaded` (`files:read`), `subject.status_changed`, `proposal.decided` (only to the filing installation).

Lifecycle events go only to the app concerned: `app.installed`, `app.reconsent_required`, `app.uninstalled`, `app.suspended`. `ping` is for tests.

Envelope (Standard Webhooks body):

```json
{ "id": "evt_…", "type": "deliverable.status_changed", "version": 1, "occurred_at": "…Z",
  "installation": { "id": "…" }, "actor": { "type": "human|app|agent|system" },
  "data": { "object": "deliverable", "id": "…", "matter_id": "…",
            "changed": { "status": { "from": "Drafting", "to": "For review" } } } }
```

Status values come from `DELIVERABLE_STATUS`, so the status-literal gate applies. The actor carries **no person id or name**.

### 0.4 Token model: how a token becomes RLS

```
app ── lmx_ token ──▶ withApi(endpoint)              (app/api/v1/**)
                        1. parse + checksum (no DB)
                        2. resolve_app_token(hash) RPC  // firm-resolution lookup: scoped client follows
                           revoked/expired? installation active? app blocked? principal active?
                        3. consume_api_call (rate ledger)
                        4. scope: endpoint.scope ∈ token.scopes ∩ installation.granted_scopes
                        5. sessionForPrincipal(): a real GoTrue session for the principal's auth user,
                           minted server-side (generateLink + verifyOtp), cached sealed; never serialized
                      ──▶ PostgREST as an ordinary `authenticated` JWT: every policy unchanged
```

- **The app never holds a Supabase JWT or the service-role key.** `getAuthUserId()` and `getSupabaseServerAuthClient()` honour any `Authorization: Bearer` as a JWT (`lib/session.ts` l.23, `lib/supabase-server.ts` l.24). An `lmx_` token on a non-v1 route therefore resolves to no user and gets a 401, which the probe asserts.
- **Principals** (`service_accounts`, D) have two kinds:
  - **`service`**: one per installation, `role ∈ {lawyer, finance, admin}` (CHECK). Never `partner` or `super_user`, so partner-only data is unreachable by construction. This is the only principal for API keys and whole-firm installs.
  - **`delegate`**: acts as one person (`acts_as_person_id`). It exists only for that person's own grant (G) or a panel viewer exchange (H). It resolves **live** to that person's `team` row (active only), so deactivating the person cuts it off on the next statement.
- **Service accounts are not `team` rows.** They stay out of rosters, pickers, the letterhead roster, DTR, partner counts and `getSession()`. The five helpers `current_person_id()`, `current_role()`, `current_firm_id()`, `current_person_identifiers()` and `current_person_name()` fall through to `service_accounts` (active, installation active) after `team`. A policy that reads `team` directly refuses a service account, which fails closed.
- Their auth users have email `svc-<id>@service.invalid`, no password, and `app_metadata.lumilex_principal = '<svc id>'`. `getAuthUserId()` refuses any user whose `app_metadata.lumilex_principal` is set, so `getSession`, `getPortalSession` and `getOperatorSession` all return null for them (defence in depth).
- **Identity checks refuse apps.** `isManagingPartner`, `canClearBundle`, `decideAppChange` and leave decisions take a person session; a service account has no `team` row. Each identity function also refuses when `current_person_id()` starts with `svc-`, or when `caller.kind === 'app'` in TS.

### 0.5 The install rule: one pure function every path asks (`lib/apps/install-rule.ts`)

```ts
export type AppChange =
  | { kind: 'install' } | { kind: 'request' } | { kind: 'uninstall' } | { kind: 'reconsent' }
  | { kind: 'approve'; requestId: string } | { kind: 'decline'; requestId: string }
  | { kind: 'withdraw'; requestId: string } | { kind: 'grant_disclosure'; disclosureId: string };
export interface AppChangeInput {
  change: AppChange;
  actor: { kind: 'person' | 'app'; personId: string; role: UserRole; active: boolean };
  firm: { activePartners: number };
  app: { id: string; kind: AppKind | 'connected' | 'internal'; removable: boolean; entitled: boolean;
         blocked: boolean; requiresMissing: string[]; installedDependents: string[]; holders: number };
  installation: { status: 'none' | 'active' | 'needs_reconsent' | 'suspended' | 'removed' };
  request?: { id: string; status: string; requestedBy: string };
  consentHashShown?: string; consentHashCurrent: string;
  serviceRole?: 'lawyer' | 'finance' | 'admin';
}
export type AppChangeDecision =
  | { ok: true; effect: 'install' | 'reconsent' | 'request' | 'approve' | 'decline' | 'withdraw' | 'uninstall' | 'grant_disclosure';
      as: 'partner' | 'solo_lawyer' | 'admin' | 'super_user' }
  | { ok: false; reason: AppRefusal; message: string };
export type AppRefusal = 'app_actor' | 'inactive' | 'identity_required' | 'partner_approval_required'
  | 'role_cannot_install' | 'blocked_by_operator' | 'not_entitled' | 'requires_missing' | 'has_dependents'
  | 'has_holders' | 'not_removable' | 'already_installed' | 'not_installed' | 'request_not_pending'
  | 'not_requester' | 'consent_stale';
export function decideAppChange(input: AppChangeInput): AppChangeDecision;
```

- **`solo = firm.activePartners === 0`.** This follows the decided rule ("no active partner").
- **Install, approve, reconsent and grant_disclosure are identity decisions.** Allowed for `partner`, or for an active `lawyer` when `solo`.
  - `super_user` gets `identity_required`.
  - `admin` gets `partner_approval_required`, whose message points at Request.
  - An app actor gets `app_actor`, so apps never install apps.
- **Request:** `admin`, or `super_user` (a role check, which super_user passes).
- **Decline:** anyone who could approve. **Withdraw:** the requester only.
- **Uninstall** (a role check): `partner`, `admin`, `super_user`, or a solo `lawyer`.
  - Refused when the app is `system`/`!removable`, has installed dependents, or has holders (Liaison while active `liaison_officer`/`chief_liaison_officer` staff exist).
  - **Never refused for `blocked`:** narrowing is always allowed.
- **Order of checks:** actor → block → entitlement → requires → state → role or identity → consent hash.
- **Mitigation for "admin deactivates every partner to make lawyers installers":**
  - team deactivation is already audited;
  - `/platform` gets a firm issue `no_active_partner`;
  - every install in a solo firm notifies all active lawyers and admins.
  - The stricter "exactly one active lawyer" variant contradicts the decided rule, so it is listed as an open decision rather than built.
- `install-rule.test.ts` is a full table over roles × solo/partnered × change × state. Its negative controls:
  - super_user approving;
  - admin installing;
  - a lawyer in a partnered firm;
  - uninstalling `settings`;
  - Liaison with holders;
  - a stale hash;
  - a blocked app still uninstallable;
  - an app actor.

### 0.6 Consent, re-consent and data leaving (`lib/apps/consent.ts`, pure)

- **`consentDocument(unit)`** returns `{ apps, uses, scopes, disclosures, actsAs?, hosts: { redirect, webhook, panel }, notes }`.
  - `unit` = `installUnit(appId)`: every app sharing the feature key. `ai_analysis` drives `document-analysis` and `affidavit-review`, so the screen says so.
  - `canonicalConsentJson(doc)` sorts keys and arrays.
  - `consentHash` (server, `node:crypto`) = `sha256:<hex>`.
  - `diffConsent(granted, current)` returns `{ added*, removed*, changed*, widens }`.
- **The hash round trip.** The confirm button posts the hash it rendered. A differing hash gets 409 `consent_stale`.
- **Disclosure gates:**
  - **`gate: 'install'`** (default). The disclosure is what the app does, so installing grants it. A widened install-gated disclosure on a built-in (a new recipient, or changed what or where) makes `evaluateFeature` return a new reason, **`needs_reconsent`**: the feature is **off** until a partner re-consents.
  - **`gate: 'call'`.** An optional path. The app runs without it, and its call sites call `requireDisclosure(firmId, appId, disclosureId)`, which throws `FeatureDisabledError`-shaped and maps to 403 `disclosure_not_granted`. Today these are the Resend client-report disclosures on `corporate-secretary` and `trademarks`, checked in the four send routes listed in correction 31.
  - `registry.test.ts` asserts every `gate: 'call'` disclosure id appears in a `requireDisclosure(` call (a text scan, like the status-literal gate).
- **Grandfathering without digests in SQL.** Every existing disclosure gets `since: '2026-11-28'`. An installation with `origin = 'migrated'` and `granted_disclosures IS NULL` counts as having granted every disclosure of its apps with `since <= '2026-11-28'`. Its first consent action writes explicit content. `consentState(manifest, installation)` is the pure function, and `resolveFeatureStates` loads installations in the same `Promise.all` as today's two reads.
- **What the partner reads**, top to bottom:
  1. name, publisher ("Built in", or the manifest host plus Verified/Not reviewed), one line;
  2. "It will see": `uses` or scopes as chips, with each `why`;
  3. "It sends outside your firm": one card per disclosure (recipient in bold, what, purpose, retention, and location, with "outside the Philippines" highlighted), or "Nothing leaves your firm";
  4. "It acts as": a service account at the chosen access level, or "you, for your own grant";
  5. the shared-key note;
  6. on re-consent, only the diff ("New since <name> approved on <date>");
  7. "Removing it stops it at once. What it already sent stays with the recipient under their terms.";
  8. the checkbox "I approve this for <Firm>. My name is recorded." The button reads **Install** or **Ask a partner to approve**.

  The page is served with `frame-ancestors 'none'`.

### 0.7 Table lineage: grown, never replaced

| Table | Kind | Born | Grown by |
|---|---|---|---|
| `app_installations` | tenant, deny | A | B (practice areas), D (`internal`, `service_account_id`, `granted_scopes`, `webhook_hosts`, `event_types`), G (`manifest`, `manifest_url`, `manifest_sha256`, `client_jwks`, `redirect_uris`, `panel_hosts`), J (`catalog_id`, `verified`) |
| `app_install_requests` | tenant, deny | A | D and G (connected and internal requests) |
| `app_consents` (append-only) | tenant, deny | A | every later install path writes rows, never altered |
| `platform_app_policy` | global, deny | A (block) | J (revoked versions) |
| `service_accounts` | tenant, deny | D (`service`) | G and H (`delegate`) |
| `api_tokens` | tenant, deny | D (`api_key`) | G (`access`, `refresh`, `auth_code`, `family_id`) |
| `principal_sessions`, `api_usage_minute`, `api_idempotency_keys` | tenant, deny | D | G, H |
| `app_events`, `webhook_endpoints`, `webhook_deliveries` | tenant, deny | E | G (manifest endpoints), I (`proposal.decided`) |
| `oauth_assertion_jtis` | tenant, deny | G | H (context jti) |
| `installation_agents` | tenant, deny | I | n/a |
| `platform_catalogs`, `platform_catalog_cache`, `platform_settings` | global, deny | J | n/a |
| `audit_log` | tenant (existing) | A: `actor_type` + `app`, `system`; `app_installation_id`, `api_token_id` | n/a |
| `firm_integrations` (existing) | tenant | **unchanged as level 2 of `resolveFeature`**; `enabled` written **only** by `apply_app_change` from A | B (six keys), D (`api_access`), G (`connected_apps`) |
| `agent_proposals`, `agent_runs`, `agents` (existing) | tenant, tenant, global | I adds columns and a CHECK value | n/a |

The new global tables go into `GLOBAL_TABLES` in `scripts/generate-tenant-registry.ts`, and their readers into the global-tables group of the `eslint.config.mjs` allowlist. CLAUDE.md's `rls_enabled_no_policy` list grows each PR.

### 0.8 API conventions

- **Errors:** RFC 9457 `application/problem+json`: `{ type, title, status, detail, code, request_id, …}`. Stable codes:
  - `token_malformed`, `token_invalid`, `token_expired`, `token_revoked`
  - `scope_missing` (+`required_scope`), `scope_not_granted` (+`consent_url`)
  - `app_suspended`, `app_not_installed`
  - `not_found`: identical for "absent" and "RLS hides it"
  - `validation_failed` (+JSON pointers), `rate_limited`, `idempotency_conflict`, `misdirected_host` (421)
- **Paging:** keyset only. `limit` 1–200 (default 50), opaque base64url `cursor`, `{ data, next_cursor }`, `updated_since` on every list. The 1,000-row cap is never reached.
- **Headers:** `RateLimit-Limit/Remaining/Reset` and `Retry-After`. `Idempotency-Key` on writes. `Cache-Control: no-store`. No CORS. Cookies are ignored on v1, so there is no CSRF surface.
- **DTOs** allowlist fields (never `select('*')`), use snake_case, carry `status` with role booleans (`is_finalized`, `is_closed`, `is_handed_off`), and omit TIN, ID numbers, salary, notes and billing instructions.
- **Discovery:** `GET /.well-known/lumilex.json` returns `{ api_base, api_versions: [1], authorize_url, token_url, jwks_url, openapi_url, instance_version }`.

### 0.9 Gates added to `npm run verify`

| Gate | PR | Holds |
|---|---|---|
| `lib/apps/install-rule.test.ts`, `consent.test.ts` | A | the rule matrix and the consent diff |
| `scripts/apps-probe.ts` (`verify:apps`, live, `--require-live`) | A, grown every PR | the install, API, OAuth, webhook, panel, suggestion and catalog matrices through real handlers via `probeFetch`, with cookie jars. Every deny sends a body that would have worked, and is followed by "nothing changed" assertions. |
| `scripts/audit-app-gate.ts` (`verify:app-gate`) | B | every handler under an app's `apiPrefixes`, and every page of an app with a feature, calls the gate |
| `content:check` (`verify:content`) | C | schemas, references, generated catalogue fresh |
| `scripts/generate-openapi.ts --check` (`verify:api`) | D | OpenAPI fresh. Every `app/api/v1` export is `withApi(endpoint)` with a scope; route files never import `@/lib/supabase*`. |
| `scripts/audit-outbound.ts` (`verify:outbound`) | E | no `fetch(`/`https.request(` under `lib/apps`, `lib/events`, `lib/webhooks`, `lib/oauth` or `app/api/cron/app-*`, except through `safeFetch` |

Order: `verify:content`, `verify:api` and `verify:app-gate` after `verify:status-literal`; `verify:apps` after `verify:platform`.

### 0.10 Migration hygiene (every PR)

- One file per change, idempotent, with a `supabase/migration-versions.json` entry.
- Applied to the test project with `apply_migration` in the same turn, named without the date prefix, and the version read back from `list_migrations`.
- New SECURITY DEFINER trigger functions: `revoke execute … from public, anon, authenticated, service_role`.
- Re-run `get_advisors(security)`.
- Retake the demo snapshot after A, B, C, D and I (seeded tables changed). New NOT NULL columns get defaults so the restore tolerates them.
- Dates below are the first free days after `20261125_legal_codes.sql`. Rename at write time if needed.

### 0.11 Demo refusals (one rule)

`refuseInDemo(firmId, what)` applies to anything the reset cannot put back or that reaches past the firm:
- installing or approving a unit with any third-party disclosure or an `AI_FEATURE_KEYS` key (outbound data, platform spend);
- creating an internal app or a key (writes `auth.users`);
- creating webhooks (outbound HTTP);
- any connected install or authorize, refused **before** any manifest fetch;
- catalog connected installs.

Allowed, because the reset restores them: uninstalling and reinstalling practice areas, editing a firm rule set (now a firm row), and deciding suggestions.

---

## A. Phase 0b: the install rule, consent, install/request/approve/decline/withdraw/uninstall for built-ins

### A1. Goal and exit criteria

- A partner, or a lawyer in a firm with no active partner, installs a built-in that has a feature key after the consent screen. An admin requests, and a partner approves. Partner, admin or solo lawyer uninstall with no approval.
- The operator keeps entitlement (`firms.settings.features`) and BYO credentials, gains an instance-wide block and a roster of every install, and **can no longer write `firm_integrations.enabled`**.
- Every change writes one `app_consents` row naming the person and exactly what was shown, plus an `audit_log` row.

Exit criteria:
- the rule and consent tests are green;
- `verify:apps` is green live;
- rls-probe asserts `firm_integrations.enabled ⇔ an active app_installations row` for every feature-bearing app of every probe firm;
- no existing firm changes state (migrated rows);
- the demo refuses disclosing installs;
- all existing gates are green.

### A2. Data model

**`20261128_app_installations.sql`** (tenant tables, all deny-by-default):

```sql
create table if not exists public.app_installations (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  app_id text not null check (app_id ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*$' and length(app_id) <= 120),
  kind text not null check (kind in ('builtin','internal','connected','content')),
  status text not null check (status in ('active','needs_reconsent','suspended','removed')),
  origin text not null check (origin in ('consent','provisioned','migrated')),
  app_version text not null default 'builtin',
  granted_scopes text[] not null default '{}',
  granted_disclosures jsonb,                 -- [{id,to,what,…}] as shown; null only for origin 'migrated'
  installed_by text, requested_by text, installed_at timestamptz not null default now(),
  removed_by text, removed_at timestamptz, suspended_reason text,
  updated_at timestamptz not null default now(),
  constraint app_installations_consent_has_person check (origin <> 'consent' or installed_by is not null),
  constraint app_installations_null_grant_is_migrated check (granted_disclosures is not null or origin = 'migrated')
);
create unique index if not exists app_installations_firm_id_id on public.app_installations (firm_id, id);
create unique index if not exists app_installations_live on public.app_installations (firm_id, app_id) where status <> 'removed';
create index if not exists app_installations_firm_status on public.app_installations (firm_id, status);

create table if not exists public.app_install_requests (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  app_id text not null,
  status text not null check (status in ('pending','approved','declined','withdrawn','superseded')),
  consent_hash text not null, consent jsonb not null,     -- the document the admin saw
  note text not null default '' check (length(note) <= 500),
  requested_by text not null, requested_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz, decision_note text
);
create unique index if not exists app_install_requests_firm_id_id on public.app_install_requests (firm_id, id);
create unique index if not exists app_install_requests_one_pending on public.app_install_requests (firm_id, app_id) where status = 'pending';

create table if not exists public.app_consents (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms(id) on delete cascade,
  app_id text not null, installation_id uuid, request_id uuid,
  action text not null check (action in ('request','approve','install','reconsent','grant_disclosure','decline',
         'withdraw','uninstall','narrow','grandfathered','provisioned','suspend','unsuspend')),
  actor_type text not null check (actor_type in ('human','operator','system')),
  actor_id text, actor_name text, actor_role text,
  consent_hash text not null default '', consent jsonb not null default '{}'::jsonb,
  ip_address text, created_at timestamptz not null default now(),
  foreign key (firm_id, installation_id) references public.app_installations(firm_id, id),
  foreign key (firm_id, request_id) references public.app_install_requests(firm_id, id)
);
-- RLS on, NO policies, on all three; revoke all from anon, authenticated.
-- touch_updated_at() trigger on app_installations.
create or replace function public.app_consents_append_only() returns trigger language plpgsql as
$$ begin raise exception 'app_consents is append-only' using errcode = '42501'; end $$;
drop trigger if exists app_consents_no_change on public.app_consents;
create trigger app_consents_no_change before update or delete on public.app_consents
  for each row execute function public.app_consents_append_only();
revoke execute on function public.app_consents_append_only() from public, anon, authenticated, service_role;
```

The append-only trigger also stops a cascade delete of a single row. Firm deletion is operator-only and goes through `firms … on delete cascade`, which this trigger would block. So the trigger function lets the delete through when `current_setting('lumilex.firm_teardown', true) = 'on'`, which the teardown in the probes sets.

**`apply_app_change`** (same file): `public.apply_app_change(p_firm_id uuid, p_effect text, p_app_ids text[], p_feature text, p_expected jsonb, p_install jsonb, p_consent jsonb, p_request_id uuid) returns uuid`.
- plpgsql `SECURITY INVOKER`; EXECUTE revoked from `public, anon, authenticated`, granted to `service_role`.
- In one transaction it:
  1. locks the live installation rows and the request `FOR UPDATE`;
  2. refuses with `PT409` (not `40001`, which PostgREST retries for ever) when the status differs from `p_expected` (two partners approving at once produce one approval);
  3. upserts the installation row per app in the unit;
  4. sets `firm_integrations.enabled` for `p_feature` to `p_effect in ('install','approve','reconsent')`, or `false` on uninstall. It refuses when no row exists: registration stays the operator's and provisioning's;
  5. updates the request;
  6. inserts the `app_consents` row.
- It stamps `p_firm_id` on every row. **This is the only writer of `enabled`.**
- Uninstall writes `enabled = false` first in the same transaction, so a failure leaves the app off.

**Backfill** (same file, `on conflict do nothing`): for every `firm_integrations` row with `enabled = true` whose feature belongs to a built-in, it inserts installations with `origin 'migrated'`, `status 'active'`, `granted_disclosures null`, plus an `app_consents` row with action `grandfathered` and `actor_type 'system'`. The feature→app map is a SQL `values` list in the migration, checked by `registry.test.ts`, which reads the migration text.

**`20261128_platform_app_policy.sql`** (global, deny): `platform_app_policy(app_id text primary key, blocked boolean not null default false, reason text not null default '', changed_by uuid, changed_at timestamptz not null default now())`. RLS on, no policies, revoked from API roles.

**`20261128_audit_actor_app.sql`**:
- `audit_log_actor_type_check` becomes `human|agent|operator|app|system`.
- `audit_log_human_has_actor` stays (app and system rows carry `performed_by`).
- New columns `app_id text`, `app_installation_id uuid`, `api_token_id uuid` (plain, no FK, so the trail outlives the installation).
- Index `(app_installation_id, created_at desc) where actor_type = 'app'`.

### A3. Code

- **`lib/apps/manifest.ts`:**
  - `removable?` (default `kind !== 'system'`), `requires?: string[]`, `preinstalled?: boolean`.
  - `Disclosure` gains `id`, `since`, `gate`, `purpose?`, `retention?`, `location?`.
  - Fill ids on today's `sendsOut` (`anthropic-analysis`, `voyage-embeddings`, `resend-client-report`, `firm-m365`, `push-service`, `firecrawl`, …), all with `since: '2026-11-28'`.
  - `client-portal` gains a disclosure `{ id: 'portal-clients', to: 'Your clients, through the client portal', what: 'Their matters, filed work, invoices and files.', gate: 'install' }`. Showing records to clients is data leaving the firm.
- **`lib/apps/install-unit.ts`** (pure): `installUnit(appId)`, and `appsOnFeature(key)`. The test asserts units are disjoint and cover every feature-bearing app.
- **`lib/apps/install-rule.ts`** and **`lib/apps/consent.ts`** (0.5, 0.6), with colocated tests.
- **`lib/firm/features.ts`:**
  - `FeatureReason` gains `blocked_on_instance` (checked first) and `needs_reconsent` (after `switched_off`, before platform).
  - `FeatureInputs` gains `blocked: boolean` and `consent: 'ok' | 'needs_reconsent'`.
  - `resolveFeature` and `resolveFeatureStates` read `platform_app_policy` (React-cached, global, raw client in a new allowlisted `lib/apps/instance-policy.ts`) and the installations (scoped), in the existing `Promise.all`.
  - The AI gate and crons inherit both reasons because they ask `resolveFeature`.
  - `OFF_REASON` in `AppsDirectory` gets wording for both.
- **`lib/apps/disclosure-gate.ts`:** `requireDisclosure(firmId, appId, disclosureId)`, and `disclosureRefusal(err)` → 403 `{ error: 'disclosure_not_granted', consent_url }`.
- **`lib/apps/state.ts`:** `loadAppChangeFacts(session, appId)` and `resolveAppStates(firmId)` (`getServiceDbForFirm`, plus the policy read).
- **`lib/apps/apply.ts`:** `applyAppChange(session, appId, decision, consentDoc, ip)`.
  - Calls the RPC.
  - `logAudit({ firmId, entityType: 'App', entityId: appId, action, newValue: JSON.stringify({ disclosures: ids, hash }) })`, fire-and-forget.
  - Notifies through `createNotificationsBatch(firmId, …)`: partners (or every active lawyer when solo) on a request; the requester on a decision; every lawyer and admin on any install in a solo firm.
- **`scripts/probe-install.ts`:** `installForProbe(db, firmId, feature)` calls `apply_app_change` with `actor_type 'system'`. rls-probe, cron-probe and platform-probe fixtures switch to it.
- **UI:**
  - `AppsDirectory` gains a client island, `AppCardActions`, which shows only the buttons `decideAppChange` allows for the viewer. The server decides again.
  - New `app/dashboard/apps/[id]/page.tsx` (detail and consent) and `app/dashboard/apps/requests/page.tsx`.
  - `components/apps/ConsentSheet.tsx` uses kit `Modal` and `ConfirmDialog`, with optimistic state and no `router.refresh()`.
  - `ROUTE_ACCESS`: `/dashboard/apps/requests` for OFFICE roles. A lawyer sees the queue only when the firm is solo; an admin sees their own requests.
- **`/platform`:**
  - `PATCH /api/platform/firms/[id]/features` drops `enabled` from its zod schema, so a body with `enabled` gets 422.
  - `readFeatureRows` shows each key's installation (who and when) read-only.
  - New `/platform/apps`: the block list and an all-installations roster (N+1 per firm through `getServiceDbForFirm`; opening a firm's list audits per firm like `/platform/firms/[id]`).
  - Writes go through `lib/platform/firms.ts` (`setAppBlocked`), the global-table file.
  - `lib/platform/firm-issues.ts` gains `no_active_partner`.

### A4. Routes

All of these use `getSession()` and `validateBody`, end in `decideAppChange` then `applyAppChange`, and return the refusal reason as 403 (409 for `consent_stale`).

| Method + path | Body (zod) | Audit | Demo |
|---|---|---|---|
| `GET /api/apps` | n/a | none | allowed |
| `GET /api/apps/[id]/consent` | returns `{ document, consentHash }` | none | allowed |
| `POST /api/apps/[id]/install` | `{ consentHash }` | `App installed` | refuse when the unit has a third-party disclosure or an AI key |
| `POST /api/apps/[id]/requests` | `{ consentHash, note? ≤500 }` | `App requested` | same |
| `POST /api/apps/requests/[requestId]/approve` | `{ consentHash }` | `App approved` | same |
| `POST /api/apps/requests/[requestId]/decline` | `{ note? }` | `App declined` | allowed |
| `DELETE /api/apps/requests/[requestId]` | n/a | `withdrawn` | allowed |
| `POST /api/apps/[id]/reconsent` | `{ consentHash }` | `reconsented` | refuse (as install) |
| `POST /api/apps/[id]/disclosures/[disclosureId]` | `{ consentHash }` | `disclosure_granted` | refuse |
| `POST /api/apps/[id]/uninstall` | `{ confirm: true }` | `App uninstalled` | allowed |
| `GET /api/platform/apps/installations` | n/a (`requireOperator`) | `logOperatorAudit` per firm opened | n/a |
| `PUT/DELETE /api/platform/apps/[appId]/block` | `{ reason ≤200 }` (id must be in the registry or parse as a third-party id) | `logOperatorAuditAcrossFirms(allFirmIds())` | n/a |

Every lookup goes through `getServiceDbForFirm(session.firmId)`, so another firm's request id is a 404. `appId` unknown to the registry is a 404 before any read.

### A5. Probes and gates

- **rls-probe:**
  - Every persona (anon, staff, partner, portal) reads 0 rows and gets 42501 on writes for `app_installations`, `app_install_requests`, `app_consents` and `platform_app_policy`.
  - A service-role `update app_consents` gets 42501.
  - The composite FK refuses a consent naming another firm's installation.
  - `apply_app_change` gets 42501 for anon, staff and portal.
  - The consistency check above.
  - The `firm_id` refusal sweep covers the three tenant tables automatically.
- **apps-probe:** firm P (partner, admin, lawyer, finance, super_user) and firm S (lawyer and admin, no partner), on `drafting`:
  - partner installs, giving 200, `enabled` true, and one consent row;
  - admin install gets 403 `partner_approval_required`, then admin request gets 201;
  - super_user approve gets 403 `identity_required`; the control is the partner approve (200);
  - a lawyer in P gets 403; the solo lawyer in S gets 200;
  - a stale hash gets 409;
  - two concurrent approves leave one `approve` row;
  - a firm-S partner (none exists, so a firm-S admin) approving P's request id gets 404;
  - an operator-blocked app gets 403 on install, while uninstall gets 200;
  - finance uninstall gets 403;
  - after the sweep, `firm_integrations`, `app_installations` and `app_consents` changed only by the controls.
- **platform-probe `MUTATIONS`:**
  - add `block an app` and `unblock an app`;
  - re-point the existing "turn a feature on" row to `{ key, entitled: true }`;
  - add "operator PATCH with `enabled` gets 422 and nothing changes";
  - a firm `super_user` is refused on `/api/platform/apps/*`.
- **demo-probe:** refusal: install `drafting` gets 403. Control: uninstall then reinstall `cases` gets 200 (lands in B).
- **route-auth:** no allowlist change.
- **Tests:** a `registry.test.ts` row asserting every app with a non-empty `sendsOut` has a `feature`, or is `system` and listed in `SYSTEM_DISCLOSURES` with a reason (billing and notifications mail via Resend).

### A6. Guides

- `common.md`: the Apps page; "sends outside your firm".
- `lawyer.md`: partners installing and approving; the solo rule; re-consent; granting a call-gated disclosure.
- `admin.md`: requesting and uninstalling.
- Cascade to the lawyer and admin cheatsheets and decks: a new top task, and an irreversible-feeling action.
- `docs/self-hosting.md`: entitlement versus install; block.
- Recapture the Apps page per `capture/manifest.md`.
- CLAUDE.md: a new "Apps and installs" section (the rule, the single writer, the disclosure gates). "Per-firm features" level 2 becomes "the firm's install, written only by `apply_app_change`".

### A7. Risks

- **Bit and record drift.** The single RPC writer, plus the rls-probe check, plus fixtures moved to `installForProbe`.
- **The operator or consultant turns AI on without consent.** The operator cannot write `enabled`.
- **super_user stands in.** The identity refusal, tested and probed.
- **Text changes between render and click.** The hash round trip.
- **A built-in silently gains a recipient.** `needs_reconsent` turns it off, or the call gate refuses that path.
- **A shared key surprises a partner.** The install unit is shown.
- **The operator loses a shortcut.** Deliberate: the consultant sits with the partner, who clicks Install.

---

## B. Phase 0c: practice areas switchable per firm

### B1. Goal and exit criteria

- New keys `liaison`, `cases`, `corporate_secretary`, `trademarks`, `intake` and `library`. They are on for every existing firm and preinstalled for new firms.
- When an area is uninstalled:
  - its pages 404 and its API answers 404 `app_not_installed` on every method;
  - its crons skip that firm visibly;
  - shared surfaces (portal, search, dashboard cards, assistant tools) drop it;
  - its data stays untouched, and reinstalling restores everything.
- `/platform` lists the six under "Practice areas".
- Exit: `verify:app-gate` green, `access.test.ts` and `routes.test.ts` unchanged in result, and the cron-probe skip visible.

### B2. Data model

**`20261129_practice_area_apps.sql`** (data only):

```sql
update public.firms set settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{features}',
  jsonb_build_object('liaison',true,'cases',true,'corporate_secretary',true,'trademarks',true,'intake',true,'library',true)
  || coalesce(settings->'features','{}'::jsonb));          -- an explicit existing value wins
insert into public.firm_integrations (firm_id, feature, enabled, config)
select f.id, k, true, '{}'::jsonb from public.firms f
cross join unnest(array['liaison','cases','corporate_secretary','trademarks','intake','library']) k
on conflict (firm_id, feature) do nothing;
-- + app_installations (origin 'migrated', granted_disclosures null) and app_consents ('grandfathered'),
--   only where the integration row is enabled, on conflict do nothing
```

No new table. Retake the demo snapshot.

### B3. Code

- **Feature keys.** `FEATURE_KEYS` gains the six (not in `AI_FEATURE_KEYS`). Each `FEATURE_SPECS` entry is `{ platform: () => true, byoSecrets: [], byoConfig: [] }`.
- **Registry.** The six manifests get `feature`, `preinstalled: true`, `routePrefixes` and `apiPrefixes`, taken from the real directories:

  | App | `apiPrefixes` (under `app/api/`) | admin `[entity]` entities |
  |---|---|---|
  | `corporate-secretary` | `corporation`, `corporation-calendar` | n/a |
  | `trademarks` | `trademark`, `international-registrations` | `trademarks` |
  | `cases` | `cases` | n/a |
  | `intake` | `intakes`, `proposals`, `scope-library` | n/a |
  | `library` | `library`, `kb`, `codes` | n/a |
  | `liaison` | `liaison-officers`, `liaison-tasks`, `transportation-zones` | `liaison_tasks` |

  - Not gated, deliberately: `court-rules` (calendar machinery), `content-revisions` (shared with fee schedules), and cross-cutting routes that merely mention liaison (`me/nav-counts`, `finance/matter-expenses`, `matters/[id]/file-requests`). Those drop liaison sections when the area is off.
  - `registry.test.ts` asserts each prefix exists as a directory, and that prefixes are disjoint across apps.
  - Content apps (`rules-of-court`, codes) get `requires: ['library']`.
  - The PR confirms `proposals` and `scope-library` have no caller outside the intake pages, by grep.
- **Disclosure gating.** `corporate-secretary` and `trademarks` mark `resend-client-report` as `gate: 'call'`. The four send routes call `requireDisclosure` before `sendClientMail`.
- **Page gate.**
  - `lib/apps/gate.ts` exposes:
    - `requireAppInstalled(appId)` for layouts and pages (`notFound()` when off);
    - `refuseUnlessAppInstalled(firmId, appId)` for handlers (404 `{ error: 'app_not_installed' }`, the `refuseIfDisabled` shape).
  - New `layout.tsx` calling it in `app/dashboard/{cases,corporations,trademarks,prospects,library,liaison-schedule}/`, `app/admin/{liaison-command,prospects}/` and `app/finance/{liaison-errand-costs,transportation-tariff}/`.
  - `app/liaison/layout.tsx` adds it after `requireAreaAccess('/liaison')`.
  - `app/admin/[entity]/page.tsx` and `app/api/admin/[entity]/route.ts` (all methods) look up `ENTITY_APP[entity]` and gate.
  - Belt and braces: `requireRouteAccess` and `requireAreaAccess` also check `appGateForPath(pathname)` (pure, longest whole-segment prefix, tested).
- **The public intake form.** `/api/intakes` POST and the `/intake` page (outside the proxy matcher) gate on `intake` too, so an uninstalled area takes no public submissions.
- **Crons.**
  - `cron/corporate-obligations` moves to `forEachFirmWithFeature('corporate_secretary')`.
  - `cron/subject-status` stays on `forEachActiveFirm`, so `verify:cron` learns no new shape. Inside each firm it refreshes only subject types whose area is installed (`corporation` ⇐ `corporate_secretary`, `trademark` ⇐ `trademarks`, `case` ⇐ `cases`) and returns `{ skipped: ['trademarks: switched_off', …] }` per type.
- **Shared surfaces:**
  - `portalScope` returns no companies or marks when the area is off;
  - `knowledge-access` drops Library and Rules of Court sources when `library` is off;
  - the assistant's corporation and trademark tools refuse;
  - dashboard cards, matter tabs and the deadline dashboard hide sections via `featuresVisible`;
  - `me/nav-counts` omits liaison counts.
- **Uninstall holders.** `lib/apps/holders.ts` counts active `liaison_officer`/`chief_liaison_officer` staff, which feeds `has_holders`.
- **Provisioning.**
  - `lib/provisioning/config.ts` defaults `features` for `preinstalled` apps to `true`.
  - `ensureIntegrations` writes `enabled = true` for preinstalled keys, still fill-what-is-absent, through `apply_app_change` with `origin 'provisioned'`.
  - Its consent row has `actor_type 'operator'` and grants only `gate: 'install'` disclosures. None of the six has one, so the client-report email path waits for a partner's grant.
  - CLAUDE.md "Every firm_integrations row is written disabled" gains the exception for preinstalled practice areas, which disclose nothing at install.
- **`/platform`.** The features section groups `FEATURE_KEYS` by `APP_CATEGORIES`. Nothing per key is hand-written.

### B4. Routes

No new routes. Every handler under the prefixes gains `refuseUnlessAppInstalled`.

### B5. Probes and gates

- **`verify:app-gate`** is syntactic like `audit-ai-gate`:
  - each exported handler under an app's `apiPrefixes` calls `refuseUnlessAppInstalled`/`requireAppInstalled`, or is a CRON_SECRET handler using a feature fan-out;
  - each page path in an app's `pages` (with a `feature`) resolves to a `page.tsx` whose own file or an ancestor `layout.tsx` calls `requireAppInstalled('<id>')`, or to `app/admin/[entity]` with an `ENTITY_APP` entry, or to a page with an `isFeatureAvailable('<key>')` call (today's drafting and red-team pages);
  - the allowlist is keyed `<route> <METHOD>`, starts empty, and an unreadable handler is a failure.
- **apps-probe**, for each of the six:
  - uninstall makes pages 404 and API GET and POST 404;
  - reinstall makes them 200, and rows written before are readable after;
  - Liaison with an active liaison officer gives 403 `has_holders`;
  - a trademark client-report send in a firm provisioned without the grant gives 403 `disclosure_not_granted`; after the partner grant it gives 200 (send stubbed: no Resend key in probe, so a 503 from `ClientMailError` counts as "passed the gate");
  - the portal preview shows no companies with `corporate_secretary` off.
- **cron-probe:**
  - Static: `corporate-obligations` is a feature fan-out.
  - Live: a firm with `trademarks` off reports the per-type skip in `subject-status`, and `corporate_secretary` off reports `skipped` in `corporate-obligations`.
- **demo-probe:** control: uninstall and reinstall `cases` as the demo partner gets 200.

### B6. Guides

- `admin.md` and `lawyer.md`: which areas can be removed; data is kept; client reports need a partner's approval to email.
- `liaison.md`: Liaison exists only when installed, and cannot be removed while officers exist.
- `common.md`: Apps page grouping.
- CLAUDE.md "Subjects and matters": a new practice is also an app with a key and prefixes.
- `docs/self-hosting.md`: preinstalled keys.

### B7. Risks

- **A forgotten layout or route.** `verify:app-gate` plus the probe walk.
- **The `[entity]` page skips the gate.** `ENTITY_APP` is part of the ratchet.
- **Portal leakage.** The loaders check it, with a probe.
- **Stranded liaison staff.** `has_holders`.
- **A re-run turns an area back on.** Merge order and `on conflict do nothing`.
- **Cron silently idle.** Visible per-type skips.

---

## C. Phase 1a: content formats

### C1. Goal and exit criteria

- `data/rule-sets/<id>.json` (eleven files) replaces `RULE_SETS` and its constants in `lib/legal/court-rules.ts`.
- Codes self-register from `data/codes/<code>.json`; `CODES` is deleted.
- `npm run content:import -- <firm>` loads everything, and `content:check` is in `verify`.
- Lawyers contribute through issue forms.
- Exit:
  - a parity test proves the JSON equals the deleted constants;
  - a fixture code under `data/codes/__fixtures__` appears with no code edit;
  - rls-probe proves rule sets are firm-scoped.

### C2. Data model: rule sets become tenant tables

This fixes correction 11. **`20261130_rule_sets_per_firm.sql`**:

1. Add `firm_id uuid` (nullable at first) to `rule_sets` and `rule_deadlines`.
2. Backfill:
   - every `is_system_default = true` set and its deadlines is copied into every firm;
   - a custom set goes to the firm of `team.firm_id` where `team.person_id = rule_sets.created_by`;
   - unattributed custom sets move to `rule_sets_legacy_unattributed` and `rule_deadlines_legacy_unattributed`, with API grants revoked and RLS on with no policy. They are listed by `raise notice`, and an operator reassigns them with `scripts/reassign-rule-set.ts <set> <firm>`. They are never spread to every firm.
3. `set not null`. PKs become `(firm_id, id)` and `(firm_id, rule_set_id, id)`. Composite FK `rule_deadlines(firm_id, rule_set_id) → rule_sets(firm_id, id) on delete cascade`. `deadline_chains.rule_set_id` is a text reference with no FK today; readers join on `(firm_id, rule_set_id)`.
4. New columns on `rule_sets`:
   - `source text not null default 'firm' check (source in ('content','firm'))`
   - `content_version text`, `content_sha256 text`
   - `sources jsonb not null default '[]'`
   - `publisher text` (null = Lumilex)

   `is_system_default` becomes `generated always as (source = 'content') stored` after the backfill sets `source`.
5. Drop `rule_sets_admin_write` and `rule_sets_authenticated_select`. Create:
   - `rule_sets_staff_select`: `firm_id = current_firm_id() and current_person_id() is not null`;
   - `rule_sets_editor_write` for insert, update and delete: `firm_id = current_firm_id() and current_role() in ('partner','admin','super_user') and source = 'firm'`;
   - `rule_deadlines` mirrors these through an `exists` on the parent.
6. `import_rule_set(p_firm_id uuid, p_set jsonb) returns text` (`created|updated|unchanged|refused_firm_owned`): INVOKER, service_role only. It replaces deadlines in one transaction and never touches a `source = 'firm'` row of the same id.
7. Regenerate the tenant registry so both tables move from global to tenant. Remove them from the global allowlist group.

### C3. Code

- **Formats** (zod `.strict()`, every string `.max()`, in `lib/content/schema/`, emitted with `z.toJSONSchema()` to `public/schemas/{rule-set,code,rules-of-court}.v1.json`):
  - `RuleSetFile`: `{ $schema, format: 'lumilex.rule-set/1', id: /^[a-z0-9_]+$/, version, name, triggerEventLabel, applicableMatterTypes, sources: [{ instrument, title, url? }], contributors: [{ name, github? }], checkedBy: [{ name, on, against: 'signed copy' | 'official edition' }], deadlines: RuleDeadline[] }`. Deadline field names equal today's `RuleDeadline`, so there is no mapping layer.
  - `CodeFile`: the existing shape plus a required `meta: CodeMeta`, which is what self-registers a code.
  - `RulesOfCourtFile`: formalizes `data/rules-of-court/sections.json`.
- **Generated catalogue.** `content:check --write` emits `lib/apps/content.generated.ts` (client-safe): one content manifest per code, one for the Rules of Court, one for the rule-set pack. `APPS` concatenates it, `AppsDirectory.loadContent()` derives from it, and `content:check` fails when it is stale (the `tables.generated.ts` pattern).
- **`CODES` deleted.** Server readers use `legal_codes` rows (which carry title, instrument, unit, edition and source). The pure helpers in `lib/codes/model.ts` take a `CodeMeta` argument.
- **`lib/legal/court-rules.ts`** keeps the types. `fetchAllRuleSets(firmId)`, `fetchRuleSetById(firmId, id)` and `fetchRuleSetsForMatterType(firmId, t)` require a firm and read through the authed client. The fallback to constants is removed: an empty table means "import the rule sets", and the Library shows that. `GET /api/court-rules` passes `session.firmId`.
- **Importers.** `lib/content/importers/{rule-sets,codes,rules-of-court}.ts`, each `(db, firmId, file, opts) → ImportReport`, reused by J. `scripts/import-legal-codes.ts` and `scripts/import-rules-of-court.ts` are deleted, not shimmed.
- **`scripts/content-import.ts`** (`npm run content:import -- <firmIdOrSlug> [--only rule-sets|codes|rules-of-court] [--id x] [--dry-run] [--no-embed]`):
  - resolves the firm like `runSeed`, then uses `getServiceDbForFirm`;
  - is idempotent and prints a created/updated/unchanged/refused table;
  - writes content `app_installations` (`kind 'content'`, `origin 'provisioned'`, `actor_type 'operator'`) through `apply_app_change`;
  - never deletes what the files lack; it reports it.
- **`scripts/content-check.ts`.** Errors give `file:JSONpointer` in lawyer-readable words:
  - schema; the id equals the filename;
  - unique deadline ids; `dependsOn` resolves, with a "did you mean" suggestion; the graph is acyclic;
  - `daysFromTrigger` in 1..3650; `hearing` needs `hearingType`; a reglementary deadline needs `legalBasis`;
  - at least one source and one `checkedBy`; ISO dates;
  - codes: unique numbers, contiguous `seq`, `text: null` only on a non-latest version (never filled from memory), `meta` present;
  - generated files fresh.
- **`rule-sets.parity.test.ts`** asserts the eleven files deep-equal the deleted constants (captured in the test). It is kept one release, then becomes a snapshot.
- **`scripts/content-preview.ts`** (`npm run content:preview -- data/rule-sets/labor_decision.json --trigger 2026-12-01`) prints the computed chain using `lib/legal/date-calculator.ts` and Philippine holidays.
- **Issue forms.** `.github/ISSUE_TEMPLATE/{new-rule-set,rule-set-correction,provision-correction,new-code}.yml` plus `config.yml`.
  - Plain questions: "What starts the clock?"; "Each deadline: what is due, how many days, calendar or working days, after which other deadline, the rule that says so"; "Where is the signed copy or official edition?"; "Who checked it, and when?".
  - The checkbox "Not from a website's HTML alone".
  - `scripts/content-from-issue.ts <body.md>` drafts the JSON for a maintainer. **No Action parses issue bodies into commits.**
  - `docs/contributing-content.md` documents the flow.
- **`/api/partner/rules`:**
  - works on `source = 'firm'` only, stamping `firm_id: session.firmId` (`verify:firm-id`);
  - a content set gets 409, with "Make a firm copy" creating `<id>-firm`;
  - its two `refuseInDemo(…,'Editing rule sets')` calls are removed, because these are firm rows the reset restores.

### C4. Routes

`/api/partner/rules` is firm-scoped as above. `GET /api/court-rules` is per firm. Nothing new.

### C5. Probes and gates

- **rls-probe:**
  - firm-A staff read only A's sets;
  - an A partner inserts a firm set in A (control);
  - writing a `content` set, or any B row, gives 0 rows or 42501;
  - a lawyer write gives 42501;
  - the portal reads none;
  - `import_rule_set` gives 42501 for API roles;
  - the legacy tables are unreadable;
  - the sweep covers both tables.
- **demo-probe:** the rule-set refusal row becomes a control (allowed). New refusal: editing a content set gets 409.
- **`verify:content`** joins the chain.
- **Tests:** schema negatives (a cycle, a dangling `dependsOn`, an HTML tag in a label, an oversized string, null latest text) and parity.

### C6. Guides

- `lawyer.md`: where rule sets come from; content versus firm copies; proposing a correction (issue-form link).
- `admin.md`.
- `docs/contributing-content.md` (new).
- `docs/self-hosting.md`: `content:import` replaces the two scripts.
- CLAUDE.md "The Library and Search" and "Provisioning a firm": new commands; rule sets are per firm; codes self-register.

### C7. Risks

- **Callers assuming global reads.** `tsc` catches the now-required `firmId`, plus rls-probe and parity.
- **Losing custom sets.** Attribution plus the legacy table, rehearsed with `db:bootstrap`.
- **Existing deadline chains.** They keep their computed dates, with no recompute on import.
- **Content as an injection vector.** Plain-text strict schemas; Rules of Court HTML through `sanitizeHandbookHtml` on import; manual conversion of issues.

---

## D. Phase 1b: internal apps, API keys, `/api/v1`, OpenAPI, scopes, rate limits, `actor_type 'app'`, paging

### D1. Goal and exit criteria

- A partner (or solo lawyer) creates an **internal app** for the firm's own developers through A's consent screen. An admin requests one.
- The internal app's consent covers: a name; scopes; an access level (`lawyer`, `finance` or `admin`); a required free-text disclosure of where data goes ("Our own systems at …"); webhook hosts (E); and event types (E).
- Keys are shown once, expire (default 90, max 366 days), and are revocable.
- `/api/v1` reads plus task create/update and a two-phase upload run as the internal app's **service account** under RLS, narrowed by scopes, rate-limited, paged and audited as the app.
- A new key `api_access` (manifest `developer-api`, builtin, not preinstalled) is the operator's entitlement and the firm's install.
- Exit:
  - `verify:api` green;
  - rls-probe service-account personas green;
  - apps-probe API matrix green, including "no JWT in any response" and "a v1 key on a non-v1 route gets 401";
  - storage-probe attack on the upload green.

### D2. Data model

**`20261201_service_accounts.sql`** (tenant, deny):

```sql
create table if not exists public.service_accounts (
  id text primary key,                              -- svc-<uuid>
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  kind text not null check (kind in ('service','delegate')),
  role text check (role in ('lawyer','finance','admin')),
  acts_as_person_id text,
  name text not null check (length(name) <= 120),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  active boolean not null default true,
  created_by text not null, created_at timestamptz not null default now(), deactivated_at timestamptz,
  check ((kind = 'service' and role is not null and acts_as_person_id is null)
      or (kind = 'delegate' and role is null and acts_as_person_id is not null)),
  foreign key (firm_id, installation_id) references public.app_installations(firm_id, id)
);
create unique index if not exists service_accounts_firm_id_id on public.service_accounts (firm_id, id);
create unique index if not exists service_accounts_delegate on public.service_accounts (installation_id, acts_as_person_id) where kind = 'delegate';
```

The same file redefines the five helpers, keeping SECURITY DEFINER, `search_path`, grants and the order (team, then service account, then portal). The service-account branch requires `active` and an installation with `status = 'active'`. Within it:
- `kind = 'service'` returns `(id, role, firm_id)`;
- `kind = 'delegate'` returns the person's `team` row only when `team.active`.

This was proved first in a rolled-back block with every rls-probe persona unchanged.

**`20261201_api_tokens.sql`** (tenant, deny):
- `api_tokens(id uuid pk, firm_id, installation_id, principal_id text not null, kind text check in ('api_key','access','refresh','auth_code'), token_hash bytea not null, token_prefix text not null, scopes text[] not null, name text, family_id uuid, meta jsonb not null default '{}', created_by text, created_at, expires_at timestamptz not null, last_used_at, last_used_ip, used_at, revoked_at, revoked_by, revoked_reason)`.
- Composite FKs to the installation and `(firm_id, principal_id) → service_accounts(firm_id, id)`.
- CHECK: `expires_at <= created_at + interval '366 days'`.
- `unique index api_tokens_hash on (token_hash)` is global, because resolution carries no firm (the calendar-token precedent).
- `principal_sessions(firm_id, principal_id, session_enc text not null, expires_at, updated_at, primary key (firm_id, principal_id))`.
- **`resolve_app_token(p_hash bytea)`**: SECURITY DEFINER, `search_path ''`, revoked from `public, anon, authenticated`, granted to `service_role`. It returns in one round trip: token, installation (status, granted scopes, app id), principal (active), and `platform_app_policy.blocked`.
- `app_installations` adds `service_account_id text`, `granted_scopes` (already from A), `webhook_hosts text[] not null default '{}'`, `event_types text[] not null default '{}'` (E uses the last two; they are born here because they belong to the internal app's consent).

**`20261201_api_usage.sql`** (tenant, deny):
- `api_usage_minute(firm_id, token_id uuid, minute timestamptz, route text, calls int, errors int, primary key (firm_id, token_id, minute, route))`.
- `api_idempotency_keys(firm_id, token_id, key text, request_sha256 text, status int, body jsonb, created_at, primary key (firm_id, token_id, key))`.
- `consume_api_call(p_firm_id, p_token_id, p_route, p_per_key int, p_per_firm int) returns table(allowed bool, remaining int, reset_at timestamptz)`: the `consume_ai_call` shape, service_role only.
- Limits come from `firms.settings.apiLimits` (`{ perKeyPerMinute: 600, perFirmPerMinute: 3000, contentPerMinute: 60 }`, defaults in `lib/firm/config.ts`), edited on `/platform`.
- Pruning (35 days and 24 hours) is done by E's cron prune step.

### D3. Code

- **`lib/auth/mint-session.ts`:** `mintSessionFor(authUserId)`, extracted from `app/api/auth/demo/route.ts` (`generateLink` + `verifyOtp`), which becomes its first caller.
- **`lib/api/service-accounts.ts`:**
  - `createServiceAccount(firmId, installationId, { kind, role?, actsAsPersonId?, name }, createdBy)`: `auth.admin.createUser({ email: 'svc-<id>@service.invalid', email_confirm: true, app_metadata: { lumilex_principal: id } })`, then the row. It deletes the auth user if the row fails (the `bootstrap-platform-operator` shape).
  - `deactivateServiceAccount`: `active = false`, ban the auth user, delete `principal_sessions`.
- **`lib/api/v1/principal-session.ts`:** `clientForPrincipal(firmId, principalId)`.
  - Uses the sealed `principal_sessions` cache; refreshes under 5 minutes left; re-mints on failure.
  - Returns a supabase-js client bound to the access token.
  - **It is the only place a principal JWT exists, and no export returns a string.** A test asserts it.
- **`lib/session.ts`:** `getAuthUserId()` refuses `app_metadata.lumilex_principal`.
- **`lib/api/tokens.ts`** (pure core): `mintToken(kind)`, `parseToken(raw)`, `hashToken(raw)`, CRC32. Tests: format, checksum rejection, prefix display.
- **`lib/api/v1/endpoint.ts`:**
  - `defineEndpoint({ id, method, path, scope, summary, query?, body?, response, errors, since })`, where `scope` is a required type.
  - `withApi(endpoint, handler: (ctx: ApiContext, input) => Promise<unknown>)` handles: auth (0.4), host binding (a token on a host mapped to another firm in `firm_domains` gives 421), the scope check, `consume_api_call`, idempotency, problem+json, `request_id`, usage accounting in `after()`, and `Cache-Control: no-store`.
- **`lib/api/v1/paging.ts`** (pure, tested) and **`lib/api/v1/dto/*.ts`** (pure, with tests asserting forbidden fields are absent).
- **`lib/audit.ts`:** `logAppAudit({ firmId, appId, installationId, tokenId, principalId, appName, onBehalfOf?, entityType, entityId, action, … })`, with `actor_type 'app'`, `performed_by = principalId`, `performed_by_name = '<App> (app)'`. It is fire-and-forget.
- **Endpoints** (`app/api/v1/**/route.ts`, each `export const GET = withApi(endpoints.x, …)`):
  - **Read:** `meta`, `me` (installation, granted scopes, principal), `clients`, `clients/{id}`, `matters`, `matters/{id}`, `subjects?type=` and `subjects/{id}` (stored status only, and 404 `app_not_installed` for a type whose area is off), `deliverables`, `deliverables/{id}`, `tasks`, `tasks/{id}`, `calendar-items?from&to` (hearings, meetings and deadlines with `kind`; `manilaDayStart`/`End`), `files`, `files/{id}`, `time-entries`, `invoices`, `invoices/{id}`, `people`.
  - **`GET files/{id}/content`** (`files:content`): an RLS read through the principal client, then `assertPathUnder(firmStoragePath(firmId, ''), path)`, then one `signStoragePaths` call with a 60 s TTL, then 302. Audited as `files.downloaded`.
  - **Write:** `POST tasks`, `PATCH tasks/{id}` (statuses from `lib/task-status.ts`), and `POST files/uploads` plus `POST files/uploads/{id}/complete` (`files:write`). Phase 1 mints a firm-prefixed path for a matter the principal can read. Phase 2 re-derives the prefix and runs `assertPathUnder` (the `deliverable-file/upload-url` reference shape).
  - Each write stamps `firm_id: ctx.firmId` explicitly and calls `logAppAudit`. Teach `verify:firm-id` that `ApiContext.db` is an authed client.
- **`scripts/generate-openapi.ts`:** OpenAPI 3.1 from the endpoint registry via zod 4 `z.toJSONSchema()` (no new dependency), with `x-lumilex-scope`, examples and the problem schema, written to `public/api/v1/openapi.json`. `--check` fails on drift. **`spec.snapshot.json`** plus a test refuses a removed path, field or enum value (a breaking change means v2).
- **UI:**
  - `/dashboard/apps/internal/new` is A's consent screen, with the internal fields.
  - The internal app detail page has keys (create, which shows the key once with a curl example; rotate, with an optional 24 h overlap; revoke via `ConfirmDialog`) and a usage chart from `api_usage_minute`.
  - Page-gated on `api_access`.
- **`proxy.ts`:** matcher exclusions add `api/v1` and `.well-known`. Update the count in CLAUDE.md.

### D4. Routes

| Method + path | Guard | Check | Audit | Demo |
|---|---|---|---|---|
| `POST /api/apps/internal` | `getSession` | `decideAppChange(install\|request)`; `{ name ≤80, scopes, role, disclosure ≤300, webhookHosts?, eventTypes?, consentHash }` | `App installed/requested` and a consent row | refuse ("API access": writes `auth.users`) |
| `POST /api/apps/installations/[id]/keys` | `getSession` | installation active and internal; actor is a partner, solo lawyer or admin; `{ name, expiresInDays 1–366 }`; scopes ⊆ grant | `ApiKey created` (prefix only) | refuse |
| `DELETE /api/apps/installations/[id]/keys/[keyId]` | `getSession` | partner, admin, solo lawyer, super_user (a role check) | `ApiKey revoked` | allowed (narrows) |
| `PATCH /api/apps/installations/[id]` | `getSession` | adding scopes, hosts or events is `reconsent`; removing is `narrow` (uninstall rule) | `reconsented`/`narrowed` | refuse when widening |
| `/api/v1/**` | `withApi` | the endpoint's scope plus RLS | `logAppAudit` on writes and content | the demo firm holds no tokens |
| `GET /api/v1/openapi.json`, `GET /.well-known/lumilex.json` | none | public documentation, no data | n/a | n/a |

### D5. Probes and gates

- **rls-probe:** personas "service account (admin)" and "service account (lawyer)" per probe firm, with real auth users via `createServiceAccount`:
  - the admin one reads A's matters and none of B's;
  - the lawyer one reads none (the control that the role narrows);
  - neither reads `team.monthly_salary`;
  - deactivated reads nothing; an installation set `suspended` reads nothing;
  - `current_person_id()` starts `svc-` and matches no `team` row;
  - new tables are denied to every persona, the owning partner included;
  - `resolve_app_token` and `consume_api_call` give 42501 for API roles;
  - a cookie minted for a service-account auth user gets 401 on `/api/matters` (the `getAuthUserId` refusal).
- **apps-probe (API section, live):**
  - per endpoint, A's key returns A's fixture (control) and gets 404 on B's id;
  - a `matters:read` key on `POST /tasks` gets 403 `scope_missing`;
  - revoked, expired or suspended give 401/403 codes;
  - a key on B's mapped host gets 421;
  - **the same key on `/api/matters` and `/api/task` gets 401**;
  - a cookie-only `/api/v1/matters` gets 401;
  - paging: the cursor walk over 250 seeded rows equals the set, and `limit=201` gets 400;
  - the 601st call in a minute gets 429 with `Retry-After`;
  - `files/{id}/content` for an unreadable row gets 404 with nothing signed;
  - every write has an `audit_log` row with `actor_type 'app'`;
  - **no body or header matches `/eyJ[A-Za-z0-9_-]{10,}\./`**;
  - an admin's internal app is `requested`, and key creation gets 403.
- **storage-probe part 3:** B's key completing an upload whose path names an A object is refused; the control (A's own path) gets 200.
- **route-auth:** teach the scanner `withApi(` as a guard (and teach it to parse `export const GET = withApi(...)` rather than allowlisting). Allowlist `app/api/v1/openapi.json GET` with a reason.
- **`verify:api`.**
- **platform-probe `MUTATIONS`:** `set a firm's API limits` (`firms.settings.apiLimits` via the existing settings PATCH, schema-validated).
- **demo-probe:** refusals for internal app creation and key creation; control: listing keys.

### D6. Guides

- `lawyer.md` (partners) and `admin.md`: "Connecting your own systems": internal apps, access levels, keys shown once, rotation, revocation, the usage chart. Cheatsheet entries cover the key shown once and immediate revocation.
- New `docs/developers/` (not a user guide): `quickstart.md` (against `npm run setup:local`), `authentication.md`, `errors.md`, `paging.md`, `rate-limits.md`, plus the OpenAPI.
- CLAUDE.md: a new "The public API" section (token model, the bearer-is-never-a-session rule, `withApi`, the snapshot rule, the proxy exclusions, service accounts outside `team`).

### D7. Risks

- **A JWT leaks to the app and bypasses scopes.** The session module never serializes it, plus the probe grep.
- **Service accounts surface in people-facing code.** A separate table, plus the `getAuthUserId` refusal.
- **A helper change widens access.** It is a fallthrough only after `team`, and every persona is re-run.
- **A partner-level app.** The role CHECK.
- **GoTrue load.** The sealed cache means a mint happens per principal per cold cache. Each firm instance raises its token-verification rate limit, which is documented in the runbook.
- **Connection budget.** One RPC plus 1–2 PostgREST calls per request; `signStoragePaths` once; per-firm ceilings.
- **The silent 1,000-row cap.** Pages of at most 200 with keyset paging.
- **A forgotten scope.** Typed `withApi` plus `verify:api`. The deferred restrictive gate is noted in followups.

---

## E. Phase 1c: events and signed webhooks

### E1. Goal and exit criteria

- Triggers write an outbox, but only for firms where some active installation consented to that event type.
- Push endpoints per installation, plus a pull feed.
- A per-minute cron fans out per firm, re-checks visibility as the subscriber's principal, signs with Standard Webhooks, retries with backoff, logs deliveries and supports redelivery.
- Exit:
  - Standard Webhooks published vectors pass;
  - rls-probe proves no cross-firm delivery, and that an unreadable record ends `filtered`;
  - cron-probe proves per-firm isolation;
  - `verify:outbound` is green.

### E2. Data model

**`20261202_app_events.sql`** (tenant, deny):

```sql
create table if not exists public.app_events (
  id bigint generated always as identity primary key,
  firm_id uuid not null references public.firms(id) on delete cascade,
  event_id uuid not null default gen_random_uuid() unique,
  type text not null check (length(type) <= 64), resource_type text not null, resource_id text not null,
  matter_id text, changed jsonb not null default '{}', actor_type text not null default 'system',
  occurred_at timestamptz not null default now());
create index if not exists app_events_firm_id on public.app_events (firm_id, id);
create table if not exists public.webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  installation_id uuid not null,
  url text not null check (url ~ '^https://[^/@:]+(/|$)' and length(url) <= 2000),   -- no userinfo, no port
  secret_enc text not null,                       -- sealSecretBag({current, previous?, previousUntil?})
  events text[] not null check (cardinality(events) between 1 and 32),
  active boolean not null default true, disabled_reason text, consecutive_failures int not null default 0,
  last_success_at timestamptz, created_by text not null, created_at timestamptz not null default now(),
  foreign key (firm_id, installation_id) references public.app_installations(firm_id, id));
create unique index if not exists webhook_endpoints_firm_id_id on public.webhook_endpoints (firm_id, id);
create table if not exists public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references public.firms(id) on delete cascade,
  endpoint_id uuid not null, event_row_id bigint not null references public.app_events(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','delivering','succeeded','failed','filtered','dead','blocked_target')),
  attempt int not null default 0, next_attempt_at timestamptz not null default now(),
  last_status_code int, last_error text check (length(last_error) <= 500), last_attempt_at timestamptz, response_ms int,
  unique (endpoint_id, event_row_id),
  foreign key (firm_id, endpoint_id) references public.webhook_endpoints(firm_id, id) on delete cascade);
create index if not exists webhook_deliveries_due on public.webhook_deliveries (firm_id, next_attempt_at) where status in ('pending','failed');
```

Functions, each revoked from `public, anon, authenticated, service_role` unless noted:
- **`emit_app_event(p_firm_id, p_type, p_resource_type, p_resource_id, p_matter_id, p_changed)`** (DEFINER). It returns early when `current_setting('lumilex.skip_events', true) = 'on'`, or when no active installation of that firm has `p_type = any(event_types)`. A firm without subscribers writes nothing.
- **`app_events_enqueue()`**: an AFTER INSERT trigger on `app_events`, inserting one delivery per matching active endpoint of the same firm.
- **`claim_webhook_deliveries(p_firm_id, p_limit)`**: `FOR UPDATE SKIP LOCKED`, marks `delivering`. Granted to service_role.

**`20261202_app_event_triggers.sql`**: DEFINER AFTER triggers (revoked) on:
- `deliverables`: insert; status (`filed` via `deliverable_status_is_finalized()`); `currently_with_ids`;
- `tasks`: insert; assignee; Done;
- `hearings`: insert; date; cancelled;
- `meetings`: insert;
- `matters`: insert, status;
- `clients`: insert;
- `dtr`: insert;
- `invoices`: status to sent;
- **`invoice_payments`**: insert;
- `files`: insert;
- `subject_status`: status.

Each stamps `NEW.firm_id` and computes `changed` from column names (from/to only for status-like enums).

### E3. Code

- **`lib/events/catalog.ts`** (0.3). Its test reads the trigger migration text and asserts the emitted types equal the catalog in both directions.
- **`lib/webhooks/sign.ts`** (pure): `signWebhook(secret, msgId, ts, body)` giving `v1,<base64 HMAC-SHA256>`, one entry per active secret during the 24 h rotation overlap, and `verifyWebhook(headers, body, secrets, now, tolerance=300)`. Tested on the Standard Webhooks spec vectors, which ship in `lib/webhooks/vectors.json` and are shared with `examples/`.
- **`lib/apps/outbound-url.ts`:**
  - Pure `checkOutboundUrl(url, allowedHosts)`: https; port absent or 443; no userinfo; a DNS name, never an IP literal; host equals an allowed host or `endsWith('.' + allowed)`; not the instance's `APP_BASE_URL` host or any `firm_domains` host; length caps.
  - Pure `isPublicAddress(ip)` refuses 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, 224/4, 240/4, ::, ::1, fc00::/7, fe80::/10, v4-mapped, 64:ff9b::/96 and 2002::/16 embedding a private v4.
  - **`safeFetch(url, init, { allowedHosts, maxBytes, timeoutMs })`** uses `node:https.request` with a `lookup` that resolves, rejects non-public addresses, and returns the vetted address (connection pinned, SNI and the Host header kept). No redirects (3xx is a failure), no cookies, `User-Agent: Lumilex-Webhooks/1`, and the body is capped then discarded.
- **`lib/webhooks/backoff.ts`** (pure): 1m, 5m, 30m, 2h, 6h, 12h, 24h, 24h, then `dead`. `shouldDisable(consecutiveFailures, lastSuccessAt, now)` means three days failing or 50 in a row; it notifies the installer and partners.
- **`lib/webhooks/deliver.ts`:** `deliverBatch(firmId, rows)`.
  - Groups by endpoint, then gets the installation's principal client.
  - **Visibility:** per resource type, `select id … in (≤100)` through that client; hidden rows become `filtered`.
  - Re-checks the event's scope against the installation's **current** `granted_scopes` (the installation grant, not a token family; fixes the devex ambiguity).
  - Sends via `safeFetch` with concurrency 5 per firm, inside a 50 s budget.
- **Cron `app/api/cron/app-webhooks/route.ts`** (`* * * * *` in `vercel.json`): `CRON_SECRET`, service role throughout, `forEachActiveFirm`. Firms with no active endpoint return `{ skipped: 'no endpoints' }`. Each firm is claimed 50 at a time. A prune step removes `app_events` older than 30 days, plus `api_usage_minute` and `api_idempotency_keys` per D's retention. **There is no self-POST kick.**
- **Bulk-write rule:** `SET LOCAL lumilex.skip_events = 'on'` beside `skip_activity` (CLAUDE.md Database section).

### E4. Routes

| Method + path | Guard | Check | Audit | Demo |
|---|---|---|---|---|
| `GET /api/v1/event-types` | `withApi` (no scope) | n/a | n/a | n/a |
| `GET/POST /api/v1/webhook-endpoints`, `PATCH/DELETE /api/v1/webhook-endpoints/{id}`, `POST …/{id}/rotate`, `POST …/{id}/test` | `withApi('webhooks:manage')` | own installation; `checkOutboundUrl(url, installation.webhook_hosts)`; events ⊆ `installation.event_types`, and each event's scope ⊆ grant (a 422 names what is missing); secret returned once | `logAppAudit` | n/a |
| `GET /api/v1/webhook-endpoints/{id}/deliveries`, `POST /api/v1/webhook-deliveries/{id}/redeliver` | `withApi('webhooks:manage')` | own | n/a | n/a |
| `GET /api/v1/events?after=` | `withApi` with a per-event scope filter | the pull feed over the same outbox, consented types only, visibility filtered, not older than the installation | n/a | n/a |
| `GET/POST /api/apps/installations/[id]/webhooks`, `…/deliveries` | `getSession` | partner, admin or solo lawyer; a new host means re-consent | `logAudit` | refuse on create |
| `GET /api/cron/app-webhooks` | `CRON_SECRET` | fan-out | n/a | n/a |

### E5. Probes and gates

- **rls-probe:**
  - the three tables are denied to every persona;
  - `emit_app_event`, `app_events_enqueue`, every `app_events_*` trigger function and `claim_webhook_deliveries` give 42501 for API roles;
  - an authed staff `tasks` insert still succeeds and enqueues only for a consenting installation of the **same** firm;
  - with `skip_events` on, there are no rows;
  - a lawyer-role service account's endpoint gets `filtered` for an unseen matter, and the admin-role control succeeds.
- **cron-probe:**
  - Static: the route uses `forEachActiveFirm`.
  - Live: a firm with no endpoints is `skipped`. One firm's endpoint resolving to 127.0.0.1 ends `blocked_target` for that firm only, while the other firm's delivery to the probe receiver succeeds.
- **apps-probe:**
  - create with `https://169.254.169.254/`, `https://10.0.0.1`, `https://[::1]`, `http://…`, `https://u:p@h`, a port 8443 URL, a host outside `webhook_hosts`, or the instance host: each gets 422;
  - a DNS name resolving to a private address ends `blocked_target`;
  - a 302 is not followed;
  - signature verified, and a stale timestamp fails;
  - `invoice.sent` without `invoices:read` is never delivered;
  - firm A's events never reach B.
- **`verify:outbound`.**
- **demo-probe:** UI webhook creation refused.

### E6. Guides

- `admin.md` and `lawyer.md`: "Webhooks for your own systems": delivery log, redeliver, `filtered`, why an endpoint was switched off.
- `common.md`: automatic behaviour — an app is told only about what it may read.
- `docs/developers/webhooks.md` (verification, retries, unordered delivery, dedupe on `webhook-id`) and `events.md` (generated from the catalog).
- CLAUDE.md Database: `skip_events`.

### E7. Risks

- **SSRF and rebinding.** A pinned vetted connection, no redirects, consented hosts.
- **Confused deputy.** Hosts are part of the consent.
- **Existence leaks.** The visibility filter.
- **Replay.** Timestamp plus id plus HMAC, with receiver dedupe.
- **Outbox bloat.** Consent-gated emission plus `skip_events`.
- **Trigger-function grant holes.** Revoked and probed.
- **Slow receivers starving the cron.** Caps and per-firm isolation.

---

## F. Phase 1d: core module interfaces and a proof connected app

### F1. Goal and exit criteria

- `lib/core/*` exposes the system services with the same DTOs and scopes as `/api/v1`. The v1 handlers become one-line adapters.
- **Tasks** is the first built-in adopter: `app/api/task/route.ts` and `/api/v1/tasks*` share `createTask` and `updateTask`.
- `examples/notifier` is built on the public API and webhooks only, and is not deployed.
- Exit:
  - `verify:core-boundary` holds Tasks;
  - an apps-probe parity check passes;
  - the example's verifier test runs in vitest on the shared vectors.

### F2. Data model

None.

### F3. Code

- **`lib/core/context.ts`:**

  ```ts
  export interface CoreContext { firmId: string; db: SupabaseClient /* authed: person's or principal's */; scopes: ReadonlySet<Scope>;
    actor: { kind: 'person'; personId: string } | { kind: 'app'; principalId: string; installationId: string; appId: string; tokenId: string } }
  export function coreContextForSession(session: Session, db: SupabaseClient, appId: string): CoreContext;  // scopes = manifest(uses→read, writes→write)
  export function coreContextForApi(ctx: ApiContext): CoreContext;
  export function requireScope(ctx: CoreContext, scope: Scope): void;  // throws ScopeError → 403
  ```

- **`lib/core/{tasks,matters,clients,subjects,deliverables,calendar,files,time,invoices,people}.ts`:** `list*(ctx, q): Promise<Page<Dto>>`, `get*`, `exists(ctx, type, ids)` (E's visibility check), `createTask`, `updateTask`, `beginUpload` and `completeUpload`. Writes stamp `firm_id: ctx.firmId` and audit by actor kind (`logAudit` or `logAppAudit`).
- **Built-in manifests** gain optional `writes`. Tasks declares `writes: ['tasks']`. `registry.test.ts` asserts that derived scopes cover each manifest's `uses`.
- **Adoption.** `app/api/task/route.ts` POST and PATCH call `lib/core/tasks` with `coreContextForSession(session, authed, 'tasks')`. Responses and validation are unchanged.
- **`scripts/audit-core-boundary.ts`** (`verify:core-boundary`, into `verify`):
  - files of adopted apps (`app/api/task/**`, `app/dashboard/tasks/**`) may not call `.from('tasks')`;
  - `lib/core/**` may not import `@/lib/supabase`;
  - the list only grows.
- **`examples/notifier/`:**
  - Its own `package.json`, no runtime dependencies, Node ≥ 22.
  - Excluded from the root `tsconfig` `include`, eslint and the Vercel build (`.vercelignore`), but its `verify.test.ts` is in the vitest include.
  - `verify:brand` and `verify:person-shaped` read it.
  - `src/server.ts` (`node:http`):
    1. `POST /webhooks` verifies, dedupes `webhook-id` in an LRU, and enforces the 5 minute window;
    2. on `hearing.scheduled`, `hearing.rescheduled` or `deliverable.filed` it calls `GET /api/v1/calendar-items/…` or `/deliverables/{id}`;
    3. it posts one line to a chat Bot API (`CHAT_API_URL`/`CHAT_TOKEN`, Telegram documented as the example).
  - `src/lumilex.ts` is a 60-line typed client (bearer, problem+json, cursor paging). `.env.example`.
  - The README covers the internal-app path on `setup:local` and a tunnel, threat notes (keep the key in a secret manager, rotate, never log payloads), and that this is an outside service, not Telegram back in core.
  - `manifest.json` is written in G's format and becomes G's OAuth demo.

### F4. Routes

`/api/task` is refactored and `/api/v1/tasks*` is rewired. Nothing new.

### F5. Probes and gates

- **apps-probe parity:** a task created via `/api/task` (a session) and via `/api/v1/tasks` (a key) gives identical DTO shapes from `GET /api/v1/tasks/{id}`, with audit `human` and `app` respectively.
- `verify:firm-id` resolves `ctx.db` back to both callers.
- `verify:core-boundary`.

### F6. Guides

- `docs/developers/building-an-app.md` and `examples.md`.
- No user guide (no behaviour change).

### F7. Risks

- **`/api/task` regressions.** Responses unchanged, plus parity.
- **Core drifting to service role.** The boundary ratchet.
- **The example teaching bad habits.** It verifies, dedupes, and keeps keys in env.
- **License.** The example could carry its own permissive `LICENSE` to show apps need not be AGPL. Decided 2026-11-28: it stays AGPL for now.

---

## G. Phase 2a: connected apps (manifest, OAuth 2 + PKCE + `private_key_jwt`, installations, service accounts, delegates, revocation)

### G1. Goal and exit criteria

- A third-party app described by an HTTPS JSON manifest is installed by a partner (or approved from an admin's request) through A's consent and an app-initiated authorization-code flow with mandatory PKCE S256.
- The token endpoint authenticates the client with `private_key_jwt` against keys pinned at consent.
- Tokens act as the installation's service account, or, per person, as a delegate the person granted.
- Widened manifests need re-consent. Uninstall or revocation stops everything at once.
- New key `connected_apps` (manifest `connected-apps`, builtin, not preinstalled) is the operator's entitlement and the partner's install. Manifest-URL installs also need `platform_settings.manifest_url_installs` (born in J, default `true` until a catalog exists; G reads it if present).
- Exit:
  - the apps-probe OAuth matrix is green;
  - a hostile manifest cannot cause a private-address fetch, an unlisted redirect, or a token for another firm;
  - the notifier installs end to end on the local stack.

### G2. Data model

**`20261204_connected_apps.sql`:**
- `app_installations` adds `manifest jsonb`, `manifest_url text check (manifest_url ~ '^https://')`, `manifest_sha256 text`, `client_jwks jsonb`, `redirect_uris text[] not null default '{}'`, `panel_hosts text[] not null default '{}'`, `principal_mode text check (principal_mode in ('service','delegate','both'))`, `pending_manifest jsonb`, `signing_secret_enc text`, `last_manifest_check_at timestamptz`.
- `app_install_requests` adds `manifest jsonb` and `manifest_url text`. **No OAuth parameters are stored.** After approval the app restarts authorization, because the admin's `state` belongs to the admin's browser.
- `api_tokens` uses kind `auth_code` (`meta = { code_challenge, redirect_uri }`, 10 min, single use), `access` (1 h) and `refresh` (30 d, rotating, `family_id`).
- **`oauth_assertion_jtis`** (tenant, deny): `(firm_id, installation_id, jti) primary key, kind text check in ('client','context'), expires_at`, with a composite FK. Pruned by E's cron.
- **`app_user_grants`** are delegate `service_accounts` rows plus their consent rows. No extra table.

### G3. Code

- **`lib/apps/connected-manifest.ts`** (zod `.strict()`, published as `public/schemas/app-manifest.v1.json`):

  ```
  { manifestVersion: 1, id, version (semver), name ≤60, publisher: { name ≤80, url, email },
    description ≤500, homepage, privacyPolicy, support,
    icon: { png_base64 ≤ 48KB, 64..256 px square }        // no SVG, no remote URL
    redirectUris: https[1..5] (exact, no fragment, no wildcard, no IP literal),
    jwks: { keys: OKP Ed25519 JWK with kid [1..3] },
    principal: 'service' | 'delegate' | 'both', serviceRole?: 'lawyer'|'finance'|'admin',
    scopes: [{ scope, why ≤200 }], disclosures: [{ id, to, what, purpose, retention, location }] (≥1 if any read/content scope),
    webhookHosts?: host[], events?: EventType[], panels?: PanelSpec[] (H), actions?: ActionSpec[] (H), agents?: AgentSpec[] (I) }
  ```

  Refines:
  - `id` = reversed manifest host plus a name;
  - redirect, webhook and panel hosts equal the manifest host or a subdomain;
  - none is the instance host or a `firm_domains` host;
  - events ⊆ what the scopes allow;
  - agents imply no write scopes except `proposals:write`;
  - the icon parses as PNG by header.
- **`fetchManifest(url)`:** `safeFetch` with the manifest host as the only allowed host, 64 KB, 5 s, JSON, returning `{ manifest, sha256 }`.
- **`lib/apps/jws.ts`** (`node:crypto`, EdDSA only): `verifyCompactJws(token, jwks, { aud, iss, sub, maxAgeSec: 300 })` rejects any `alg` but `EdDSA` (no `none`, no HS confusion), an unknown `kid`, `exp` in the past, `iat` skew over 60 s, and a missing or over-128-char `jti`. Also `signCompactJws` for H.
- **`lib/oauth/`:**
  - `pkce.ts` (pure; RFC 7636 vectors);
  - `authorize.ts` (exact `redirect_uri` match against the pinned or fetched manifest; requested scopes ⊆ manifest scopes; S256 only);
  - `token.ts`;
  - `revoke.ts` (RFC 7009).
- **Flow:**
  1. `GET /oauth/authorize` is a page, proxy-matched, so a signed-out user goes to `/login` with the query carried.
     - Params: `client_id`, `manifest_url`, `redirect_uri`, `response_type=code`, `scope`, `state`, `code_challenge`, `code_challenge_method=S256`, `grant=install|user`.
     - The firm comes **only from the session**.
     - Checks: `connected_apps` available; app not blocked; manifest-URL installs allowed; `client_id === manifest.id`.
     - Any parameter or redirect mismatch shows an error page and **never redirects**.
     - `grant=install` with no installation runs A's consent (a partner or solo lawyer installs; an admin gets "Ask a partner", which writes a request).
     - With an active installation and unchanged consent, only an installer-eligible person may mint service-account codes.
     - `grant=user` (delegate) lets any active staff consent for themselves, scopes ⊆ the installation's grant.
     - Served with `frame-ancestors 'none'`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. The demo refuses **before any manifest fetch**.
  2. `POST /api/oauth/authorize` (session, `{ consentHash, manifestSha256, params }`): re-runs `decideAppChange` and refuses a changed hash or manifest digest. On install it calls `apply_app_change`, `createServiceAccount(role = manifest.serviceRole)`, seals a fresh `whsec_`, and creates `webhook_endpoints` from the manifest. It mints the code and 303s to `redirect_uri?code&state&iss` (RFC 9207).
  3. `POST /api/oauth/token` (form body, `client_assertion_type=…jwt-bearer`, `client_assertion`):
     - the code is looked up by hash (`// firm-resolution lookup: scoped client follows`);
     - the assertion is verified against the installation's pinned `client_jwks` (`iss = sub = client_id`, `aud` = the absolute token URL), and the jti is inserted into `oauth_assertion_jtis` (a conflict gives `invalid_client`);
     - the verifier is checked;
     - the code is marked used atomically (`update … where used_at is null returning`). **Reuse revokes the family.**
     - Issues `access` and `refresh`.
     - The response includes `installation: { id, api_base }`, and `signing_secret` only on the first exchange after install or rotation.
     - `grant_type=refresh_token` rotates; a spent refresh token revokes the family (`reuse_detected`, audited with the IP).
     - A per-IP and per-client limiter; RFC 6749 errors with `no-store`.
  4. `POST /api/oauth/revoke` (client assertion) always answers 200.
  5. `GET /.well-known/lumilex.json` already exists from D.
- **Manifest refresh cron** `app/api/cron/app-manifests` (daily, `forEachFirmWithFeature('connected_apps')`):
  - unchanged consent: store it (a `jwks` rotation alone is applied and audited);
  - **narrower:** apply (a `narrow` consent row) and shrink token scopes;
  - **wider:** `status 'needs_reconsent'`, `pending_manifest`, notify partners, send `app.reconsent_required`. Tokens keep the old grant, and calls needing a new scope get 403 `scope_not_granted` with `consent_url`;
  - fetch failures: a counter, then notify after 14 days.
- **`teardownInstallation(firmId, id)`** (idempotent, used by A's uninstall for every kind): revoke all tokens, deactivate service accounts and delegates (ban plus session delete), deactivate endpoints, set agents `disabled` (I), best-effort `app.uninstalled`, then `apply_app_change(uninstall)`.
- **The registry merge.** `appsForFirm(firmId)` returns built-ins plus active installations' manifests mapped to `AppManifest`. The Apps page and H read it. Icons are stored at `firmStoragePath(firmId, 'apps/<appId>/icon.png')` and served signed, so viewers' IPs never reach the publisher.

### G4. Routes

| Method + path | Guard | Notes | Demo |
|---|---|---|---|
| `GET /oauth/authorize` (page) | session | as above | refuse before fetch |
| `POST /api/oauth/authorize` | `getSession` → rule | `logAudit` `App installed/requested`, `UserGrant created` | refuse |
| `POST /api/oauth/token` | `verifyClientAssertion` (taught to route-auth as a guard) | `logAppAudit` on issue, refresh and reuse | n/a |
| `POST /api/oauth/revoke` | `verifyClientAssertion` | RFC 7009 | n/a |
| `POST /api/apps/manifest/check` | `getSession` | returns parse errors with pointers (the in-product validator) | refuse (fetch) |
| `GET /api/cron/app-manifests` | `CRON_SECRET` | feature fan-out | n/a |

`proxy.ts` matcher exclusions add `api/oauth`. `/oauth/authorize` stays matched.

### G5. Probes and gates

- **apps-probe OAuth section.** A local fixture app (`node:http`, started by the probe) serves the manifest. Probe-only `allowedHosts` are not needed, because it uses `setup:local` hosts mapped through `*.localtest.me`. If that cannot resolve publicly, the probe runs the fetch half against an in-process fixture via a `PROBE_MODE` dependency injection of `safeFetch`, refused when `NODE_ENV=production`. Checks:
  - a manifest URL resolving to a private address is refused;
  - an id not matching the host is refused;
  - an unlisted or trailing-slash redirect gives the error page with no redirect;
  - `plain` PKCE is refused;
  - a wrong verifier gives `invalid_grant`;
  - code reuse gives `invalid_grant` and the first tokens are revoked;
  - assertions with `alg none`, `HS256`, an unknown kid, a wrong `aud`, expired, or a replayed jti give `invalid_client`;
  - refresh reuse revokes the family;
  - a firm-B session cannot complete A's pending consent;
  - an access token works on `/api/v1/me`, then gets 401 after uninstall;
  - an admin authorize gives a request and no code; after partner approval, a restarted authorize issues tokens;
  - super_user approve is refused;
  - a widened manifest gives `needs_reconsent`: the old scope works and the new one gives `scope_not_granted`;
  - a delegate grant by a lawyer sees exactly that lawyer's matters and nothing once the lawyer is deactivated.
- **rls-probe:** `oauth_assertion_jtis` is denied; a delegate persona follows its person live.
- **cron-probe:** `app-manifests` is a feature fan-out.
- **platform-probe `MUTATIONS`:** the `connected_apps` entitlement row via features PATCH.
- **demo-probe:** authorize refused, with no outbound fetch observed (the fixture server logs no hit).
- **storage-probe:** icon paths are firm-prefixed.

### G6. Guides

- `lawyer.md` (partners) and `admin.md`: installing an outside app; reading publisher host, scopes, recipients and access level; "Not reviewed"; re-consent; uninstall. Cascade to the cheatsheet and deck: an irreversible disclosure.
- `common.md`: "Connect for yourself" (delegate grants) and revoking your own grant.
- `docs/developers/oauth.md` and `manifest.md` (generated reference).

### G7. Risks

- **Consent phishing.** The host shown prominently, no-framing, the hash round trip, and Verified only via J.
- **Open redirect and code theft.** Exact match, S256, single-use codes with family revoke, and `iss`.
- **Client impersonation.** `private_key_jwt`, pinned keys, alg pinning, the jti cache.
- **Token theft.** Short access tokens, rotating refresh tokens, live helpers.
- **SSRF through manifests.** `safeFetch`, and the demo refusal before fetch.
- **Silent scope creep.** The digest diff decides narrow (applied) or wide (re-consent).
- **Cross-firm on the test instance.** The firm comes from the session or the code row only.

---

## H. Phase 2b: UI extension points for connected apps

### H1. Goal and exit criteria

- Manifest `panels` render as sandboxed cross-origin iframes on matter, client, deliverable and subject (corporation, trademark, case) pages.
- `actions` appear in record menus.
- A short-lived **instance-signed** context (EdDSA) is exchanged for a **5-minute, read-only, viewer-bound token restricted to the context record's matter**. Panels never read as the service account.
- Exit:
  - a forged, replayed, expired or cross-installation context is refused;
  - a panel never shows a record its viewer cannot open;
  - CSP admits only installed panel origins.

### H2. Data model

None. `panel_hosts` (G) is part of the consent document. A new placement on a new record type is a widening.

New env `APP_SIGNING_KEY` (Ed25519 PKCS8, base64), with `APP_SIGNING_KEY_PREVIOUS` optional for rotation. Both are optional at boot. `connected_apps`' platform predicate requires `APP_SIGNING_KEY` and otherwise reports `platform_unconfigured`. They are per instance, like `INTEGRATION_CREDS_KEY`.

### H3. Code

- **Manifest:**
  - `PanelSpec { id, location: 'matter'|'client'|'deliverable'|'subject:corporation'|'subject:trademark'|'subject:case', title ≤40, url, height 120..1200 }`
  - `ActionSpec { id, location, label ≤40, url }`
  - A placement requires its read scope.
- **`lib/apps/context-token.ts`:** `mintContextToken({ firmId, installation, viewerPersonId, record, purpose })`, an EdDSA JWS:
  - `iss` = instance origin, `aud` = app id;
  - `sub` = `HMAC(INTEGRATION_CREDS_KEY-derived, installationId + personId)`, a pseudonym stable per installation;
  - `rec`, `purpose`, `jti`, `iat`, `exp = iat + 300`.

  It takes an **already-loaded row** (read through the viewer's authed client), so it cannot be minted for an unread record.
- **`GET /.well-known/lumilex/jwks.json`** returns the current and previous public keys. Apps can verify but never forge.
- **Token exchange** (RFC 8693) at `/api/oauth/token`, `grant_type=urn:ietf:params:oauth:grant-type:token-exchange`, `subject_token=<context>`, with the client assertion:
  - verify the context (`aud` = this client, unexpired, jti inserted with kind `context`);
  - get or create the viewer's **delegate** under the installation (bounded by staff count, reused);
  - issue an `access` token with scopes = the read subset of the grant and `meta.record_scope = { matter_id }`.
  - `withApi` refuses any request outside that matter for such tokens; Postgres still applies the viewer's own RLS.
- **`components/apps/AppPanel.tsx`** (client):
  - `<iframe src={url} sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" allow="">`. `allow-same-origin` is safe only because render-time code re-asserts the origin is not the instance's.
  - Handshake: it accepts `lumilex:ready` only when `event.source === iframe.contentWindow && event.origin === panelOrigin`, fetches `POST /api/apps/installations/[id]/context`, then posts `{ type: 'lumilex:context', token }` to that exact origin.
  - It honours `lumilex:resize` (clamped) and `lumilex:toast`. There is no top navigation.
  - Fixed chrome names the app and "From <host>". The pure helper `acceptMessage(event, iframe, origin)` is tested.
- **Actions:** the menu entry "<label> · <app>". On click the server mints a context (`purpose: 'action'`) and the client submits a hidden `POST` form to `action.url` with `target=_blank`, `rel="noopener noreferrer"`. The token is never in a URL.
- **`public/sdk/lumilex-panel.js`** (under 2 KB): `ready()`, `resize()`, `toast()`.
- **CSP:** `proxy.ts` sets `frame-src 'self' <origins>` on record-detail paths only, from one indexed read of the firm's active `panel_hosts`. Other pages keep `frame-src 'self'`. All staff pages get `frame-ancestors 'self'`.

### H4. Routes

- `POST /api/apps/installations/[id]/context`: `getSession`. Body `{ location, recordType, recordId, panelOrActionId }`. The installation must be active, the panel or action in the manifest, and the record readable (authed read, else 404). Audit only for actions (`AppAction invoked`). The demo has no connected installs.
- Exchange inside `/api/oauth/token`.
- `GET /.well-known/lumilex/jwks.json`: public by design.

### H5. Probes and gates

- **apps-probe:**
  - a context for matter M1, exchanged, reading M2 gets 403;
  - a context reused gets `invalid_grant`;
  - a context presented with app B's assertion gets `invalid_client`;
  - a viewer without M1 gets 404 from `/context`, and no token is minted;
  - an exchanged token writing gets 403;
  - a context re-signed with a wrong key gets 401;
  - after uninstall there is no iframe;
  - the matter page CSP lists exactly the installed panel origins.
- **Unit:** `context-token.test.ts` (expiry, `aud`, a pseudonym stable per installation and different across installations) and `acceptMessage`.

### H6. Guides

- `common.md`: app panels and actions; "From <host>" means outside software; an app sees which record you open and only what you can see.
- `docs/developers/panels.md`.
- Recapture the matter page if it is in `capture/manifest.md`.

### H7. Risks

- **Confused deputy.** Viewer-bound, matter-restricted, read-only exchanged tokens.
- **Forgery.** An instance key the apps never hold.
- **Token leakage.** `postMessage` to an exact origin, and form POST.
- **Clickjacking and spoofing.** Sandbox, fixed chrome, no top navigation, `frame-ancestors`.
- **Cross-firm correlation.** A pseudonymous `sub`.

---

## I. Phase 2c: agent apps and the Suggestions screen

### I1. Goal and exit criteria

- A connected manifest's `agents` register on install, capped at `propose`.
- Suggestions arrive via `POST /api/v1/proposals` through `withAgentRun` and `fileProposal`.
- People decide on **`/dashboard/suggestions`**. Accept runs as the deciding person through `lib/core` on their authed client.
- Exit:
  - staff cannot insert or confirm proposals through PostgREST;
  - a disabled agent gets 403;
  - `fileProposal` is the only insert;
  - an approval never exceeds what the approver could do directly.

### I2. Data model

**`20261206_agent_apps.sql`:**
- **Drop `agent_proposals_matter_write`.** `agent_proposals_matter_select` stays. No authed write policy is added.
- `agent_proposals` adds `installation_id uuid`, `payload jsonb not null default '{}'`, `evidence jsonb not null default '[]'`, `expires_at timestamptz`, `dedupe_key text`, and a composite FK `(firm_id, installation_id)`. Unique `(firm_id, installation_id, dedupe_key) where dedupe_key is not null`.
  - `email_proposals_kind_check` becomes `kind in ('deadline_chain','file_entry','task')`.
  - `source` gets value `'app'` for app rows.
- `agent_runs_trigger_check` gains `'api'`.
- **`agents`** (global, unchanged schema): one row per *(app id, agent key)*, id `app:<appId>:<agentKey>`, name and description from the manifest (public data, no firm, no installation), `autonomy 'propose'` as the platform ceiling.
  - Upserted on first install through `lib/platform/firms.ts`'s global-write group (`upsertAppAgent`), with allowlist reason "manifest-derived, firm-free".
  - **Required** because `agent_runs.agent_id` is `NOT NULL` with an FK to `agents(id)`.
- **`installation_agents`** (tenant, deny): `firm_id, installation_id, agent_id text references agents(id), autonomy text not null check (autonomy in ('read_only','propose','disabled'))` (no `auto` value, by CHECK), `supervisor_person_id`, `changed_by`, `changed_at`, primary key `(firm_id, installation_id, agent_id)`, composite FK.

### I3. Code

- **`lib/agents/registry.ts`:** `getAgent(agentId, { firmId, installationId })`. Effective autonomy = the minimum of `agents.autonomy` and `installation_agents.autonomy`. Missing from either, or an inactive installation, means disabled. `AGENT_IDS` stays the built-in list.
- **`lib/agents/proposals.ts`:**
  - `ProposalKind` gains `task` (`{ matterId, payload: { name, dueDate?, assigneeIds? } }`).
  - `deadline_chain` is reused (`rule_set_id` and `trigger_date` satisfy the existing CHECK).
  - Payloads are validated with the same zod as `lib/core` at filing and again at accept.
  - `fileProposal` stays the only insert, on the scoped service client, refusing unless the tier is `propose`.
- **`lib/agents/run.ts`:** `withAgentRun(agentId, { trigger: 'api', triggeredBy: installationId, input }, fn)`, with no change to its contract.
- **Executors** `lib/agents/executors/{task,deadline-chain}.ts`: `execute(coreCtx /* approver's */, proposal, edits)` → `lib/core/tasks.createTask` or `createDeadlineChain(firmId, …)` on the approver's authed client.

### I4. Routes

| Method + path | Guard | Check | Audit | Demo |
|---|---|---|---|---|
| `POST /api/v1/proposals` | `withApi('proposals:write')` | the agent belongs to the caller's installation; effective autonomy `propose` (else 403 `agent_not_permitted`); the matter is readable by the principal (else 404, so the endpoint cannot probe ids); 200/day per installation via `consume_api_call`; dedupe key | `logAgentAudit` (actor agent, `agentRunId`, `onBehalfOf` null) | n/a |
| `GET /api/v1/proposals?status=` | `withApi('proposals:write')` | own installation's | n/a | n/a |
| `GET /api/agent-proposals` | `getSession` | authed read (RLS `has_matter_access`) | n/a | allowed |
| `POST /api/agent-proposals/[id]/accept` | `getSession` | authed read of the row (else 404); pending and unexpired; re-validate; execute as the approver (their RLS and role decide); then `update … set status='confirmed' where id=… and status='pending'` on `getServiceDbForFirm` (no double accept); `{ edits? }` | `logAudit` (human) naming the app and agent; `proposal.decided` to the filer | allowed |
| `POST /api/agent-proposals/[id]/dismiss` | `getSession` | same read; `{ reason }` from `lib/agents/dismissal.ts` | `logAudit` | allowed |
| `PATCH /api/apps/installations/[id]/agents/[agentId]` | `getSession` | partner, admin or solo lawyer; `{ autonomy: 'read_only'\|'propose'\|'disabled' }` | `logAudit` | allowed |

**UI.** `app/dashboard/suggestions/page.tsx` (`ROUTE_ACCESS` OFFICE; a sidebar entry with a pending count for lawyers and partners; announced in "New for you"; owned by the `connected-apps` manifest).
- Cards grouped by matter show app and agent with a "Suggested by an outside app" label, reasoning and confidence as text, evidence links, and a preview of exactly what Accept creates.
- Accept, Edit and accept (reusing `AddTaskModal` and the chain editor), Dismiss.
- Optimistic list state.

### I5. Probes and gates

- **rls-probe:**
  - a staff JWT `insert into agent_proposals` gets 42501;
  - `update` gets 0 rows;
  - the portal reads none;
  - `installation_agents` is denied;
  - `autonomy = 'auto'` gets 23514.
- **apps-probe:**
  - an unregistered or disabled agent gets 403;
  - an unreadable matter gets 404 with nothing inserted;
  - an invalid payload gets 400;
  - the 201st in a day gets 429;
  - a lawyer without the matter cannot see or accept (404);
  - accepting a task the approver could not create directly fails the same way and stays pending;
  - a double accept executes once;
  - one `agent_runs` row per filing;
  - audit `agent` for filing and `human` for the decision;
  - a manifest declaring agents plus `tasks:write` is refused at authorize.

### I6. Guides

- `lawyer.md`: "Suggestions from apps": apps suggest and you decide; accepting acts as you; switching an app's suggestions off. Cascade to the cheatsheet and deck: a new top task with an irreversible action.
- `admin.md`: the kill switch.
- `docs/developers/agents.md`.
- CLAUDE.md "Agents": app agents are registered; the review surface exists; `agent_proposals` has no authed write.

### I7. Risks

- **An agent mutating directly.** No write scopes; `fileProposal` refuses; CHECK caps autonomy.
- **Escalation through the approver.** Execution runs under the approver's own RLS.
- **Spam and probing.** Daily cap, dedupe, the readability precondition.
- **Prompt-injection text.** Rendered as text, attributed.
- **Global leakage.** Global rows hold only manifest data. Firm state is tenant.

---

## J. Phase 3: the catalog

### J1. Goal and exit criteria

- A signed catalog JSON lists connected apps and content packs, with publishers and a Verified mark.
- The operator configures trusted catalogs (URL plus pinned Ed25519 keys, several allowed), whether manifest-URL installs are allowed, and auto-suspension of revoked apps.
- Firms install from the catalog through G's flow, with the manifest digest pinned to the reviewed one. A revocation suspends installs on the next sync.
- `lumilex.co/apps` lives in `~/Dev/lumilex-site`. Payments are out of scope.
- Exit:
  - a tampered, older-sequence or expired catalog is refused;
  - a digest mismatch is refused;
  - a revoked entry suspends an install and its token gets 403 `app_suspended`;
  - an instance with no catalog still works.

### J2. Data model

**`20261208_app_catalogs.sql`** (global, deny, in `GLOBAL_TABLES`):

```sql
create table if not exists public.platform_catalogs (
  id uuid primary key default gen_random_uuid(), name text not null,
  url text not null unique check (url ~ '^https://'), public_keys jsonb not null,   -- [{kid, ed25519_spki_b64}]
  enabled boolean not null default true, last_sequence bigint not null default 0,
  added_by uuid not null, added_at timestamptz not null default now());
create table if not exists public.platform_catalog_cache (
  catalog_id uuid primary key references public.platform_catalogs(id) on delete cascade,
  body jsonb not null, sha256 text not null, sequence bigint not null, expires_at timestamptz not null,
  fetched_at timestamptz not null, verified_kid text not null);
create table if not exists public.platform_settings (
  id boolean primary key default true check (id),
  manifest_url_installs boolean not null default true,
  auto_suspend_revoked boolean not null default true,
  changed_by uuid, changed_at timestamptz not null default now());
insert into public.platform_settings (id) values (true) on conflict do nothing;
```

- `app_installations` adds `catalog_id uuid` and `verified jsonb` (a snapshot at install).
- `platform_app_policy` adds `revoked_versions text[] not null default '{}'`.

### J3. Code

- **Format** (`lib/apps/catalog.ts`, zod strict; `public/schemas/catalog.v1.json`):

  ```json
  { "format": "lumilex.catalog/1", "issued_at": "…", "expires_at": "…", "sequence": 42,
    "publishers": [{ "id": "acme", "name": "Acme", "verified_domain": "acme.example", "security_contact": "…" }],
    "apps": [{ "id": "example.acme.hearing-notifier", "kind": "connected", "publisher": "acme",
               "name": "…", "summary": "…", "categories": ["integrations"],
               "versions": [{ "version": "1.2.0", "manifest_url": "https://acme.example/…", "sha256": "…" }],
               "verified": { "by": "Lumilex", "on": "…", "expires": "…", "review": "security-review-v1", "manifest_sha256": "…" } },
             { "id": "example.lawyer.nlrc-2026", "kind": "content",
               "content": { "format": "lumilex.rule-set/1", "url": "…", "sha256": "…" } }],
    "revoked": [{ "app": "…", "versions": ["1.1.0"], "reason": "…", "on": "…" }] }
  ```

  It is served with `catalog.json.sig`: `{ kid, sig }`, Ed25519 over the exact bytes.
- **`lib/apps/catalog-verify.ts`** (pure): `verifyCatalog(bytes, sig, keys, { lastSequence, now })` refuses a bad signature, an unknown kid, `sequence ≤ lastSequence` (rollback), and `expires_at` past or more than 14 days out (freeze). Tests cover each with a generated keypair. Pure `verifiedMark({ entry, publisher, fetchedSha })` is true only when the reviewed `manifest_sha256` equals the fetched digest and the publisher's domain is verified.
- **Global reads and writes.** `lib/apps/catalog-store.ts` reads (global, allowlisted). Writes go in `lib/platform/firms.ts`: `addCatalog`, `removeCatalog`, `setCatalogEnabled`, `setPlatformSettings`. `refreshCatalogs()` runs `safeFetch` (the catalog host only, 2 MB), verifies, caches, and fills `revoked_versions`.
- **Install from the catalog.** `/dashboard/apps/catalog` lists cached entries minus installed ones, filtered by block. The detail shows Verified (what was reviewed, when, expiry) or "Not reviewed".
  - Connected: redirect to the app's install URL, then G's flow, plus `sha256(fetched manifest) === entry.version.sha256`, else `manifest_mismatch`.
  - Content packs: consent ("Adds 4 deadline rule sets from <publisher>, checked by <names> against <source>"), then `lib/content/importers/rule-sets.ts` (`source 'content'`, `publisher` set), then `apply_app_change` (`kind 'content'`).
  - With `manifest_url_installs = false`, manifest-URL authorize gets 403 `manifest_url_installs_disabled`.
- **Cron `app/api/cron/app-catalog`** (daily, `CRON_SECRET`): refresh the global catalogs once, then `forEachFirmWithFeature('connected_apps', applyCatalogState)`.
  - A revoked version with `auto_suspend_revoked` means: `status 'suspended'`, tokens refuse with `app_suspended`, `app.suspended` sent, partners notified.
  - Audit: `actor_type 'system'`, `performed_by 'catalog:<catalog id>'`, action `suspended_by_catalog`.
  - A digest change clears `verified` (display only).
- **`/platform/apps`** (from A) gains a Catalogs section (add by URL plus key; "Use the Lumilex catalog" pre-fills from `lib/platform/known-catalogs.ts`, a platform constant, not per firm) and the settings toggles.
- **Catalog repository** (new, public, e.g. `dfrdn/lumilex-apps`):
  - `listings/<id>.json`, `publishers/<id>.json`.
  - Publishers are GitHub identities, with domain proof via `https://<domain>/.well-known/lumilex-publisher.json` (`{ "github": "acme" }`) or a DNS TXT `lumilex-publisher=<token>`. **The app id prefix must equal the reversed verified domain.**
  - CI: fetch each manifest and pin its sha256, run `parseConnectedManifest` (the schema JSON copied in), check reachable privacy and support URLs, require a `why` per scope and a disclosure for any recipient, and run `content:check` on content packs.
  - **Verified** is granted by maintainers against `docs/review-checklist.md`:
    - least-privilege scopes;
    - disclosures match the traffic observed in a test install;
    - hosts owned by the publisher;
    - webhook signatures verified;
    - token storage described;
    - data deletion on `app.uninstalled`;
    - a security contact.

    It expires after 12 months.
  - On merge, Actions builds `catalog.json` (with `sequence` incremented) and signs it with a key held as an Actions secret. Rotation adds a kid to instances before use.
- **`~/Dev/lumilex-site`** (Next.js app router, static):
  - `app/apps/page.tsx` (directory, category and Verified filters);
  - `app/apps/[id]/page.tsx` (scopes with each `why`, disclosures with location, using **the same consent wording** as the instance via the schema; Verified details; "Install on your Lumilex", a field for the firm's address kept only in `localStorage`, which navigates to `https://<host>/dashboard/apps/catalog/<id>`);
  - `app/apps/publishers/[id]`, `app/apps/submit`, `app/apps/review`;
  - `app/developers/*` (quickstart, manifest, API with OpenAPI rendered from the latest release, events, webhooks, panels, agents, content);
  - `app/trust/` gets "What Verified means";
  - sitemap entries;
  - the build reads the signed catalog and **fails if the signature does not verify**;
  - the site never receives firm data.

### J4. Routes

| Method + path | Guard | Notes | Audit | Demo |
|---|---|---|---|---|
| `GET /api/apps/catalog` | `getSession` | cached, verified listings minus installed | none | allowed |
| `POST /api/apps/catalog/[appId]/install` | `getSession` → rule | connected: returns the redirect; content: `{ consentHash }` then import | `logAudit` + consent row | content allowed (firm rows); connected refused |
| `POST/DELETE /api/platform/catalogs`, `PATCH /api/platform/catalogs/[id]`, `PATCH /api/platform/settings` | `requireOperator()` | the key parses as Ed25519 SPKI; https | `logOperatorAuditAcrossFirms(allFirmIds())` | n/a |
| `GET /api/cron/app-catalog` | `CRON_SECRET` | fan-out | `system` audit on suspend | n/a |

### J5. Probes and gates

- **platform-probe `MUTATIONS`:** `add a catalog`, `disable a catalog`, `remove a catalog`, `turn off manifest-URL installs`, `turn off auto-suspend`. Deny bodies would have worked, followed by "nothing changed". A firm `super_user` is refused.
- **apps-probe:**
  - a flipped byte in the fixture catalog is refused and the cache unchanged;
  - an older sequence and an expired catalog are refused;
  - a sha mismatch gives `manifest_mismatch`;
  - a revoked version suspends on sync, after which the token gets `app_suspended`;
  - with URL installs off, authorize gets 403; the control (on) gets 200;
  - a content pack install creates firm rule sets and refuses to overwrite a firm-owned id.
- **rls-probe:** the three global tables are denied to every persona.
- **cron-probe:** `app-catalog` is a feature fan-out, with live isolation.
- **demo-probe:** content install allowed (control); connected install from the catalog refused.
- **verify:brand / person-shaped:** fixtures use `.example` hosts.

### J6. Guides

- `lawyer.md` and `admin.md`: finding apps; what Verified means and does not; suspension. Cheatsheet and deck cascade.
- `docs/self-hosting.md`: trusting a catalog, pinning keys, running your own or none, turning off URL installs.
- Site copy and the publisher guide in the site and catalog repositories.

### J7. Risks

- **Catalog compromise or rollback.** Pinned multi-kid keys, sequence, expiry, digest-pinned manifests.
- **Bait and switch.** The digest pin clears Verified, and wider grants need re-consent.
- **Publisher impersonation.** Domain proof plus the id-prefix rule.
- **Dependence on our servers.** Catalogs are optional; installs keep working while discovery and revocation pause, and the cron reports the failure.
- **Instance-wide blast radius.** The operator block, auto-suspend, the roster; installs stay per firm.

---

## K. Follow-ups: the calendar feed credential, resuming a suspended app, Tasks reads through core

The in-repository open items left by A–J that touch a credential, a dead end, or the boundary F started. Written 2026-11-30 from `docs/multitenancy-followups.md`.

### K1. Goal and exit criteria

- `calendar_feed_tokens` holds no usable token: a sha256 for lookup and a sealed copy for display. Every existing feed URL keeps working.
- An operator can resume a suspended connected app once no trusted catalog revokes its version, from `/platform`, audited into the firm. Nothing else resumes one.
- The Tasks pages read through `lib/core/tasks`, and `verify:core-boundary` holds `app/dashboard/tasks/**` and `components/detail/TaskDetail.tsx`.
- The docs stop saying what is no longer true.
- Exit: rls-probe shows no API role and no persona reads either token column, and a stored feed URL still answers after the migration; platform-probe's `MUTATIONS` has the resume row with a deny body that would have worked; apps-probe's catalog half resumes after the revocation is lifted and is refused while it stands; `verify:core-boundary` covers the Tasks pages.

### K2. Data model

- **`calendar_feed_tokens`:** add `token_hash text` (hex sha256, unique) and `token_sealed text` (`sealSecretBag({ token })`, lib/firm/secrets.ts). Backfill `token_hash` in SQL (`encode(sha256(convert_to(token, 'UTF8')), 'hex')`). `token_sealed` cannot be filled in SQL (the key is not in the database): leave it null, and fill it lazily the first time `GET /api/me/calendar-feed` reads a row that still has `token`. Then null `token`. Drop the plaintext column only in a later migration once every instance has run the lazy fill; until then a CHECK that `token is null or token_sealed is null`, and the feed route looks up by hash only.
- No other schema. `unsuspend` is already an `app_consents` action.

### K3. Code

- **Calendar feed (`lib/calendar/feed.ts`, `app/api/me/calendar-feed`, `app/api/calendar/[token]`):** mint returns the raw token once and stores hash and sealed copy; resolve hashes the incoming token (still the firm-resolution lookup with its marker comment); GET opens the sealed copy to show the URL; rotation replaces both. A failed open (wrong `INTEGRATION_CREDS_KEY`) shows "rotate to get a new link", never a 500. The URL format and every existing link are unchanged.
- **Resume (`lib/apps/catalog-apply.ts` or `lib/platform/firm-detail.ts`, an operator route under `/api/platform/firms/[id]/apps/[installationId]/resume`):** refuses unless the installation is `suspended`, its app is not `blocked`, and no trusted catalog's last good copy revokes its version (`isListingRevoked`). On yes: `status = 'active'`, `suspended_reason = null`, an `unsuspend` consent row (actor_type `operator`), `logOperatorAudit` into that firm, a notification to the firm's partners, and no grant change (the pinned manifest and scopes are as they were). The `/platform/firms/[id]` page lists suspended installations with the reason and a Resume button that says why it is refused when it is.
- **Tasks pages:** `app/dashboard/tasks/page.tsx`, `components/detail/TaskDetail.tsx` and the `tasks` branch of `/api/entity-detail` read through `listTasks` / `getTask` with `coreContextForSession`. A person's view must not shrink: tasks assigned to them on a matter outside their team are listed today (the assignee rule F kept for writes); keep them through the same narrow `assigneeDb` injection F used, never by giving core a service client. Shapes the components consume stay the same; map in the page if the DTO differs. Add the files to the adopted list in `lib/core/boundary.ts`.
- **Docs:** `docs/self-hosting.md`'s job table gains `app-webhooks` and `app-manifests`; the follow-ups' "Lifecycle events: two of four" and "Nothing unsuspends" lines are corrected; the calendar-feed and Tasks lines are closed; CLAUDE.md's calendar-feed section says the token is hashed and sealed.

### K4. Routes

- `POST /api/platform/firms/[id]/apps/[installationId]/resume` (`requireOperator`).
- `/api/me/calendar-feed` and `/api/calendar/[token]` change internally only.

### K5. Probes and gates

- **rls-probe:** the seeded feed row carries hash and sealed copy; no persona reads `token_hash` or `token_sealed`; a row migrated from a plaintext token resolves by hash.
- **platform-probe:** the resume row in `MUTATIONS` (anon, a firm super_user and a deactivated operator refused with a body that would have worked; nothing changed), plus the control.
- **apps-probe (catalog half):** resume refused while revoked (403, still suspended), allowed after the revocation is lifted, and the app's token works again.
- **Tasks:** the existing Tasks parity checks stay green; add one that an assignee off the matter's team still sees the task on `/dashboard/tasks`.

### K6. Guides

- Admin guide: Settings → calendar feed wording if it changes; nothing else is user-facing for staff. The operator's resume lives in `docs/self-hosting.md`.

### K7. Risks

- **A feed URL that stops working.** Hash lookup must match exactly what was stored; the probe checks a migrated row.
- **A resumed app that should not run.** The refusal reads the same revocation rule the cron applies.
- **The Tasks list shrinking.** The assignee case is probed.

---

## L. Follow-ups: tasks with no matter, limits that hold across processes, the suggestion ceiling per firm

Written 2026-12-04 from the open items K left. The maintainer decided on 2026-12-01 who reads which task: partners (and the roles `has_matter_access` admits to every matter) read every task; a lawyer reads the tasks on matters whose team they are on, plus any task assigned to them.

### L1. Goal and exit criteria

- A task with no matter is read by the roles that read every matter, as a task on a matter is. A lawyer still reads one only when it is assigned to them (through the Tasks app, as in K).
- The per-installation limits on the OAuth token endpoint, the manifest validator and the panel context route hold across processes and instances, through one database ledger. The per-IP limit before the firm is known stays per process and says so.
- The suggestions ceiling (200 a day per installation) is a per-firm setting edited on `/platform`, read by the trigger.
- Exit: rls-probe shows a partner, an admin and a finance user read a task with no matter and a lawyer does not, and no write policy widened; apps-probe shows the shared limit refusing across two processes (or two parallel clients) with 429 and `RateLimit-*`/`Retry-After`; platform-probe's `MUTATIONS` has the ceiling edit; the agents half shows a firm's lower ceiling refusing the next filing with 429.

### L2. Data model

- **`tasks_matter_select`** gains one arm: `matter_id is null and public."current_role"() in ('partner','admin','super_user','finance','chief_liaison_officer','liaison_officer')`, keeping the `firm_id = current_firm_id()` conjunct. The role list is `has_matter_access`'s, read from its definition, not retyped from memory. `tasks_matter_write` is unchanged.
- **`rate_limit_ledger`** (tenant): `(firm_id, bucket text, window_start timestamptz, hits int)`, primary key `(firm_id, bucket, window_start)`, RLS on with no policy, nothing granted to anon or authenticated. **`consume_rate_limit(p_firm_id uuid, p_bucket text, p_limit int, p_window_seconds int) returns table (allowed boolean, remaining int, reset_at timestamptz)`**: security invoker, service_role only, one upsert that increments and returns, no read-then-write race; a refusal is a normal row (`allowed = false`), never an exception. Pruned by the webhooks cron's `pruneAppTables` after a day.
- **The ceiling:** `firms.settings.agents.proposalsPerDay` (integer 1–5000, absent = 200). `agent_proposals_daily_cap()` reads it from the firm row of the inserted proposal instead of its trigger argument; the argument stays as the default.

### L3. Code

- `lib/rate-limit-shared.ts`: `consumeSharedLimit(firmId, bucket, { limit, windowSeconds })` over the RPC, returning the same shape as `checkRateLimit`, and failing **closed** with a logged error when the RPC errors (a limit that fails open on a database blip is no limit). Callers: the token endpoint's per-installation limit (`oauth-token:client:<installationId>`), the manifest validator (`manifest-check:<personId>`, per firm), and the context route (`app-context:<installationId>` per installation, in addition to the per-person one). Per-IP limits before a firm is known stay on `checkRateLimit`.
- `/platform/firms/[id]`: an "Assistants' suggestions" setting with the ceiling, validated by the schema the loader uses, audited with `logOperatorAudit`, in the `firm-detail.ts` write path.
- Docs: CLAUDE.md (the task read rule, the ledger, the ceiling), follow-ups (close the three items, keep the per-IP note), the admin guide line for the ceiling on `/platform` is operator-facing — put it in `docs/self-hosting.md`.

### L4. Probes and gates

- rls-probe: the matterless task read by partner, admin, finance; not by a lawyer, a portal client or a lawyer-level service account; `rate_limit_ledger` and `consume_rate_limit` closed to every API role.
- apps-probe: two concurrent clients against the token endpoint (or the context route) share one budget; the 429 carries `Retry-After`.
- platform-probe: the ceiling in `MUTATIONS` with a deny body that would have worked, and nothing changed.
- agents half: a firm with `proposalsPerDay: 2` gets 201, 201, then 429; another firm is unaffected.

### L5. Risks

- **A limit that blocks real traffic.** The ledger fails closed; the probe's control proves the allowed path.
- **A widened task read.** Only `matter_id is null`, only the roles that already read every matter.

---

## Stack, migrations, crons and decisions

| PR | Migrations (each with a `migration-versions.json` entry, applied to the test project in the same turn) | New crons |
|---|---|---|
| A | `20261128_app_installations.sql`, `20261128_platform_app_policy.sql`, `20261128_audit_actor_app.sql` | n/a |
| B | `20261129_practice_area_apps.sql` | n/a |
| C | `20261130_rule_sets_per_firm.sql` | n/a |
| D | `20261201_service_accounts.sql`, `20261201_api_tokens.sql`, `20261201_api_usage.sql` | n/a |
| E | `20261202_app_events.sql`, `20261202_app_event_triggers.sql` | `app-webhooks` (every minute) |
| F | none | n/a |
| G | `20261204_connected_apps.sql` | `app-manifests` (daily) |
| H | none (env `APP_SIGNING_KEY`) | n/a |
| I | `20261206_agent_apps.sql` | n/a |
| J | `20261208_app_catalogs.sql` | `app-catalog` (daily) |

Thirteen crons become sixteen, each fanning out per firm, and CLAUDE.md "Deploy" is updated. A per-minute cron needs a Vercel plan that allows it; that is flagged for the per-firm projects. Each PR updates CLAUDE.md in the same PR: "Apps and installs", "The public API", "Events and webhooks", "Connected apps", plus amendments to "Per-firm features", "Agents", "Database", "The Library and Search" and "Provisioning".

**Follow-ups recorded in `docs/multitenancy-followups.md`:**
- the RESTRICTIVE per-table scope gate, with its invoker-trigger proof;
- hashing `calendar_feed_tokens`;
- raising GoTrue rate limits per firm instance;
- reassigning the unattributed rule sets.

**Decisions, confirmed by the maintainer on 2026-11-29:**
1. A removes the operator's ability to switch a firm's feature on. This follows the decided rule and is the one place "no behaviour change" bends.
2. Solo practice means "no active partner", per the decided rule, with a notification and a `/platform` issue as mitigation. The stricter "exactly one active lawyer" variant is available if preferred.
3. `gate: 'call'` disclosures let practice areas be preinstalled while their client-report email waits for a partner. The alternative is not preinstalling Corporate Secretary or Trademarks for new firms.
4. C makes `rule_sets` and `rule_deadlines` tenant tables, closing the cross-firm write in `rule_sets_admin_write`.
5. Principals are a separate `service_accounts` table with real GoTrue sessions minted server-side and cached sealed, capped below partner. No JWT signing key lives in the app.
6. The agent review screen is "Suggestions", because `/api/proposals` and "Proposals" are engagement proposals.
7. No demo developer sandbox. Developers use `npm run setup:local`, and the demo refuses keys, webhooks and connected installs.
8. The examples license is a copyright-holder choice. Decided: `examples/` stays AGPL-3.0 for now.

Key repository references:
- `/Users/pords/Dev/lumilex/.claude/worktrees/agent-ad03ac92470e6acaa/lib/apps/registry.ts`
- `…/lib/apps/manifest.ts`
- `…/lib/firm/features.ts`
- `…/lib/nav/guard.ts`
- `…/app/api/auth/demo/route.ts`
- `…/supabase/migrations/20260823_rls_firm_conjunct_sweep.sql`
- `…/supabase/migrations/00000000000001_baseline.sql` (`rule_sets_admin_write`, `agent_runs`, `audit_log`)
- `…/lib/provisioning/provision.ts` (`ensureIntegrations`)
- `…/scripts/platform-probe.ts`, `…/scripts/rls-probe.ts`, `…/scripts/cron-probe.ts`
