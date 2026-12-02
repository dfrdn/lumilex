# Lumilex for Liaison Officers

This guide is for the `liaison_officer` and `chief_liaison_officer` roles — the team that physically files pleadings, serves documents, and runs errands to courts and agencies. Sections marked **Chief only** apply to the chief liaison officer (admins have the same errand-management powers from their own area). Shared basics — signing in, notifications, chat, settings — are in [The Basics](common.md).

Where you land: liaison officers land on **My Errands** (`/liaison/my-errands`); the chief lands on the **Liaison Command Center** (`/liaison`). Everything you use lives in the Liaison area. Its sidebar gives you **My Errands** (the chief also has **Command Center** and **Liaison Schedule**), then under **Workspace** the **Firm Calendar**, **My DTR**, **My Requests** and **Settings**. The header carries **Chat** (with your unread count), the notification bell and your picture. **More** (`/liaison/more`) at the foot of the sidebar lists every page you can open, including **Apps**. The sidebar folds and can be customized (pin, hide, reorder, reset) as described in [The Basics](common.md#finding-your-way-around).

The lawyers' Dashboard is not part of your area. A link someone sends you to a deliverable opens as usual; a link to one of the Dashboard's personal pages (calendar, DTR, requests, settings, More, Apps) opens your own Liaison copy of it instead, and a Dashboard chat link opens the chat page.

## Contents

- [The errand loop](#the-errand-loop)
- [My Errands](#my-errands)
- [Completing an errand](#completing-an-errand)
- [Liaison Command Center (Chief only)](#liaison-command-center-chief-only)
- [My DTR](#my-dtr)
- [My Requests](#my-requests)
- [Everything else in your area](#everything-else-in-your-area)
- [Irreversible actions](#irreversible-actions)
- [What happens on its own](#what-happens-on-its-own)
- [When something looks wrong](#when-something-looks-wrong)

---

## The errand loop

One errand, end to end — including what it does to the firm's money, which is the part that makes completion accuracy matter:

1. The **chief** (or an admin) assigns an errand: what to do, for which client and matter, optionally linked to the deliverable being filed, usually with a **destination zone** and a scheduled date. The errand's *deadline* comes from the linked deliverable automatically. Assigning sends no notification — the errand simply appears on the officer's My Errands.
2. The assigned officer sees it on **My Errands** and marks it **in progress** when they head out.
3. On return, the officer **completes** it, confirming the actual transportation cost (pre-filled from the zone's internal tariff) and adding a note.
4. Completion posts **two financial records at once**:
   - a **Transportation reimbursement** for the officer (what the firm pays you back) at the internal rate, or the amount you entered;
   - a **client-billable expense** on the matter (what the client is charged) at the zone's **external rate** — or at the amount you were reimbursed if the errand is set to "no markup". Without no markup, if there is no destination zone or the zone has no external rate, no client expense is posted. The dialog tells you which before you confirm.
5. Finance pays out the reimbursement, and the expense rides the client's invoice for that month. The **Liaison Errand Costs** report shows finance both sides and the margin between them.

```mermaid
flowchart TD
    A["Chief assigns errand<br/>client + matter + zone + schedule"] --> B["Officer: My Errands"]
    B -->|Mark in progress| C[Out on the errand]
    C -->|Complete + confirm cost| D{Completion posts}
    D --> R["Reimbursement to officer<br/>(internal zone rate)"]
    D --> E["Client-billable expense<br/>(external zone rate, or no-markup)"]
    R --> F["Finance: Reimbursements<br/>→ Mark Reimbursed"]
    E --> G["Client's invoice<br/>for that month"]
    A -.->|deadline inherited| DL["Linked deliverable's due date"]
```

The **zones and their two rates** (internal vs external) are maintained by finance, not by the liaison team. If a destination is missing or a rate looks off, tell finance — they edit the Transportation Tariff.

## My Errands

`/liaison/my-errands` — your day at a glance. Only the errands assigned to you are listed.

![My Errands with the day's stat cards and errand list](images/liaison/my-errands.png)

- Stat cards: **Today**, **Overdue**, **Rest of this week**, **Completed last 7 days**. "Overdue" means the *scheduled* date has passed and the errand is still open.
- Sections: **Today** and **Overdue** (each shown only when it has something in it), then **All Errands**. Each list has **Open / Completed / All** pills, starting on Open.
- Each errand shows its title and purpose, the matter, priority, **Destination** (zone and the internal rate you'll be reimbursed), the **Scheduled** date, and the **Due** date (inherited from the linked deliverable — hover it: "No deliverable linked — no deadline" means there is no hard deadline).
- Your two actions: **Mark in progress** (the play button, on a pending errand) and **Complete** (on any open errand). Only the chief or an admin can edit, reassign, or reschedule an errand — if something's wrong with yours, message the chief.
- **Your Record**, below the list: errands assigned all time, completed, your completion rate, completed this month, a completed-by-month chart and your most-visited destinations. Cancelled errands don't count against your completion rate.
- **File Leave**, **File Reimbursement** and **Submit Feedback** (top right) open the same forms as My Requests.

Statuses: **pending → in progress → completed**, or **cancelled**. The Command Center has no cancel button; an errand is cancelled from the Admin area's **Errands** table.

## Completing an errand

Click **Complete** on your errand (the numbers below match the callouts in the screenshot):

![The Complete Errand dialog, with callouts 1–4 marking the reimbursement amount, the no-markup checkbox, the completion note, and Mark Completed](images/liaison/complete-modal.png)

1. **Liaison reimbursement — internal (PHP)** is pre-filled with the zone's tariff. Change it if the actual cost differed — and if you do, you must fill in **"Why is the amount different from the tariff?"**
2. **"Bill the client at the internal rate (no markup)"** starts as the chief set it at assignment; you can change it here. Below it the dialog states exactly what the client will be charged, or that the errand isn't billed to a client.
3. Add a **Completion note** (optional — what happened: received copy stamped, office closed, etc.).
4. Click **Mark Completed**.

That single click posts your reimbursement **and** the client's expense (see [the loop](#the-errand-loop)). Because money moves:

- ⚠️ **A completed errand cannot be reopened or edited** from the liaison screens. If something was wrong, tell the chief and finance — finance has to reverse the posted records first.
- Both records are dated on the errand's **scheduled** day (the completion day if it had none), so they land in that day's billing month. Complete errands promptly, before finance bills the month.
- Your reimbursement appears automatically under **My Requests → Reimbursements** — you don't file it separately. Filing a manual Transportation reimbursement for the same trip would double it.
- Only the officer an errand is assigned to gets the **Complete** button — the chief, too, only on errands assigned to the chief. Nobody can complete an errand for you from the screens, so complete it yourself once you're able.

## Liaison Command Center (Chief only)

`/liaison` — the chief's dispatch board (admins have the identical board at their **Liaison Command** page, `/admin/liaison-command`).

![The Liaison Command Center with per-officer load cards and the errand table](images/liaison/command-center.png)

- **Per-officer cards** show each officer's open errand count, the chief's included — your load-balancing view.
- **Assign Errand** opens the assignment form:
  1. **Title** — the instruction ("File Position Paper at MTC Quezon City").
  2. **Assign to** — an active liaison officer, or the chief.
  3. **Priority** — Low / Normal / High.
  4. **Destination** — the transportation zone (shows the internal rate).
  5. **"Bill client at internal rate (no markup)"** — tick to charge the client the actual cost instead of the external rate.
  6. **Scheduled For** — the day the errand should happen. The *deadline* is inherited from the linked deliverable, not entered here.
  7. **Client** and **Matter** (required), and optionally the **Related Deliverable** being filed (it must be on that matter).
  8. **Purpose** and **Additional Notes**.
- On the table, the chief can **reassign** (click the assignee) and **reschedule** (click the date) an open errand, **Edit** any errand not yet completed, and ⚠️ **Delete** any errand (permanent). Filter pills: **Open / Completed / All**.
- Officers mark their own errands in progress and complete them; the Command Center shows **Complete** only on the errands assigned to you.

The read-only **Liaison Schedule** (`/liaison/schedule`, in your sidebar) gives you as chief a "who is going where" view across the team: **Today**, **Next 7 days** or **All scheduled** (which also lists unscheduled errands). Partners, admin and finance see the same schedule from the Dashboard (`/dashboard/liaison-schedule`), so your assignments are visible to the rest of the firm automatically.

## My DTR

`/liaison/my-dtr` — the same time-record screen lawyers use ([full description](lawyer.md#my-dtr--logging-time)). Log your working time with **Add DTR** (task, date, hours, remarks, matter). This is your working time log; the errand system handles transportation money separately.

## My Requests

`/liaison/my-requests` — three tabs:

![My Requests showing the reimbursements tab](images/liaison/my-requests.png)

**File Leave**, **File Reimbursement** and **Submit Feedback** sit at the top of the page.

- **Leaves** — file with **File Leave**; track approval status here (Pending / Approved / Rejected). The partners decide.
- **Reimbursements** — all your expense filings, including the **Transportation rows auto-created by errand completions**. For non-errand expenses (filing fees you advanced, photocopying), click **File Reimbursement** with the category, amount, date, matter, and receipt photos. You can edit or delete your own filings **while they're Pending**; once marked Reimbursed they lock (you can still add receipts).
- **Feedbacks** — messages to the partners, with their responses.

## Everything else in your area

- **Firm Calendar** (`/liaison/calendar`) — the firm-wide calendar: meetings, hearings, filings, deadlines, reviews, leaves and holidays, plus an **Errands** layer that starts switched off. Useful for anticipating filing runs.
- **Chat** (the button in the header) — opens the full chat page. You're in the firm chat like everyone else; matter channels are where lawyers will coordinate filings with you. See [The Basics](common.md#chat).
- **Settings** (`/liaison/settings`) — your own Settings, with the same four tabs as everyone's: **Profile**, **Notifications**, **Calendar feed** and **Security**. See [The Basics](common.md#settings). It is also in the avatar menu (your picture, top right) as **My Settings**, with **Sign out**.
- **Apps** (`/liaison/apps`, under **More**) — every app in your firm's Lumilex, whether it is on, what records it uses, and what it sends outside the firm. You can look; installing, asking for or removing an app is for others (see [The Basics](common.md#finding-your-way-around)). An app's own details page isn't open to the liaison roles, and you can't connect an outside app for yourself.

The Liaison area is itself an app. Every firm starts with it installed, and it can't be removed while any liaison officer or chief liaison officer is active.

## Irreversible actions

| Action | Who | Why it's one-way |
|---|---|---|
| ⚠️ **Mark Completed** on an errand | the assigned officer | posts reimbursement + client expense; cannot be reopened — finance must reverse |
| ⚠️ **Delete** an errand | chief/admin | permanent; deleting a *completed* one strands its posted money records |
| ⚠️ Delete a reimbursement filing | officer | removes the record (only possible while Pending) |

## What happens on its own

- **Errand deadlines** follow the linked deliverable's due date — nobody types them, and a change to the deliverable's date shows on the errand.
- **Completion posts the money** — reimbursement and client expense — with no extra step, dated on the errand's scheduled day.
- **Your reimbursement row appears** in My Requests automatically.
- The **morning briefer email** (6:00 AM weekdays) and **deadline reminders** work the same for you as for everyone — see [The Basics](common.md#notifications). They cover deliverables, hearings and meetings; your errands are not in them, so check My Errands.

## When something looks wrong

- **The pre-filled amount doesn't match what you spent** — change it at completion and explain why in the override note; don't complete with a wrong figure.
- **The destination zone is missing or the rate is outdated** — finance maintains the tariff; ask them before completing.
- **You completed with wrong details** — stop; don't ask for a delete. The chief and finance need to reverse the posted records.
- **An errand shows no due date** — it has no linked deliverable; the scheduled date is the only timing signal.
- **You can't edit your errand** — by design; only the chief or an admin edits. Message the chief.
- **A new errand didn't notify you** — assigning sends no notification; check My Errands.
- **The Liaison area says not found** — the Liaison app is not installed. It can't be removed while anyone active holds a liaison role, so ask an admin whether your role has been changed. Errands and their costs are kept, and a partner (in a firm with no active partner, a lawyer) can install Liaison again.

---

_Last verified against commit `3e5117a9` on 2026-12-03._
