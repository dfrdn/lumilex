# Lumilex — Everyone's Cheatsheet

Full guide: [The Basics](../common.md) · All times Manila, all amounts ₱

## Daily basics

| Task | Path → action |
|---|---|
| Sign in | `/login` → email + password (forgot? ask a partner or admin — no self-serve reset) |
| Check what's due | `/dashboard` → **Needs attention**, **Up next**, **Today's schedule**, **My deliverables** |
| Find any page | sidebar → **More** (search, every page you can open) · **Customize** to pin / hide / reset links |
| File leave / reimbursement / feedback | `/dashboard` → **Requests** menu → track in **My Requests** |
| Search (jump to a thing) | **⌘K** (Dashboard and Finance headers) → Navigate mode |
| Search (find a document) | **⌘K** → Search mode, or Search (`/dashboard/search`) — **Exact** matches first; quote a phrase |
| Firm guides, policies, codes, Rules of Court | Library (`/dashboard/library`) |
| PH case law | Search → **Jurisprudence** tab (juris.ph — verify before citing) |
| Change password / photo / nickname | your picture (top right) → **My Settings** → **Security** / **Profile** tab |
| Enable push | Settings → **Notifications** → **Browser push notifications** (off by default; only if your firm installed Push) → **Send test push** |
| Calendar in Outlook / Google / Apple | Settings → **Calendar feed** → **Create my feed link** → **Copy** → subscribe · treat the link like a password |
| Mute a noisy matter | bell → hover group → bell-off icon; unmute in Settings → **Notifications** → **Muted items** |
| See what a client sees | All Clients → **Portal previews** (partner/admin) → opens read-only client portal |
| See what's installed / what it sends out | **More** → **Apps** · partner: **Install** · admin: **Ask a partner to install** · partner or admin: **Remove** |
| An app suggests a task or deadline | **Suggestions** → **Accept** / **Edit and accept** / **Dismiss** — accepting acts as you |
| Connect an outside app as yourself | from the app → **Connect for myself** (once a partner installed it; not for the liaison roles) · end it: Apps → the app → **Your own connection** → **Disconnect from me** |

## Notifications

| Tier | What | Where |
|---|---|---|
| Action | assignments, deadlines, mentions, hearings | **For you** tab — counts in the red badge |
| FYI | status changes, client uploads | **FYI** tab — silent |

## Happens on its own

| When | What |
|---|---|
| minutes after upload | with Document analysis: AI file summary appears; document becomes searchable (scans too — their text is read) |
| 5:45 AM | reminders hit the bell: deliverables due today/tomorrow (open work only), hearings and meetings today/tomorrow |
| 7:00 AM | SLA rules checked; breaches show in My Matters' SLA box |
| 6:00 AM Mon–Fri | briefer email (skipped if there is nothing to report) |
| 6:00 AM / every 6 hours | stale matter briefs refresh (with Document analysis) / health scores refresh |
| daily 10:00 AM | matters idle 60 days auto-archive (any work reactivates) |
| minutes after finalize/receipt | SharePoint mirror copies (best-effort) |
| when your calendar app checks (usually hours) | schedule changes reach your subscribed calendar feed |
| within about a minute | an internal or connected app your firm approved is told of the events a partner approved — only about records it could read anyway |
| daily, about 2:30 AM | each connected app's description is re-read: asking for more waits for a partner; asking for less shrinks it at once |
| daily, about 2:00 AM | the app catalogs are re-read; a version a catalog revokes may be suspended overnight |
| when you open a record with an app's panel | that app learns which record is open and may read it **as you** for five minutes — read-only, that record only ("From \<address\>" means outside software) |

## ⚠️ Cannot undo

- **Mark all read** on the bell · **muting deletes** that entity's existing notifications
- Revoking a client's portal access (account deleted) · resending an invite kills the old link
- **Disconnect from me** on an app you connected for yourself — it stops acting as you at once; connecting again starts a new grant
- **Replace link** on your calendar feed — the old link stops updating everywhere; re-subscribe with the new one
- **Remove** an app — it stops at once for everyone; what it already sent stays with the recipient

## Looks wrong?

- File shows **Needs re-upload** → pre-migration relic; upload the original again
- Citation "not found in juris.ph" → check the citation; if all show unchecked, the service is down
- Dashboard number lags an edit → ~30 s snapshot; navigate and it catches up · a widget says "Couldn't load" → reload
- A page isn't in the sidebar → **More** (its **Find a page** box), or ⌘K search on the Dashboard and Finance
- SharePoint copy missing → best-effort mirror; the in-app file is authoritative

_Last verified against commit `3e5117a9` on 2026-12-03._
