# Lumilex — Lawyer & Partner Cheatsheet

Full guide: [Lawyers & Partners](../lawyer.md) · Basics: [common](common.md)

## Top tasks

| Task | Path → action |
|---|---|
| Log time | My DTR (`/dashboard/my-dtr`) → **Add DTR** → task, date, hours, remarks, matter, with |
| See what's on you | My Deliverables (`/dashboard/deliverables`) opens on **Mine** · views: All, Filings, Status reports, Internal, By status |
| Move a deliverable | deliverable card/page → workflow button (**For Review**, **For Revision**, …) → comment (+ attach = new version) → DTR prompt |
| Hand item to someone | deliverable page → **Currently With** → edit |
| Mark hearing/meeting attended | dashboard **Today's schedule**, or Calendar → **Hearings** / **Meetings** tab → **Attended** → confirm → pre-filled DTR |
| Mark a filing filed | **Today's schedule** filing row → **Mark as Filed** (status report often auto-creates) |
| AI first draft | Drafting Studio (`/dashboard/drafting`) → matter, ask, format, model → **Generate draft** |
| Check a judicial affidavit | Affidavit Review (`/dashboard/affidavit-review`) → Self-review / Opposing JA → **Review for objections** |
| Stress-test a pleading | Red Team (`/dashboard/red-team`) → Ours / Theirs → **link the matter** → **Red team this draft** |
| Check an Answer / Reply / Opposition | same, plus **Is this a response to another pleading?** → attach what it answers → **What we answered** panel flags allegations left undenied |
| Ask the client for documents | matter page → **Client file requests** → describe + due date |
| Status report to client | matter brief / filed deliverable → **Draft Status Report** |
| Matter catch-up | matter page → brief + **Exec Summary** (regenerate on demand) |
| Personal triage | My Matters → **Urgency** + **Notes** (private to you) · **Group** by Risk / Client / Urgency |
| Follow a dispute | Cases (`/dashboard/cases`) → **New case**, or a Litigation/Labor matter's **Case** card → **Start a case** → **File the case** |
| Record a TM or company filing | Trademarks / Corporations → **Needs action** → **Response filed**, **Filed**, … → the day it happened (today or earlier); a TM step's toast carries **Undo** |
| Decide an app's suggestion | **Suggestions** (`/dashboard/suggestions`) → read **Accepting creates** → **Accept** (made as you) · **Edit and accept** · **Dismiss** + why |
| Report a step to the client | mark or company page → **Client report to send** → **Review & send** (unsigned; from the firm's trademark / compliance mailbox) |
| Trademark deadlines | `/dashboard/trademarks/deadlines` (computed — never typed) |
| Show a company or mark to the client | its page → **Client portal** switch → **What the client will see** → **Show to client** (team lawyer, relationship partner, partner or admin; needs a covering matter and an active portal user) |
| Write a firm guide or policy | Library (`/dashboard/library`) → **New page** → **Save draft** / **Publish** |

## Deliverable statuses

Not started → Drafting → Under Review → Revising ↺ → Finalizing → Pre-finalized → Outbox → **Filed or Sent out**. Park: Awaiting Client · Shelve: Archived · Internal only: Submitted → Acknowledged.

Buttons appear only when the item is **with you**. Forward handoffs need a **comment + time entry** (**Mark as Finalized**: comment only). Internal deliverables have no Awaiting Client or Archive.

## Partner-only

| Task | Path |
|---|---|
| Find partner pages | sidebar **Partner** group (counts = waiting on you); the rest under **More** → Partner |
| Approve pre-final work | `/dashboard/partner/pre-finalizing` |
| Billing bundles (MP approves, relationship partner clears) · off-cycle invoices (MP approves) | `/dashboard/partner/billing-review` |
| Leave / feedback decisions | `/dashboard/partner/leaves` · `/feedbacks` (**Dismiss** one that needs no reply; **Restore** undoes) |
| Collection rate vs operating costs | `/dashboard/partner/finance-overview` (filter period/client; click a bar for the month) |
| Client & matter oversight | `/dashboard/partner/clients` · `/matters` · matter page status pill · My Matters → **My clients** (relationship partner) |
| Intake kanban | `/dashboard/prospects` (Lead → … → Engaged/Declined) |
| Engagement proposals | `/dashboard/prospects/proposals` (all versions; **New proposal** → prospect or existing client) |
| Reusable scope text | `/dashboard/prospects/scope-library` (carve-outs always print last) |
| Review Library drafts | `/dashboard/library` → **Needs review** · **Build from matters** |
| Install an app (partner, or any lawyer with no active partner) | Apps (`/dashboard/apps`) → **Install** → read where it sends data → tick → **Install** |
| Approve an admin's app request | Apps → **Requests** (`/dashboard/apps/requests`) → **Review request** → **Approve and install** · or **Decline** |
| App says **Needs approval** | its card → **Review and approve** (shows only what changed) — off until then |
| Let the firm email client reports (partner) | Apps → Corporate Secretary or Trademarks → **Details →** → **Allow sending to Resend, the email service** |
| Connect the firm's own software (partner) | Apps → **Developer API** → **New internal app** → scopes, access level, where the data goes → **Install** |
| Make an API key | the internal app's page → **Keys** → **New key** → copy it now: **shown once** · **Revoke** stops it at once |
| Install an app from outside (partner) | **Apps → Catalog** → the app → **Install**, or start from the app · check the **address in bold** and **Verified**/**Not reviewed** → read what it asks for and sends out → **Install** · it re-asks if it later wants more · **Suspended** = a catalog revoked it: remove it |
| Add a content pack (partner) | **Apps → Catalog** → the pack → **Review what it adds** → tick → **Add to <firm>** · its rule sets become the firm's |
| Switch an app's suggestions off (partner) | Apps → the app → **Its agents** → **Paused** or **Off** (stops new ones at once) |
| Connect an installed app for yourself | from the app → **Connect for myself** (it sees only what you can; not for liaison officers) · its page → **Your own connection** → **Disconnect from me** |
| Send events to the firm's own system | the internal app's page → **Webhooks** → **New endpoint** (an approved address) → copy the secret: **shown once** · **Deliveries** → **Send again** |
| Remove a practice area the firm doesn't use | Apps → its card → **Remove** — records kept, reinstall brings them back; not Liaison while liaison staff are active |

## Happens on its own

Brief/health refresh (overnight / within ~6h) · file AI analysis (minutes), then scanned text read for exact-match search · filed → status-report proposal (not for a mark's filings) · 60-day idle auto-archive (+auto-reactivate) · TM deadlines computed · company/mark status in the lists catches up every 5 min · SEC registration raises year-1 GIS/AFS/ITR deliverables, and every night (~3:00 AM) the next period's — only the filings ticked under **Filings we handle** (no BIR 0605 — fee abolished by RA 11976; GIS date is a placeholder off fiscal year end unless Meeting Month/Day are set) · business permit is a **task** (initial / confirm and record / renewal) · a mark's step and its deliverable record each other · **Extension denied** puts a TM deadline back to the original period · a hearing set on a matter files itself under its one open proceeding · DTR prompts after attend/file/handoffs · Drafting Studio outputs unattached to a matter deleted after 30 days · removing an app lapses its waiting suggestions.

## ⚠️ Cannot undo

Clear a billing bundle for billing (generates the invoice) · MP **Clear without their sign-off** (bills over the relationship partner; reason required, they're notified) · Archive mid-review (clears everyone's queue — use **Awaiting Client**) · **Mark as Filed/Sent Out** · delete submission/comment/DTR entry · approve/reject leave · delete prospect · delete a Library handbook page (partners/admin) · mark a proposal sent · send a client report · delete a company (type its name) · remove a proceeding · revoke portal access · resend portal invite (old link dies) · accept an app's suggestion (created at once, as you) · install or approve an app, including one from outside (it starts sending what its screen lists; what it sent stays sent) · add a content pack (its sets become the firm's; no remove) · disconnect an app from yourself (stops at once) · **Approve again** a change to who an app acts as (what it no longer offers stops at once) · remove an app (off for everyone at once) · revoke an API key (stops at once) · close the new-key dialog (the key is never shown again) · close the new-secret dialog (the webhook secret is never shown again) · remove a webhook endpoint (its log goes too).

## Looks wrong?

No workflow buttons → item isn't with you (check Currently With) · a colleague's task missing from Tasks → lawyers see tasks on their own matters' teams plus any assigned to them; partners see every task · page missing from the sidebar → **More** or ⌘K; Filings / Status reports / Internal are My Deliverables views, Hearings / Meetings are Calendar tabs · can't edit a My DTR entry → a colleague logged it with you; only they can · matter gone from Ongoing → auto-archived, any work restores · brief stale → "· stale" flag, refreshes overnight · "not found in juris.ph" → verify the citation (SC decisions + RAs only; CA and lower courts aren't indexed) · Red Team amber banner → juris.ph was unreachable, so nothing was verified — rerun later.

_Last verified against commit `3e5117a9` on 2026-12-03._
