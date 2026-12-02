# Lumilex for Liaison Officers

**Errands, filings, and the money they move.**
Training deck · `liaison_officer` and `chief_liaison_officer`

<!-- notes: 25-minute session. Full reference: docs/guides/liaison.md. Chief-only slides are marked; admins have the same errand powers from their own area. -->

---

## Where you land

**Officers land on My Errands; the chief lands on the Command Center.**

- Sidebar: Firm Calendar, My DTR, My Requests, Settings
- **Chat** is the header button; **More** lists every page, Apps included

<!-- notes: Everything you use lives in the Liaison area, including your own Settings (/liaison/settings) and, for the chief, the Liaison Schedule (/liaison/schedule). A link to one of the Dashboard's personal pages opens your Liaison copy instead; deliverable links open as usual. The avatar menu (your picture) also has My Settings and Sign out. Apps (/liaison/apps) shows what is on in the firm's Lumilex and what each app sends outside the firm — liaison roles can look, not install or ask. Liaison is itself an app; it can't be removed while anyone active holds a liaison role. -->

---

## My Errands — your day

**Today, Overdue, and everything else.**

![My Errands](../images/liaison/my-errands.png)

<!-- notes: Stat cards: Today / Overdue / Rest of this week / Completed last 7 days. Overdue means the scheduled date has passed. Each errand shows destination zone with the internal rate you'll be reimbursed, the schedule, and the due date inherited from the linked deliverable. Below the list, Your Record shows your completion rate and most-visited destinations. Assigning an errand sends no notification — the list is where new errands show up. -->

---

## The errand loop

**Assignment to invoice, in one diagram.**

```mermaid
flowchart TD
    A[Chief assigns] --> B[You: Mark in progress]
    B --> C[You: Complete + confirm cost]
    C --> R["Your reimbursement<br/>(internal rate)"]
    C --> E["Client's expense<br/>(external rate)"]
    R --> F[Finance pays you back]
    E --> I[Client's invoice for that month]
```

