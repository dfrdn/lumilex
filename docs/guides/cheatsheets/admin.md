# Lumilex — Admin Cheatsheet

Full guide: [Admin](../admin.md) · Basics: [common](common.md)

## Top tasks

| Task | Path → action |
|---|---|
| Fix any record | `/admin/<entity>` table → click cell → edit → Enter |
| Bulk import | entity table → **Import** → paste TSV / upload CSV → preview → run |
| Finalize a document | Finalize (`/admin/finalize`) → **Finalize** → review AI proofread → annexes → confirm (→ Outbox, signed PDF). Proofread needs Document analysis; the signed PDF needs Word to PDF |
| Manual finalize | same queue → **Manual** → upload finished files (no proofread, signatures or PDF conversion) |
| Invite a portal user | client page → **Portal users** → **Invite** (sign-in link by email) |
| Resend / revoke portal access | Firm settings → **Portal Users** (`/admin/portal-users`) → row actions |
| Preview a client's portal | Dashboard → All Clients → **Portal previews** → pick client (read-only) |
| New team member | `/admin/users` (super_user) → **Add User** with a password (6+ characters) → they can sign in at once |
| Reset someone's password | `/admin/users` (super_user) → **Password** → **Set Password** |
| Store an e-signature | Signatures (`/admin/signatures`) → upload an image (transparent PNG works best) |
| Any setup page | **Firm settings** (`/admin/settings`) — lists, wording, rules, identity, accounts; also **More** |
| Edit dropdown values | Firm settings → Dropdown Options (`/admin/settings/enums`) |
| "Who changed this?" | Audit Log (`/admin/audit-log`) → search a name, or filter entity/action/date |
| Assign an errand | Liaison Command (`/admin/liaison-command`) → **Assign Errand** |
| Ask for an app | **More** → Apps (`/dashboard/apps`) → **Ask a partner to install** → note → send · **Withdraw request** under **Requests** |
| Ask for an internal app | Apps → **Developer API** → **New internal app** → **Ask a partner to approve** |
| Ask for an app from outside | **Apps → Catalog** → the app (**Verified** or **Not reviewed**), or start from the app → **Ask a partner to approve** · once approved, a partner connects it from the app · **Connected apps** → **Check** a manifest address first · **Suspended** = a catalog revoked it: remove it |
| Decide an app's suggestion | Suggestions (`/dashboard/suggestions`) → **Accept** (acts as you) or **Dismiss** → *Already added manually* / *Doesn't apply to this matter* / *Detected details are wrong* |
| Stop an app's suggestions | Apps → the app → **Its agents** → **Paused** or **Off** (stops new suggestions at once; logged under **AppAgent**) |
| Manage an internal app's keys | its page → **Keys** → **New key** (copy it now: **shown once**; expires in 30/90/180 days or a year) · **Rotate** · **Revoke** (stops at once) |
| Manage an internal app's webhooks | its page → **Webhooks** → **New endpoint** (only to an approved address; secret **shown once**) · **Send test** · **Deliveries** → **Send again** · **Switch on** after it switched itself off |
| Remove an app | Apps → its card → **Remove** → confirm (no approval needed; a partner must approve it back). A practice area keeps its records; Liaison can't go while anyone holds a liaison role |

## Delete semantics

Active deliverable in the **Deliverables** table → **Archive** (soft) · archived deliverable, anything in **Filings** or **Status Reports**, and every other entity → **hard delete, permanent, audit-logged** (even where the dialog says "Archive"). Filings & status reports are views over deliverables — nothing separate to create.

## Happens on its own

File AI analysis (minutes, with Document analysis) · SharePoint mirror on finalize/receipt (with SharePoint) · SLA rules checked 7:00 AM daily · calendar feeds pick up schedule edits when each subscriber's app checks · client/matter codes auto-assigned · client renames cascade to finance · 60-day matter auto-archive · removing an app switches its agents off and lapses its waiting suggestions.

## ⚠️ Cannot undo

Hard **Delete** (any table, single or batch) · **Revoke** portal access · **Resend** invite (old link dies) · **Set Password** (immediate) · **Finalize** (version bump → Outbox) · **Delete** an errand (permanent; a completed one strands posted expenses — don't) · **Delete** a Library handbook page · **Remove** an app (off for everyone at once) · **Revoke** an API key (stops at once) · closing the new-key dialog (the key is never shown again) · **Remove** a webhook endpoint (its delivery log goes too) · **Disconnect from me** on an app you connected for yourself (stops at once).

## Looks wrong?

Finalize warns "missing signature" → upload it under Signatures · Finalize errors before the PDF → no Word to PDF: use **Manual** · member can't sign in → inactive, or a super_user runs Set Password · dropdown missing a value → add in Dropdown Options · completed errand needs undoing → finance reverses the money first; never delete it or change its status · a page is gone → its app may have been removed (see Apps).

_Last verified against commit `3e5117a9` on 2026-12-03._
