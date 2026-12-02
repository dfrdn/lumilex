# Lumilex — One System for the Whole Firm

**A firm-wide introduction for every role.**
Orientation deck · every role

<!-- notes: Kickoff / new-hire orientation deck. 15 minutes. Every role gets a deeper, role-specific session afterwards — this one establishes the shared mental model. -->

---

## What Lumilex is

**The single place where the firm's work lives — if it isn't in Lumilex, it didn't happen.**

- Matters, deadlines, documents, time, billing
- Chat, notifications, and the apps your firm installs
- One login, one system of record

<!-- notes: Lumilex replaces the patchwork a firm keeps its work in today. Everything renders in Manila time and pesos. The point to land: this is not "another tool" alongside the real work — it IS the record of the work, and billing, client reporting, and analytics all read from it. -->

---

## A core, and apps on top

**Everything in Lumilex is an app. Some are always on; the rest are the firm's choice.**

- **System apps** — matters, deliverables, calendar, billing, chat — always on
- **Practice areas** (Liaison, Cases, Corporate Secretary, Trademarks), plus Prospects & proposals and the Library — come installed
- **Everything else** — the client portal, push, SharePoint, every AI feature — only when a partner approves it
- The **Apps** page shows what is on and what each app sends outside the firm

<!-- notes: A partner installs an app after reading what it sends out, and their name is recorded with the approval. An admin can ask a partner to install one; in a firm with no active partner, any lawyer installs. The super_user account never approves an app. Removing an app needs no approval (a partner, an admin, or a lawyer in a firm with no partner): it stops at once, records stay, and what it already sent stays with whoever received it. A practice area can be removed if the firm doesn't use it — Liaison not while anyone holds a liaison role. If a screen from these decks isn't in your Lumilex, your firm doesn't have that app; the guide isn't out of date. -->

---

## Everyone lands where they work

**Sign in once; the system routes you by role.**

- Lawyers & partners → Dashboard
- Finance → Finance area · Admin → Admin area
- Liaison team → errand screens
- Clients → their own portal (email link, no password), when the firm has it

<!-- notes: /login with firm email + password. No self-serve password reset — ask an admin or a partner to arrange one. Clients never see this screen; when the firm has installed the Client Portal, invited clients sign in to it with an emailed link. -->

---

## One matter, every role

**Each role touches the same matter at a different point — Lumilex is the hand-off.**

```mermaid
flowchart LR
    P["Partner<br/>intake & assignment"] --> L["Lawyer<br/>drafting & review"]
    L --> A["Admin<br/>finalize & records"]
    A --> LO["Liaison<br/>files it at court"]
    L --> F["Finance<br/>time → invoice"]
    A --> C["Client portal<br/>sees progress"]
```

<!-- notes: This is the deck's core slide. A pleading drafted by an associate is reviewed by a partner, finalized and signed by admin, physically filed by a liaison officer, billed by finance, and — where the firm has the Client Portal — appears in the client's portal, all as one record moving through the system, never as email attachments. -->

---

## The workday rhythm

**Work from the Dashboard, log time as you go.**

- **Needs attention**, **Up next**, **Today's schedule**, **My deliverables**
- Marking a hearing attended opens a pre-filled time entry
- Anything not in the sidebar is under **More**

<!-- notes: The time-entry prompts after hearings/meetings/handoffs are why the firm's DTR mostly writes itself — accept them. -->

---

## Documents in one place

**Every document lands on its matter, and is found by its name.**

```mermaid
flowchart LR
    U[Upload / portal] --> S[Stored on the matter]
    S -.->|Document analysis| AI["AI summary + details<br/>(minutes)"]
    AI -.->|Search| SRCH[Findable by meaning]
    S -.->|SharePoint| SP[SharePoint copy]
```

<!-- notes: Uploads by lawyers and client portal uploads funnel to the same place. The dotted steps happen only for the apps the firm has installed: with Document analysis, a summary and extracted parties, dates and deadlines within minutes, and case citations checked against juris.ph; with Search, findable by meaning; with SharePoint, a copy in the firm's folders. Without them the document is simply stored, and still found by its name. -->

---