<!-- notes: This is the whole role on one slide. The dual tariff — internal (what you're reimbursed) vs external (what the client is billed) — is maintained by finance, not by the liaison team. -->

---

## The dual tariff

**Every destination zone carries two rates.**

```mermaid
flowchart LR
    Z[Transportation zone] --> IR["Internal rate<br/>what YOU are reimbursed"]
    Z --> ER["External rate<br/>what the CLIENT is billed"]
    ER -.->|no-markup flag| IR
```

<!-- notes: Finance maintains both rates on the Transportation Tariff page. The no-markup flag charges the client the actual internal cost instead of the marked-up external rate. If a zone is missing or a rate looks stale, tell finance before completing. -->

---

## Statuses

**pending → in progress → completed. That's it.**

- Only you can mark your errand in progress / complete
- Only the chief (or an admin) edits, reassigns, reschedules
- Due dates come from the linked deliverable — automatic

<!-- notes: "No deliverable linked — no deadline" means the scheduled date is the only timing signal. If something's wrong with your errand, message the chief; you can't edit it yourself. Cancelling is done from the Admin area's Errands table, not the Command Center. -->

---

## Completing — the money moment

**One click posts two ledgers. Get the amount right.**

![Complete Errand dialog with numbered callouts](../images/liaison/complete-modal.png)

<!-- notes: Callouts: 1 reimbursement amount (pre-filled from zone tariff — change if reality differed, and the override note becomes required), 2 no-markup checkbox (starts as the chief set it; you can change it), 3 completion note (optional), 4 Mark Completed. The dialog states exactly what the client will be charged, or that the errand isn't client-billed. -->

---

## After you complete

**Everything downstream is automatic.**

- Your Transportation reimbursement appears in My Requests
- **Don't file it again** — that would double it
- Both records are dated on the errand's scheduled day — complete promptly

<!-- notes: Both records carry the errand's scheduled date (the completion day if it had none), so the expense lands in that day's billing month. Complete before finance bills the month. Finance's Liaison Errand Costs report shows both sides plus margin. -->

---

## ⚠️ Completed is final

**A completed errand cannot be reopened.**

- Wrong details? Tell the chief **and** finance
- Finance reverses the posted money first
- Never ask for a delete — it strands the records

<!-- notes: The liaison screens block reopening or cancelling a completed errand precisely to protect the posted ledgers. This is the single most important slide for officers. -->

---

# Chief only

**Dispatch and oversight.**

<!-- notes: Section divider. Everything from here: chief_liaison_officer (and admins via Liaison Command). -->

---

## The Command Center

**Per-officer load, one assign button, inline fixes.**

![Command Center](../images/liaison/command-center.png)

<!-- notes: Officer cards show open-errand counts for load balancing, the chief's included. Table supports inline reassign (click the assignee) and reschedule (click the date) on open errands. Filter pills: Open / Completed / All. -->

---

## Assigning well

**The form encodes the billing decision up front.**

- Title = the instruction ("File Position Paper at MTC QC")
- Zone picker shows the internal rate
- "Bill client at internal rate (no markup)" when appropriate
- Client + matter required; deliverable link carries the deadline

<!-- notes: The no-markup checkbox at assignment pre-sets the completion dialog. Linking the deliverable is what gives the errand a real due date. -->

---

## Chief cautions

**Use these carefully.**

- ⚠️ **Delete** is permanent — don't use it on a completed errand (it strands the posted money)
- You complete only errands assigned to you
- Your schedule is visible firm-wide (Liaison Schedule)

<!-- notes: Delete works on any errand, completed ones included — which strands their posted money records, so don't. Complete appears only on the errands assigned to the viewer; nobody can complete an officer's errand for them from the screens. Partners, admin, and finance see the read-only "who is going where" view — assignments are firm-visible by design. -->

---

## Beyond errands

**Time, money, leave — same tools as everyone.**

- My DTR: log working time with Add DTR
- My Requests: leaves, reimbursements, feedback
- Reimbursements editable only while Pending

<!-- notes: Non-errand expenses (filing fees advanced, photocopying) are filed manually with receipts. Errand transport is never filed manually — completion did it. -->

---

## My Requests

**Your leaves, your money, your feedback — one page.**

![My Requests](../images/liaison/my-requests.png)

<!-- notes: Three tabs. The Reimbursements tab is where errand-completion Transportation rows appear automatically, alongside anything you filed by hand. Leave status: Pending → Approved / Rejected, decided by partners. -->

---

## Planning your runs

**The Firm Calendar shows what's coming before it's assigned.**

- Hearings, meetings, filings and deadlines, firm-wide
- An Errands layer you can switch on
- Anticipate filing runs; cluster destinations

<!-- notes: Partners, admin and finance see the Liaison Schedule too, so keeping scheduled dates realistic matters beyond the liaison team. -->

---

## Chat is where filings get coordinated

**Matter channels are the firm's hallway.**

- Lawyers will @mention you about filings
- @mentions push to your phone — if your firm installed Push and you turned it on

<!-- notes: Push rules: every DM message pushes; channel messages only when you're @mentioned. In the Liaison area the Chat button opens the full chat page. -->

---

## What happens on its own

**The system's half.**

- Reimbursement row on completion · due dates inherited
- Records dated to the errand's scheduled day
- 6:00 AM weekday briefer email — errands aren't in it

<!-- notes: Notifications work the same as for everyone — see the Basics guide and the common cheatsheet. The briefer and reminders cover deliverables, hearings and meetings; check My Errands for errands. -->

---

## What you cannot undo

**Three things.**

- ⚠️ Mark Completed (money posts)
- ⚠️ Chief's Delete (permanent)
- ⚠️ Deleting your own pending reimbursement filing

<!-- notes: An open errand stays editable by the chief; posted money is reversed by finance. -->

---

## When something looks wrong

**Speak up before completing, not after.**

- Amount ≠ reality → change it + override note
- Zone missing / rate stale → finance owns the tariff
- Completed with wrong details → chief + finance, no deletes

<!-- notes: Full list in the guide. Cheatsheet for the monitor: docs/guides/cheatsheets/liaison.md. -->

_Last verified against commit `3e5117a9` on 2026-12-03._
