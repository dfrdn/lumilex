# Lumilex for Admin

**Records, finalization, signatures, and the accounts.**
Training deck · `admin` role

<!-- notes: 35-minute session. Full reference: docs/guides/admin.md. Finance shares the admin area's tables; the admin-only pages send them to the Finance area. super_user is a developer escape hatch — mention once, move on. -->

---

## Where you land

**Sign in → the Admin area.**

![Admin overview](../images/admin/overview.png)

<!-- notes: Count cards with quick Add per entity, recent-records tabs. "Go to Dashboard" in the avatar menu opens the lawyer-style dashboard, which is where the Library, Issuances, Portal previews (the button on All Clients), Apps and Suggestions (when the firm has Connected apps) live. The sidebar's Settings group is two links: Firm settings and Reports; every setup page is in Firm settings and under More, and so is Apps. -->

---

## Your day in one loop

**Fix records, finalize documents, sign them out.**

- Database tables: the firm's data, editable
- Finalize queue: partner-approved work → signed PDFs

<!-- notes: These two surfaces are 90% of the role's daily work; the rest of the deck walks each. -->

---

## The database tables

**One consistent table per entity.**

![Entity table](../images/admin/entity-table.png)

<!-- notes: Inline cell editing (Enter saves, Esc cancels), server search, per-column filters, column show/hide, batch select, Import (paste TSV/CSV with preview), detail tabs that keep several records open. Edits, adds and deletes are audit-logged; Import is not. -->

---

## Codes and cascades are automatic

**Create the record; the system numbers and links it.**

- Client codes auto-number; matter codes derive `{client}-{type}-{seq}`
- Renaming a client cascades everywhere — including finance
- Schedule edits reach subscribed calendar feeds

<!-- notes: Never "rename" by creating a duplicate client — the cascade is what keeps finance's name-keyed records consistent. Filings and status reports are views over deliverables; nothing separate to create. -->

---

## Delete semantics

**Archive is soft. Delete is forever.**

- Active deliverable, Deliverables table → **Archive** (status change)
- Archived deliverable, Filings, Status Reports, every other entity → hard delete
- Batch delete warns: "This cannot be undone." It means it.

<!-- notes: The audit log records the deletion, but the data is gone. The Filings and Status Reports tables have no archive step, and on the other tables the single-row dialog is titled "Archive" but deletes. When in doubt, archive a deliverable or deactivate a person instead. -->

---

## Finalizing — the admin half of work product

**Partner-approved drafts become signed, filed-ready PDFs here.**

![Finalize queue](../images/admin/finalize.png)

<!-- notes: Queue = everything Pre-finalized, status reports included. Pipeline: AI proofread (mechanics only; needs Document analysis, skipped without it) → your review → optional annexes (auto-labelled "Annex A -") → clean DOCX + signed PDF with stored signature images (needs Word to PDF; without it Finalize errors, after the clean Word file is already saved as a new version) → version bump → Outbox → drafters and reviewers notified → SharePoint mirror when the firm has it. Manual uploads already-finished files and skips all of that. -->

---

## Where finalize sits in the arc

**You are the bridge from approval to dispatch.**

```mermaid
flowchart LR
    PF["Pre-finalized<br/>(partner approved)"] --> FIN["You: Finalize<br/>proofread + sign"]
    FIN --> O[Outbox] --> FS[Filed or Sent out]
    FS --> FC["You: upload the<br/>stamped filed copy"]
```

<!-- notes: Missing-signature warnings mean a signatory has no signature image under Signatures — upload it there first. The stamped filed copy goes on the deliverable's Filed Version card. -->

---

## Portal accounts

**Invite, resend, revoke — and preview what they see.**

![Portal users](../images/admin/portal-users.png)

<!-- notes: Invite from the client's page (magic-link email; check spam — iCloud especially). Resend kills the old link. Revoke deletes the account permanently. Portal Previews opens any client's exact read-only view. -->

---

## Team accounts

**Add User creates the person and their login in one go.**

![User management](../images/admin/users.png)

<!-- notes: super_user-only page. Add User takes a password (6+ characters), so the new member signs in straight away. Set Password is the "forgot my password" answer — immediate and audit-logged — and also gives a login to an active member without one. Deactivating the Active toggle blocks sign-in instantly. Liaison roles are assigned here too, as long as Liaison is installed. -->

---

## Prospects & parties

**Intake pipeline + the registry that powers conflict checks.**

- Prospects kanban: Lead → … → Engaged / Declined
- Website submissions: Convert or Dismiss
- Parties registry current = conflict checks trustworthy

<!-- notes: Same kanban partners use. The parties registry is unglamorous and load-bearing — every intake conflict check reads it. -->

---

## Firm settings

**One page for everything that sets up the firm.**

- Dropdown Options: every list in the app, incl. matter-type codes
- SLA Rules: flag overdue/idle work, notify or reroute
- Integrations: SharePoint mirroring status