## How things reach you

**Notifications, the morning briefer — and your own calendar app.**

- Assignments, mentions, deadlines and uploads raise notifications
- Weekday 6:00 AM briefer email with your day
- Each person can subscribe their calendar app to a personal feed

<!-- notes: Lumilex does not read the firm's mailbox. Notifications are tiered action vs FYI, carried by the bell, web push where the firm has installed Push and you turned it on, and the weekday 6 AM briefer. Hearings, meetings and deadlines reach Outlook, Google or Apple Calendar through a per-person subscription link created in Settings — one-way, and refreshed on the calendar app's own schedule. -->

---

## The case file keeps itself current

**Where the firm has installed the AI apps, matter briefs and health scores maintain themselves.**

- Brief: the story so far, refreshed after new activity
- Health: 0–100 score + Healthy / Needs attention / At risk, every 6 hours
- Drafting Studio, Red Team, Search — each its own app

<!-- notes: Briefs, health scores and Affidavit Review come with Document analysis. The health score is computed from concrete signals (overdue items, idle days, missed hearings); the AI writes the narrative. Every AI feature is off until a partner installs it, and each is a separate decision: using AI on your own drafts is different from letting one answer your clients. Everything AI-drafted is a first draft: review before filing, verify citations before citing. -->

---

## Time becomes money in one pipeline

**Logged hours flow to finance, two partners sign off, invoices go out — one chain.**

```mermaid
flowchart LR
    DTR[Lawyer hours + expenses] --> B[Finance curates bundle]
    B --> MP{Managing partner<br/>approves}
    MP --> RP{Relationship partner<br/>clears}
    RP --> INV["Invoice<br/>(+12% VAT where registered)"]
    INV --> PAY[Payments & balances]
```

<!-- notes: Finance edits/excludes/waives entries without ever touching the lawyer's original record. Clearance generates the draft invoice; sending is the irreversible moment. VAT-registered invoices add 12% on top of fees and expenses. Remind lawyers: invoice remarks come from DTR remarks — write them client-ready. -->

---

## Notifications respect your attention

**Two tiers: things to do, and things to know.**

- Red badge counts unread **action** items only
- FYI arrives silently in its own tab
- Mute any matter or deliverable; morning briefer at 6:00 AM
- Push is opt-in, where the firm has installed it

<!-- notes: Muting removes that entity's existing bell items (they don't come back on unmute) and silences future ones (in-app and push). The weekday 6 AM briefer email lists your deadlines, hearings and meetings — skipped entirely on empty days. -->

---

## Clients see a curated window

**Where the firm has installed the Client Portal, clients see their matters, files, schedule, invoices — and only the companies and marks you switch on.**

- Magic-link sign-in, invited by the firm
- They can upload documents and fulfill requests
- Partners/admins can preview any client's exact view

<!-- notes: Clients see completed work only in its "Filed version", the files the firm shared, status reports and marked exhibits — never Internal deliverables, work in progress, or the team's AI brief. A company or trademark appears only when its Client portal switch is on and one of the client's matters covers it, and a client is never shown an item as late — overdue work reads as in progress. Revoking portal access is permanent. The "Your legal team" card uses the separate portal headshot from Settings. -->

---

## What you cannot undo

**A short list — know it.**

- Sending an invoice or follow-up email
- Marking work Filed/Sent Out · archiving mid-review
- Completing an errand (money posts)
- Deleting records · revoking portal access
- Installing an app (what it sent stays sent)

<!-- notes: Each role deck expands its own list. The general rule: Lumilex makes almost everything reversible in-app — these exceptions are exactly where to slow down. Removing an app stops it at once; bringing it back needs a partner's approval again. -->

---

## Where to get help

**Read the guide, pin the cheatsheet, ask in chat.**

- Per-role guides: `docs/guides/`
- One-page cheatsheets for beside your monitor
- "Looks wrong?" sections cover the common surprises

<!-- notes: The guides are versioned with the code and updated when features ship — the footer of every page shows the commit it was verified against. If the system and the guide disagree, say so in chat; that's a bug in one of them. -->

_Last verified against commit `3e5117a9` on 2026-12-03._
