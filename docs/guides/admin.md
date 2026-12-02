# Lumilex for Admin

This guide is for the `admin` role — the records managers, secretaries, and paralegals who keep the firm's data clean, finalize documents, and manage accounts. Shared basics are in [The Basics](common.md). Your home is the **Admin area** (`/admin`).

Two access notes up front:

- **Finance shares the Admin area.** The database tables, Team Dashboard, calendar, reports, **Firm settings** and audit log described here are available to the finance role too. The admin-only pages (Finalize, Signatures, Integrations, Dropdown Options, SLA Rules, Liaison Command, Portal Users) send finance to its own home, the Finance area, and Firm settings shows finance only the entries it may open.
- **`super_user`** is a developer escape hatch that passes every role check. The only screen exclusive to it is **User Management** — covered below because admins work with the people who use it.

## Contents

- [Your area at a glance](#your-area-at-a-glance)
- [The database tables](#the-database-tables)
- [Finalizing deliverables](#finalizing-deliverables)
- [Prospects and parties](#prospects-and-parties)
- [Portal users](#portal-users)
- [Signatures](#signatures)
- [Team accounts](#team-accounts)
- [Firm settings](#firm-settings)
- [Liaison Command](#liaison-command)
- [Apps: asking for one, and removing one](#apps-asking-for-one-and-removing-one)
- [Irreversible actions](#irreversible-actions)
- [What happens on its own](#what-happens-on-its-own)
- [When something looks wrong](#when-something-looks-wrong)

---

## Your area at a glance

![The Admin overview with entity count cards](images/admin/overview.png)

The sidebar groups your world into the day's pages (Overview, Team Dashboard, My Tasks, Calendar), **Workflows** (Prospects, Parties, Liaison Command, Finalize, Signatures), **Databases** (one table per entity), and **Settings** (**Firm settings** and **Reports**). **Finalize** carries a count of the deliverables waiting on it. Everything else — the individual setup pages, User Management, Portal Users, **Apps**, your own Settings — is under **More** (`/admin/more`), and the setup pages are also in **Firm settings**. Chat is the button in the header. The sidebar folds, can be customized, and works as described in [The Basics](common.md#finding-your-way-around).

The Overview shows live counts per entity with quick **Add** buttons, and tabbed "Recent" tables of the newest deliverables, filings, status reports, meetings, hearings, tasks, and files.

**Go to Dashboard**, in the avatar menu (your picture, top right), takes you to the lawyer-style dashboard. Some pages admins use live only there, one home for every role: the **Library**, **Issuances** (when your firm has it), **Portal previews** (from All Clients), **Apps** and **Suggestions** (when your firm has Connected apps). More lists all of them except Portal previews, which is the button on All Clients. The old admin addresses (`/admin/library`, `/admin/issuances`, `/admin/portal-previews`) still open them.

## The database tables

`/admin/{clients, matters, deliverables, tasks, meetings, hearings, status_reports, filings, files, trademarks, liaison_tasks, ph_holidays}` — one consistent table per entity. This is where records get fixed. The Trademarks and Errands tables are there only while those apps are installed.

![An admin database table with inline editing](images/admin/entity-table.png)

What every table can do:

- **Search**, per-column **filters**, sorting, pagination, and column show/hide.
- **Inline editing** — click any cell, edit, **Enter** to save, **Esc** to cancel.
- **Add** (a full-form modal) and hover **Quick add row**.
- **Import** — paste rows from Excel (tab-separated/TSV) or upload a CSV; columns auto-map with a preview before anything is written.
- **Detail tabs** — clicking a row opens the full detail page in a tab bar inside the admin area, so you can hold several records open at once.
- **Batch select** with **Change Status** and **Archive/Delete**.

The tables show you every record in the firm — every matter, and every task, including tasks on no matter.

Semantics to respect:

- ⚠️ **Delete is a real, permanent delete** for every entity, with one guard on the **Deliverables** table only: there an active deliverable is soft-**Archived** first (a status change), and only an already-archived one hard-deletes. The **Filings** and **Status Reports** tables have no such step — **Delete** there removes the deliverable at once. On the other tables the single-row dialog is titled "Archive …" and says the record "will be removed from the active view"; it is deleted all the same. The batch variant says "This cannot be undone." and means it. Every deletion is audit-logged.
- **Filings and Status Reports are views over deliverables** — in this table a "filing" is an External deliverable with an external due date, on a matter that has case details (a case title, number or court). There is no separate filing record to create.
- **Client and matter codes are automatic** — clients get the next number; matters derive `{clientCode}-{typeCode}-{sequence}`. Renaming a client cascades everywhere, including finance's records — always rename through the table, never by creating a duplicate. If the client has an active portal login or a sent or accepted engagement proposal, Lumilex names who is attached and asks you to confirm first: a rename keeps those on the record, so renaming one client into a different client hands the first client's portal login the second client's matters. Changes of case, spacing or punctuation don't ask.
- **Errands** (`liaison_tasks`): you cannot set one to completed from the table (the completion flow posts money — see the [liaison guide](liaison.md#the-errand-loop)). Liaison Command refuses to reopen a completed errand; the table does not stop you changing its status, so don't — what it posted stays posted.
- Editing hearing/meeting schedules or deliverable deadlines flows through to anyone subscribed to a [calendar feed](common.md#settings) the next time their calendar app checks; adding attendees notifies them.

## Finalizing deliverables

**Finalize** (`/admin/finalize`) is the admin half of the document pipeline: turning a partner-approved draft into the signed, ready-to-file final. It lists every deliverable in **Pre-finalized** status, status reports included.

![The finalize queue](images/admin/finalize.png)

For each item:

1. **Download** — inspect the latest version's files.
2. Click **Finalize** to run the pipeline:
   - the AI **proofreads** (spelling/grammar/punctuation only — it never rewrites substance) and shows corrections for your review in an editor. This needs **Document analysis** installed; without it proofreading is skipped (the message blames "a text extraction issue") and you can still review and finalize;
   - optionally attach **Annexes** (pick from the matter's files or upload; they're auto-labelled "Annex A - …");
   - confirm — the system generates a clean Word file and a **signed PDF** with each signatory's stored signature image inserted, saves them as the next version, moves the deliverable to **Outbox**, and notifies its drafters and reviewers. When the firm has SharePoint, the files are mirrored there.
   - The signed PDF needs the **Word to PDF** app. Without it, Finalize stops with an error before the PDF. The deliverable stays Pre-finalized, but the clean Word file has already been saved as a new version. Use **Manual** instead.
   - If a signatory has no signature image on file you'll be warned — add it under [Signatures](#signatures) first.
3. Or click **Manual** — upload already-finished files yourself and mark it Outbox, skipping the proofread, the signatures and the PDF conversion.

From Outbox, the lawyers (or you) mark it **Filed or Sent out** once dispatched, and the stamped filed copy gets uploaded on the deliverable's **Filed Version** card.

## Prospects and parties

- **Prospects** (`/admin/prospects`) — the same intake kanban partners use (Lead → Contacted → Consultation Scheduled → Consultation Done → Proposal Sent → Engaged / Declined), including the public intake submissions queue ("Convert to prospect" / "Dismiss"). See the [lawyer guide](lawyer.md#prospects-dashboardprospects--shared-with-admin) for the full pipeline description. Admins also have the partner-side **Engagement Proposals** list and **Scope Library** — same access as partners, documented in that guide. All of it belongs to the **Prospects & proposals** app.
- **Parties** (`/admin/parties`) — the registry of opposing parties and other named persons per matter, which powers **conflict checks** during intake. Search a matter, then manage its parties. Keeping this current is what makes conflict checking trustworthy.

## Portal users

`/admin/portal-users` is the firm-wide view of client portal accounts: which client, who, **Invited** (never signed in) vs **Active**, when invited, and last login. Open it from **Firm settings** → **Accounts** → **Portal Users**, or from **More**. It exists only while the **Client Portal** app is installed.

![The portal users table](images/admin/portal-users.png)

- **Invite** happens from the client's own page (**Portal users**, `/dashboard/clients/[id]/users`): enter the contact's name and email; they receive a sign-in link by email. An address can't be invited if it belongs to a team member or is already a portal user, at this client or another.
- **Resend invitation** — for invitees who lost the email. ⚠️ The previous link stops working.
- ⚠️ **Revoke access** — deletes the account permanently; they'd need a fresh invitation to ever return. The confirm dialog says "This cannot be undone" and means it.
- **Portal previews** (`/dashboard/clients/portal-previews`, the **Portal previews** button on All Clients) — open any client's portal read-only, exactly as they see it. Useful before walking a client through it on a call.
- **Companies and marks in the portal** — as an admin you may switch any company or mark into a client's portal with the **Client portal** switch on its page, and share a company's documents. Switching on shows **What the client will see** first and needs an active portal user at the client. See the [lawyer guide](lawyer.md#what-the-client-sees-of-a-company-or-mark).

Known wrinkle: invitation emails have been observed landing in iCloud junk folders — tell invitees to check spam.

## Signatures

`/admin/signatures` holds each team member's e-signature image, used by the Finalize pipeline to sign PDFs. Upload an image per member (PNG, JPEG or WebP; a PNG with a transparent background gives the best result); preview and remove as needed. A missing signature here is what triggers the "Some signatories are missing signature images" warning during finalization.

## Team accounts

**User Management** (`/admin/users`; **Firm settings** → **Accounts**, or **More**) is **super_user only** — the roster of team accounts with inline editing of name, email, position, role, start date, and monthly salary, an **Active** toggle (deactivating blocks sign-in immediately), plus per-person **Signature** and **Password** actions. Changing someone's **email** moves their sign-in to the new address at the same time; the old address stops working. An address another account already signs in with is refused. Renaming someone carries the new name onto their existing time entries, finance revisions, reimbursements, leaves, errands and Library bylines.

![User management](images/admin/users.png)

- **Add User** takes the name, email, position, role and a **password** (at least 6 characters), and creates the sign-in at the same time: the new member can log in straight away with that password. An email another team member already has is refused.
- **Password** → **Set Password** replaces an active member's password, effective immediately and audit-logged. It is the answer to "I forgot my password", and it also gives a sign-in to an active member who has none yet. Because the screen is super-user-only, resets in practice go through whoever holds that account.

The role dropdown offers every role, including **chief liaison officer** and **liaison officer**, so liaison staff are added and re-roled here like anyone else. While Liaison isn't installed, those two roles are refused (*Liaison is not installed, so nobody can hold this role*), and so is reactivating someone who holds one: they would sign in to nothing.

## Firm settings

**Firm settings** (`/admin/settings`, in the sidebar's Settings group) is one page for everything that sets up the firm, grouped by what it is for. Each entry links to the page where that thing is edited; the pages keep their own addresses and are also under **More**.

| Group | Entries |
|---|---|
| **Lists** | Dropdown Options; Expense Categories (finance) |
| **Wording** | Billing letter and finance Templates (finance); Trademark report wording; Templates (the document-template library) |
| **Rules** | SLA Rules; PH Holidays |
| **Firm identity** | Firm Profile; Fee Schedules; Firm Invoice Details (finance); Signatures |
| **Accounts** | User Management (super_user); Portal Users |
| **Integrations** | Integrations |
| **Audit log** | Audit Log |

Each entry shows only to roles that may open its page, and only when the firm has the app behind it: Portal Users needs the Client Portal, Integrations needs SharePoint, Trademark report wording needs Trademarks. So an admin sees Dropdown Options, Trademark report wording, Templates, SLA Rules, PH Holidays, Firm Profile, Fee Schedules, Signatures, Portal Users, Integrations and the Audit Log; the entries marked *finance* live in the Finance area and appear for finance (who reach the same pages from **Finance settings** — see the [finance guide](finance.md#finance-settings)). A group with nothing in it for you doesn't show. Deadline rule sets — the periods that make a matter's deadline chain — are kept by partners on **Court Rules**; the ones that come with Lumilex, and the codes and Rules of Court in the Library, are loaded for your firm by whoever runs your Lumilex. Configuration that belongs to the whole Lumilex instance — your firm's branding, which apps it may have, integration credentials, its web addresses — is not here: whoever runs your firm's Lumilex sets those.

The pages themselves:

- **Reports** (`/admin/reports`, its own sidebar link beside Firm settings) — the same report builder partners have: pick an entity (matters, deliverables, DTR, invoices), columns, filters; preview, export to Excel, save as private or firm-shared.
- **SLA Rules** (`/admin/sla-rules`, admins only) — rules that flag overdue, idle, or near-deadline deliverables and can notify roles or reroute ownership. Each rule scopes by matter/deliverable type and conditions (status equals, idle ≥ N days, due within N days — negative for overdue); a rule with no actions logs breaches silently. **Run now** evaluates on demand and reports "Evaluated N deliverables → M new breach(es), K resolved." The rules are also evaluated **every day at 7:00 AM**; each run first closes the open breaches that no longer hold (the rule was switched off, or the deliverable is done or no longer matches). Breaches surface in the SLA box on lawyers' My Matters page.
- **Integrations** (`/admin/integrations`) — SharePoint, and status-only by design: it documents the automatic mirroring (finalized → `Client/Matter/Finalized/`, incoming → `Client/Matter/Incoming/{Origin}/`). There is nothing to click. The page only exists for firms with SharePoint installed.
- **Templates** (`/admin/templates`) — the document-template library behind the Document Generator: **AI** templates (a generation prompt with variables) and **Placeholder** templates (a Word file with fill-in fields), organized by category.
- **Firm Profile** (`/admin/firm-profile`) — the firm's profile document, edited like a CMS and exported as a branded PDF. It is bound into every engagement proposal as Annex "B". ⚠️ The profile must be **saved at least once** before it can be exported or bound as an annex — until then the export reports "No firm profile saved yet" rather than producing a document. The editor pre-fills with a template so you have somewhere to start; saving it is what makes it yours.
- **Fee Schedules** (`/admin/fee-schedule`) — the firm's published rate cards, edited like a CMS and exported as branded PDFs: the **professional** schedule (retainer tiers, hourly rates, acceptance fees) plus the **trademark**, **patent**, and **copyright** schedules. The professional schedule is also machine-read: engagement proposals quote its tiers and re-check every figure against it, and the schedules a proposal cross-refers are bound in as Annex "A". A rate change here reaches the next proposal drafted. Admin, finance, and super users can edit. ⚠️ Each schedule must be **saved at least once** before anything can quote it. A firm that has saved none opens the editor on a blank starter structure — the four schedules with their headings and standard VAT/disbursement notes, and not one rate — and until a schedule is saved, the PDF export, the engagement-proposal builder and Annex "A" all report that the firm has no fee schedules rather than quoting a figure nobody set. The scope wording those proposals use lives separately, in the partner-side [Scope Library](lawyer.md#scope-library-dashboardprospectsscope-library).
- **Library** (`/dashboard/library`, on the Dashboard; the old `/admin/library` address opens it) — the same Library lawyers see: the firm handbook, the pages distilled from matters (when your firm has the Search app), and the codes and Rules of Court. Admins write, publish, pin, and delete handbook pages, and review and publish the distilled ones, and can mark a code provision reviewed against its source; every save keeps the previous version on record. Finance can read it. Details in [The Basics](common.md#search-and-library).
- **Dropdown Options** (`/admin/settings/enums`) — the source of truth for every dropdown in the app: matter types (with the numeric codes that drive matter numbering), deliverable types and subtypes, meeting/hearing types, file origins, leave types, expense categories, and more. Add, reorder, hide, or delete values; changes appear in forms on next load. ⚠️ Renaming or deleting a value here does not rewrite historical records that used the old value — old rows keep their old text.
- **Audit Log** (`/admin/audit-log`) — read-only trail of changes: when, who (**System** for automatic jobs; an app's work shows under its name, marked *(app)*), the action, the record, and for a field change its old → new value. Search by record name or person; filter by entity, action (create, update, delete, status change, login, the password events, and the client-portal actions shown as **Shown in portal**, **Hidden from portal** and **Portal preview**) and date. The entity filter offers the common record types only; apps' entries (such as **App**, **AppAction**, **AppAgent**, **ApiKey**, **WebhookEndpoint**) are found by searching the app's name. When someone asks "who changed this?", the answer is here.

![The audit log](images/admin/audit-log.png)

## Liaison Command

`/admin/liaison-command` embeds the full **Liaison Command Center** — assign, edit, reassign, and delete errands with the same powers as the chief liaison officer. It is there while the Liaison app is installed. The complete errand workflow, including what completing an errand does to the money, is documented in the [liaison guide](liaison.md); read it before assigning your first errand.

## Apps: asking for one, and removing one

The **Apps** page (`/dashboard/apps`; under **More**, or type "Apps" in the search bar) lists every app in your firm's Lumilex and what each sends outside the firm. Installing a built-in app — Drafting Studio, Search, Document analysis, the Client Portal and the rest — puts your firm's data somewhere new, so a **partner** decides it in their own name. You can't install one yourself, but you can ask:

1. On the app's card, **Ask a partner to install**. The sheet shows exactly what the partner will see: what the app uses and where it sends the firm's data.
2. Add a note if it helps (why, for which matter), tick the box and send. The partners are notified. In a firm with no active partner, every lawyer is, since any of them may approve.
3. Your request waits under **Requests** (`/dashboard/apps/requests`), where you can **Withdraw request** while it is waiting. You are notified when a partner approves (the app is then installed) or declines.

If the app changes what it sends out while your request waits, the partner sees the current version, not the one you read.

**Removing an app** needs no approval: **Remove** on its card, then confirm. It stops at once for everyone, and apps that share a switch go with it (Document analysis and Affidavit Review are one). Your firm's records stay, and reinstalling (a partner again) brings it back. What the app already sent stays with whoever received it. The **Developer API** can't be removed while one of your firm's own apps is installed, nor **Connected apps** while an app from outside is: remove those first. Finance can't remove apps.

If whoever runs your Lumilex has **blocked** an app, it shows **Blocked** and can't be asked for or installed; you can still remove it.

**Practice areas** — Liaison, Cases, Corporate Secretary, Trademarks, Prospects & proposals and the Library — are installed for every firm and can be removed the same way. Removing one hides its pages and menu entries (yours included: **Liaison Command**, **Prospects**, the **Trademarks** and **Errands** tables under Admin, and Trademark report wording in Firm settings), and the nightly jobs skip it, but **nothing is deleted**: a partner installs it again and everything is back as it was. **Liaison can't be removed while anyone holds a liaison role** — change their roles in [Team accounts](#team-accounts) first. Emailing client reports from Corporate Secretary or Trademarks needs a partner's separate approval on that app's page (**Allow sending to Resend, the email service**).

### Your firm's own apps and API keys

If your firm runs software of its own that needs Lumilex's records, it connects as an **internal app** through the **Developer API** (a partner installs that first). On the Developer API's page, **New internal app**: name it, tick what it may read and change, choose its access level (Lawyer, Finance or Admin — never partner) and say where the data goes. **Ask a partner to approve** turns it into a request for a partner, like any app; the app shows *Waiting for a partner* until then.

Once it is installed you can manage its **keys** on its page: **New key** (shown **once** — copy it straight into your system; it expires after 30, 90, 180 days or a year, 90 unless you choose), **Rotate** (with an optional 24 hours of overlap) and **Revoke** (immediate). You can also take scopes away (**Change what it may do**); adding one needs a partner. Removing the app revokes every key it has. Everything the app does is in the audit log under its name, marked *(app)*.

**Webhooks for your own systems.** An installed internal app's page has a **Webhooks** section, but an endpoint can only go to an address and carry events the app was approved for. The **New internal app** form doesn't ask for addresses or events, so an app made there shows "No address is approved for this app yet" and offers no **New endpoint**. No screen in Lumilex adds an address or event to an internal app yet. With them: **New endpoint** (an https address on an approved host, and which approved events to send; the **signing secret** is shown once), **Send test**, **New secret** (old one kept for a day, or stopped now), **Switch off** / **Switch on** and **Remove**. **Deliveries** is the log of every message: **Delivered**, **Failed, will retry** (retried for about three days), **Gave up** (use **Send again** once the receiving system is fixed), **Not sent** (the app could not read that record, or is no longer approved for that event, so it was not told) and **Blocked** (the address is no longer approved for the app, or it led to a private network). The log lists only messages about records you can open yourself. **Send test** sends once: a failed test is not retried and never counts against the endpoint. An endpoint that keeps failing for three days from its first failure, or fifty sending rounds in a row (a burst sent while the receiver is down counts once), switches itself off and the partners are notified; its waiting messages are kept, so fix the receiver and **Switch on** and they go out. While the firm's Developer API is off nothing is sent, and endpoints can't be added, switched on or tested. A new address or a new kind of event needs a partner's approval on the app.

### Apps from outside your firm

Software made by others can connect as a **connected app**, through **Connected apps** (a partner installs that first). **Apps → Catalog** lists those, and content packs of deadline rule sets, from the catalogs whoever runs your Lumilex trusts — empty when it trusts none — each **Verified** (a named reviewer checked that exact version, and its publisher proved its domain; not a promise about the publisher, and still for a partner to approve) or **Not reviewed**. From the catalog, **Ask a partner to approve** sends you to the app's site, which brings you back here. Content packs are a partner's to add (in a firm with no active partner, a lawyer's). An app a trusted catalog later revokes may be **Suspended** in every firm overnight: its access stops, its page says why, and a partner or you can remove it.

It starts from the app: its setup sends you to your Lumilex, which shows the app's name, **the address it comes from** (in bold), **Verified** or **Not reviewed**, what it asks for and why, what it sends outside the firm and who it acts as. As an admin you can't install it: tick *I'm asking a partner to approve this…* and **Ask a partner to approve**. The partner approves it on **Requests**; then open the app again and a partner connects it. If the page says the app **can't be connected**, nothing was shared and you were not sent anywhere — pass its message to the app's maker. **Connected apps** on the Apps page has a **Check** box that reads a manifest address and lists what is wrong with it, installing nothing. An installed app may add **panels** and **actions** to records' pages, which act as whoever is looking ([App panels and actions](common.md#app-panels-and-actions)); choosing an action is recorded in the audit log under **AppAction**.

**Agents and suggestions.** Some connected apps come with **agents**: parts of the app that suggest tasks or deadline chains on **Suggestions** (`/dashboard/suggestions`), for the matters each person can open. Nothing they suggest happens until a person accepts it, and accepting acts as that person; **Dismiss** asks why (*Already added manually*, *Doesn't apply to this matter*, *Detected details are wrong*). On the app's page, **Its agents** is the kill switch: **May suggest**, **Paused** (no new suggestions for now) or **Off**. Admins and partners can switch them (in a firm with no active partner, lawyers too); each change is in the audit log under **AppAgent**. Removing the app switches every agent off and lets its waiting suggestions lapse. Every suggestion an agent files is in the audit log as the agent, and every decision as the person who made it.

Once installed, a connected app's page shows its status (**Asks for more** when its maker's description now reaches further; it keeps what was approved until a partner approves again, and the request goes away if its maker takes the change back), its **Webhooks** (the app registers its own endpoints; you see them and their deliveries, and can **Switch off**, **Send test**, **New secret** or **Remove** them as for your own apps, but **New endpoint** is the app's to make), what was approved and its history. If it acts as each person who connects it, **Your own connection** lets you connect it for yourself from the app and **Disconnect from me** at any time. You can **Remove** it, which stops it for everyone at once.

## Irreversible actions

| Action | Where |
|---|---|
| ⚠️ Delete a record (any entity table, single or batch) | database tables — permanent, audit-logged; in Filings and Status Reports there is no archive step first |
| ⚠️ Revoke portal access | portal users — deletes the account |
| ⚠️ Resend a portal invitation | invalidates the previous link |
| ⚠️ Remove a webhook endpoint | an app's Webhooks — nothing more is sent to it, and its delivery log goes with it |
| ⚠️ Finalize | bumps the version and moves the deliverable forward to Outbox |
| ⚠️ Set Password | replaces the member's password immediately |
| ⚠️ Delete an errand | permanent; deleting a *completed* errand orphans its posted expense rows — don't |
| ⚠️ Delete a Library handbook page | gone for everyone; there is no restore in the app |
| ⚠️ Remove an app | stops it at once for the whole firm; a partner has to approve it again to bring it back, and what it already sent stays with the recipient |
| ⚠️ Revoke an API key | stops it at once; the system using it is refused until it gets a new key |
| ⚠️ Close the new-key dialog | the key is never shown again; a lost key is replaced, not recovered |
| ⚠️ Disconnect an app from yourself | it stops acting as you at once; connect it again from the app to use it |

## What happens on its own

- **File AI analysis** within minutes of any upload, when the firm has Document analysis; documents become searchable shortly after.
- **SharePoint mirroring** on finalize and file receipt, when the firm has SharePoint.
- **Calendar feeds** pick up schedule edits the next time each subscriber's calendar app checks.
- **SLA rules** evaluated every day at 7:00 AM: new breaches flagged (and notified or rerouted as each rule says), breaches that no longer hold closed.
- **Matter auto-archive** after 60 idle days; auto-reactivation on any new work.
- **Client/matter codes** assigned on create; **client renames cascade**.
- **Webhook messages** to your firm's own systems go out within about a minute of the change.
- Full schedule in [The Basics](common.md#what-happens-on-its-own).

## When something looks wrong

- **Finalize warns about missing signatures** — upload the signatory's image under Signatures first.
- **Finalize fails with an error before the PDF** — the firm may not have the Word to PDF app; use **Manual**, or ask a partner to install it.
- **A new team member can't sign in** — the account is inactive, or they have the wrong password: a super_user runs **Set Password**.
- **A dropdown is missing a value** — add it in Dropdown Options; it appears on next page load.
- **An errand needs undoing after completion** — don't delete it or change its status; ask finance to reverse the posted expense/reimbursement rows first.
- **"Who changed this?"** — Audit Log, filtered by the entity or searched by the record's name.
- **A setup page isn't in the sidebar** — it's under **Firm settings** (and **More**). The Library, Issuances, Portal previews, Apps and Suggestions are on the Dashboard: avatar menu → **Go to Dashboard**, or **More** (Portal previews is the button on All Clients).
- **A page you used to open is gone** — the app it belongs to may have been removed; the Apps page says what is installed.

---

_Last verified against commit `3e5117a9` on 2026-12-03._
