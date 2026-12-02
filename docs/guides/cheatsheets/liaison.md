# Lumilex — Liaison Cheatsheet

Full guide: [Liaison Officers](../liaison.md) · Basics: [common](common.md)

## Officer tasks

| Task | Path → action |
|---|---|
| See today's errands | My Errands (`/liaison/my-errands`) → Today / Overdue / All Errands |
| Start an errand | errand row → **Mark in progress** (play button) |
| Finish an errand | errand row → **Complete** → confirm amount (explain if ≠ tariff) → note → **Mark Completed** |
| Log working time | My DTR (`/liaison/my-dtr`) → **Add DTR** |
| File a non-errand expense | My Requests → **File Reimbursement** (category, amount, receipts) |
| Track your money/leave | My Requests (`/liaison/my-requests`) → Leaves / Reimbursements / Feedbacks |
| Plan around hearings | Firm Calendar (`/liaison/calendar`); switch on **Errands** to see them too |
| See what apps are on | More → **Apps** (`/liaison/apps`) — look only |
| Settings, sign out | sidebar **Settings** (`/liaison/settings`), or your picture (top right) |

## Chief tasks (chief_liaison_officer; admins mirror at `/admin/liaison-command`)

| Task | Path → action |
|---|---|
| Assign an errand | Command Center (`/liaison`) → **Assign Errand** → title, officer, priority, zone, schedule, client+matter, deliverable |
| Rebalance load | table → inline **reassign** (click assignee) / **reschedule** (click date) |
| Fix an errand | table → **Edit** (not on completed errands) |
| Who is going where | Liaison Schedule (`/liaison/schedule`) → Today / Next 7 days / All scheduled |

## Errand statuses

pending → in progress → **completed** (via Complete flow only — terminal) · cancelled (from the Admin area's Errands table).
Due date = linked deliverable's deadline, automatic. No deliverable = no due date. Overdue = scheduled date passed.

## What Complete posts (one click, two ledgers)

1. Your **Transportation reimbursement** (internal zone rate, or what you entered — appears in My Requests by itself; don't file it again).
2. The **client's expense** (external rate, or your amount if no-markup; without no-markup, nothing when the zone has no external rate) → the client's invoice for that month.

Both are dated on the errand's **scheduled** day (completion day if none) — complete promptly.

## Happens on its own

Reimbursement row auto-created on completion · errand due dates follow the deliverable · your schedule visible firm-wide (Liaison Schedule) · no notification on assignment and no errands in the briefer — check My Errands.

## ⚠️ Cannot undo

**Mark Completed** (money posts; finance must reverse — never ask for a delete) · chief **Delete** errand (permanent) · deleting your reimbursement filing (pending only).

## Looks wrong?

Amount ≠ what you spent → change it at completion + write the override note · zone missing / rate stale → finance owns the Transportation Tariff · wrong details after completing → tell chief + finance; don't delete · can't edit your errand → only the chief or an admin can; message the chief · Liaison area "not found" → ask an admin whether your role changed.

_Last verified against commit `3e5117a9` on 2026-12-03._