<!-- notes: /admin/settings groups the setup pages: Lists, Wording, Rules, Firm identity, Accounts, Integrations, Audit log — each entry only for roles that may open it and firms with the app behind it (Portal Users needs the Client Portal, Integrations needs SharePoint, Trademark report wording needs Trademarks). Enum renames don't rewrite history — old rows keep old text. SLA rules run every day at 7:00 AM, closing breaches that no longer hold; "Run now" evaluates on demand. Templates page feeds the Document Generator (AI + placeholder kinds). -->

---

## The audit log

**"Who changed this?" always has an answer.**

![Audit log](../images/admin/audit-log.png)

<!-- notes: Time (Manila), who (System for automatic jobs; an app's work as "<App> (app)"), action, record, old → new for a field change. Search by record name or person; filter by entity, action (create/update/delete/status change/login/password events/portal actions), date range. App entries aren't in the entity filter — search the app's name. -->

---

## Liaison Command

**Full chief powers from your own area.**

- Assign, edit, reassign, reschedule, delete errands
- Completion posts money — read the liaison guide first
- Completed errands cannot be reopened here; don't change one in the Errands table either

<!-- notes: The one rule that matters: never delete a completed errand — its posted reimbursement and client expense would be stranded. Finance reverses the money first. -->

---

## Apps: ask, don't install

**A partner decides what leaves the firm.**

- More → Apps → **Ask a partner to install** → note → send
- **Withdraw request** under **Requests** while it waits; you're told the answer
- **Remove** needs no approval — it stops at once for everyone
- **Blocked** apps can't be asked for, only removed
- Practice areas can be removed too; records stay. Not Liaison while liaison staff are active

<!-- notes: Installing an app sends firm data to someone new (Anthropic, Voyage, your clients through the portal), so it is a partner's decision in their own name — or any lawyer's, in a firm with no active partner. super_user never approves. Records stay when an app is removed; reinstalling needs a partner again. The Developer API and Connected apps can't be removed while apps that ride on them are installed. -->

---

## Your firm's own apps: keys

- Apps → **Developer API** → **New internal app** → a partner approves it
- Its page → **Keys** → **New key**: copy it now, it is shown **once**; it expires (30, 90, 180 days or a year)
- **Rotate** (optionally 24 hours of overlap) · **Revoke** stops it at once
- Its work is in the audit log as "<App> (app)"
- **Webhooks** → **New endpoint** on an approved address (no screen approves an address for an internal app yet); the secret is shown **once**
- **Deliveries**: Delivered · Failed, will retry · Gave up (**Send again**) · Not sent · Blocked

---

## Apps from outside your firm

- **Apps → Catalog** lists apps and content packs from the catalogs your Lumilex trusts (empty if none): **Verified** or **Not reviewed**
- The app sends you to Lumilex: check the **address in bold** and **Verified** or **Not reviewed**
- You **Ask a partner to approve**; once approved, a partner connects it from the app
- **Connected apps** → **Check** reads a manifest address and lists what's wrong
- **Asks for more**: it keeps what was approved until a partner approves again
- **Suspended**: a trusted catalog revoked its version; its access stopped — remove it
- **Your own connection** → **Disconnect from me** stops it acting as you at once
- Agents suggest on **Suggestions**: **Accept** acts as you, **Dismiss** asks why
- An app's agents → its page → **Its agents** → **Paused** or **Off**; removing the app lapses its waiting suggestions

---

## What happens on its own

**The robots' half of your job.**

- File analysis in minutes (with Document analysis)
- SharePoint mirror on finalize/receipt (with SharePoint) · calendar feeds pick up edits
- SLA rules at 7:00 AM · codes assigned, renames cascaded
- 60-day matter auto-archive

<!-- notes: Master schedule in the Basics guide. If a record changed with no audit-log author, it was a system job. -->

---

## What you cannot undo

**The short list to respect.**

- Hard **Delete** on any table · deleting errands (worst on completed ones)
- **Revoke** portal access · **Resend** (old link dies)
- **Finalize** · **Set Password** (immediate)
- Delete a Library handbook page
- **Remove** an app (off for everyone at once) · **Revoke** an API key
- Close the new-key dialog (never shown again) · **Remove** a webhook endpoint

<!-- notes: Finalize is irreversible in the workflow sense — it bumps the version and moves the deliverable forward to Outbox; new versions can still be uploaded, but there's no un-finalize. -->

---

## When something looks wrong

**Usual suspects first.**

- Missing signature warning → Signatures page
- Finalize errors before the PDF → no Word to PDF: use **Manual**
- Member can't sign in → inactive, or a super_user runs Set Password
- Dropdown missing a value → Dropdown Options

<!-- notes: Full list in the guide. Cheatsheet: docs/guides/cheatsheets/admin.md. -->

_Last verified against commit `3e5117a9` on 2026-12-03._
