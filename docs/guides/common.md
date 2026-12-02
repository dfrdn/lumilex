# Lumilex — The Basics Everyone Needs

This chapter covers everything that works the same no matter your role: signing in, finding your way around, the dashboard, notifications, chat, comments, files, search, the client portal, your settings, and the apps your firm installs. Your role guide ([Lawyers & Partners](lawyer.md), [Finance](finance.md), [Admin](admin.md), [Liaison](liaison.md)) links back here instead of repeating it.

Everything in Lumilex renders in Philippine time (Asia/Manila) and Philippine pesos (₱). When the guide says "6:00 AM", that is Manila time.

**Some of what follows may not be installed for your firm.** Everything in Lumilex is an app, listed on the [Apps page](#finding-your-way-around). The system apps (matters, deliverables, calendar, billing, chat and the rest) are always on. The practice areas — Liaison, Cases, Corporate Secretary, Trademarks, Prospects & proposals and the Library — come installed, but a partner or an admin may remove one the firm doesn't use; its pages then disappear and its records are kept. The rest are installed only when a partner approves them: the Client Portal, Push notifications, SharePoint, Word to PDF, Issuances, the Developer API and Connected apps among them.

**Every AI feature is off until a partner installs it.** Document analysis (with Affidavit Review, which shares its switch), Search, the Assistant, the Drafting Studio, Red Team, Issuances and Portal chat (the AI answers clients get in the portal) are each off by default. They are separate on purpose: using AI on your own drafts is a different decision from letting one answer your clients, and reading a document is a different decision from storing a searchable copy of it. A partner installs them from the Apps page (in a firm with no active partner, any lawyer); an admin can ask a partner to. Where one is not installed you will not see its screens, buttons, or menu entries — only its card on the Apps page, marked **Not installed** (or **Off**, with the reason, when it isn't available to your firm yet).

If a screen or button described here isn't in your Lumilex, your firm doesn't have that one — the guide isn't out of date, and there is nothing you need to do. The Apps page says what is installed; ask a partner or an administrator if you think something should be there.

## Contents

- [Signing in](#signing-in)
- [Finding your way around](#finding-your-way-around)
- [The dashboard](#the-dashboard)
- [Confirmations and alerts](#confirmations-and-alerts)
- [Notifications](#notifications)
- [Chat](#chat)
- [Comments and reactions](#comments-and-reactions)
- [Files](#files)
- [Search and Library](#search-and-library)
- [The client portal](#the-client-portal)
- [Settings](#settings)
- [Apps you connect for yourself](#apps-you-connect-for-yourself)
- [App panels and actions](#app-panels-and-actions)
- [Suggestions from apps](#suggestions-from-apps)
- [What happens on its own](#what-happens-on-its-own)
- [Shared workflow maps](#shared-workflow-maps)

---

### Signing in

Go to the app and you land on the sign-in screen (`/login`).

![The Lumilex sign-in screen with email and password fields](images/common/login.png)

1. Enter your firm **Email address** and **Password**.
2. Click **Sign in**.

You are then routed to your home screen based on your role: lawyers and partners land on the Dashboard (`/dashboard`), finance lands on the Finance area (`/finance`), admins land on the Admin area (`/admin`), the chief liaison officer lands on the Liaison Command Center (`/liaison`), and liaison officers land on My Errands (`/liaison/my-errands`).

**If you forgot your password:** there is no self-serve reset link. Ask an admin or a partner to arrange a reset — a new password is set on the User Management screen, which only the firm's `super_user` account opens. It takes effect immediately and is recorded in the audit log. You can change your own password any time from [Settings](#settings) once you are signed in.

**Wrong password message:** the only error shown is "Invalid email or password." If you are sure the password is right, your account may have been deactivated — check with an admin.

Clients never use this screen. They sign in to the [client portal](#the-client-portal) with an emailed link — no password at all.

### Finding your way around

Every area — the Dashboard, Admin, Finance and Liaison — has the same frame: a sidebar on the left, and a header with **Chat**, the notification bell and your picture (the Dashboard and Finance headers also carry search).

**The sidebar** is short on purpose. It holds the pages most people open most days, grouped by what they are for, and everything else is one click away under **More**. On the Dashboard the groups are the day itself (**Dashboard**, **Calendar**, and **Suggestions** when your firm has installed Connected apps), **Matters**, **Practice** (Cases, Corporations, Trademarks), **Draft & research**, **Me** (My DTR, My Requests) and, for partners, the gold **Partner** group. A link to an app your firm hasn't installed isn't drawn. The Admin, Finance and Liaison sidebars are laid out the same way; their role guides list what is in them.

- **Groups fold.** Click a group's heading to fold or open it; the sidebar remembers. A folded group shows the total of the counts inside it. Partners start with **Matters**, **Practice** and **Draft & research** folded.
- **Hover a link** to see one line on what the page is for.
- **Counts** on a link are things waiting on you: on the Dashboard, the suggestions waiting on **Suggestions**; for partners, also leave requests and feedback to answer and billing bundles to approve or clear; for admins, the deliverables waiting on **Finalize**. They refresh as you move around and every two minutes. While the sidebar is closed on a small screen, a gold dot on the menu button says something is waiting.
- **New** — a page added in the last 45 days that you haven't opened in this browser carries a **New** pill until you open it.
- **More** at the foot of the sidebar opens a page listing every page your role can open, under the sidebar's own headings, each with what it is for (`/dashboard/tools` on the Dashboard; `/admin/more`, `/finance/more` and `/liaison/more` in the other areas). Pages from your other areas follow under their area's name. **Find a page** searches it. A page with no sidebar link of its own still shows its count here, and the **More** link adds those counts up.
- **Apps** (`/dashboard/apps`; `/liaison/apps` in the Liaison area), found under **More** and in search, lists everything in your firm's Lumilex as apps, grouped by what they are for (**Workspace**, **Practice areas**, **Drafting & research**, **Library & the law**, **Clients**, **Finance**, **The firm**, **Integrations**). Each card says what kind of app it is: **System** (always on — Matters, Deliverables, Calendar, Billing, Chat and the rest), **Built-in** (installed or not — the practice areas, the Drafting Studio, the Client Portal, Search, Document analysis and others), **Law & content** (the Rules of Court, the Labor Code, the Revised Corporation Code and the deadline rule sets, which whoever runs your Lumilex imports for your firm), **Your firm's own** (software your firm wrote, through the Developer API) or **From outside your firm** (Connected apps). Each card shows its state — **Always on**, **On**, **Installed**, **Not installed**, **Needs approval**, **Asks for more**, **Imported**, **Not imported**, **Blocked** or **Off**, with the reason — what records it uses, and **what it sends outside your firm and to whom** (for example, Document analysis sends matter documents and records to Anthropic (Claude)). **Nothing leaves your firm's instance** means exactly that. **Details →** opens the app's own page (`/dashboard/apps/<app>`; not open to the liaison roles) with everything it does with your firm's data, including where each recipient is (for most, outside the Philippines), and a history of who installed, asked for or removed it, and when.
  - **Who installs an app.** A partner installs one, after reading what it sends out and ticking *I approve this for \<your firm\>. My name is recorded.* An admin can't install one but can **Ask a partner to install** it; the partners are notified, and the admin is told when it is approved or declined. In a firm with **no active partner** (a solo practice), any lawyer installs apps, and every lawyer and admin is told when one does. The `super_user` account never approves an app: the approval carries a person's name. Apps that share a switch — Document analysis and Affidavit Review — are installed and removed together, and the screen says so. Requests wait under **Requests** at the top of the Apps page (`/dashboard/apps/requests`): a partner sees every request and approves or declines it; whoever asked sees their own and can withdraw it.
  - **Removing an app** (a partner, an admin, or any lawyer in a firm with no active partner — no approval needed) stops it at once for everyone. Your records stay. What it already sent stays with whoever received it, under their terms. An app another installed app needs can't be removed until that one is, and Liaison can't be removed while any active staff member holds a liaison role.
  - **Needs approval** means what a built-in app sends out has changed since a partner approved it: it stays off until a partner reads what changed and approves it again (**Review and approve**). **Asks for more** means an app from outside now asks to see more, or to send somewhere new: it keeps exactly what a partner approved, and gets nothing more until a partner approves the change on its page.
  - **Allow sending to …** appears on a few apps whose sending is optional — for example, Corporate Secretary and Trademarks emailing a client report — and a partner allows it separately from the install.
  - **Catalog →** (`/dashboard/apps/catalog`) lists apps from outside your firm and content packs from the catalogs whoever runs your Lumilex has chosen to trust. Each listing says who publishes it and whether a reviewer checked the exact version you would install (**Verified** is not a promise about the publisher: you still read and approve what it does). It is empty until a catalog is trusted; an app your firm installs by its address works without one.
- **Customize** at the foot of the sidebar lets you make it your own: **pin** any page you can open into a **Pinned** group at the top, reorder your pins (drag them, or use the arrows on a phone or keyboard), **hide** links you never use, and **Reset** to your role's default. The same pin and hide buttons are on the More page. Your choices are kept for you, separately in each area, and follow you to any device. They never widen what you can open: a pin to a page your role or your firm doesn't have simply doesn't show.
- **Source code · AGPL-3.0**, under Customize, opens the source code of the Lumilex your firm runs. Lumilex is open source under the GNU AGPL v3. The same link is in your avatar menu, on both sign-in pages and in the client portal's footer.

**The header.** **Chat** opens the chat panel (on a phone, and in the Liaison area, the full chat page) and carries your unread count. **Your picture** opens your menu: **My Settings**, a **Go to …** link to each other area your role can open (admins and finance, for example, get **Go to Dashboard** in their own area and **Go to Admin** or **Go to Finance** on the Dashboard), and **Sign out**.

Pages that were folded into another still open from old links and bookmarks: the old address sends you to where the page lives now (for example, an old Hearings link opens the Calendar's **Hearings** tab).

### The dashboard

The Dashboard (`/dashboard`) is the daily home for lawyers and partners; admin and finance staff open it too, from **Go to Dashboard** in their avatar menu.

![Dashboard home showing the greeting, Needs attention, and the widgets in a main column and side rail](images/common/dashboard-home.png)

**Across the top:**

- **The greeting**, with one line: your hours logged this month (links to My DTR), your active matters (links to My Matters) and your pending deliverables.
- **Requests** — a menu with **File leave**, **File reimbursement** and **Submit feedback**. Each opens a small form. Leaves and feedback go to the partners; reimbursements go to finance. Track all three afterwards under **My Requests**.
- **Customize** — see below.
- **New for you** — a deck of cards announcing pages added in the last 45 days that you haven't opened yet, each in a line saying what the page is for. **Next** brings the next card up, **Previous** sends the front one back, and **×** hides a card for good. The deck goes away once it is empty. It never announces a page your role or your firm doesn't have.
- **Up next** — one line naming the single most time-critical thing for you right now: your next hearing today; else a court deadline due today; else your most recently missed deadline; else something due today. Click it to open it in the side pane. It follows the clock, so a hearing gives way once it's over, and it disappears when there is nothing pressing.

**The widgets.** Below that, the page is a set of widgets in a **main column** and a **side rail** (on a phone, one column). A board nobody has customized shows a short list — **Needs attention**, **Today's schedule**, **My deliverables** and **My tasks**, plus **Firm at a glance** for partners — and the rest are one switch away under **Customize**:

- **Needs attention** — always first. Counts of what is late or waiting on you: **Overdue deliverables** (or, while My deliverables is on the board and already counts those, **Overdue deadlines** on your cases, companies and marks), **Overdue tasks**, and **Unread files**. "Nothing overdue or waiting on you" when all are clear.
- **Today's schedule** — today's meetings, hearings and filings. Meetings and hearings have an **Attended** button; hearings also **Cancelled**; filings **Mark as Filed**. Marking yourself attended immediately opens a pre-filled time-entry form, so the hour gets logged while it's fresh — see the DTR section of the [lawyer guide](lawyer.md#my-dtr--logging-time).
- **My deliverables** — what is with you now, grouped by the step it waits on you for, each group with its own colour: **To review**, **To finalize, file or send**, **To draft or revise**, and **Waiting on client**. Within a group, overdue items come first, the most recently missed first, with a countdown to your date (your own review date, if it's earlier than the deadline), a court badge on court work, and how long the client has had anything waiting on them. Work waiting on the client never counts as overdue on you. **List** / **Board** switches to columns (your browser remembers it). A row opens in the side pane, and the workflow buttons work right there.
- **My tasks** — the open tasks assigned to you, with a mark-done checkbox; today's sorted by priority. The **Tasks** page (under **More**) lists more: a lawyer sees the tasks on matters whose team they are on plus any assigned to them; partners, admins and finance see every task, including tasks with no matter.
- **Firm at a glance** (partners) — four tiles, each opening the numbers behind it, each with its trend: firm hours this month against last month by the same date; average utilization against last month; overdue deliverables, with how many were cleared and how many fell overdue in the last 30 days; and hearings this week, with next week's count.
- **Next two weeks** — one bar per day for the next 14 days, showing how full each is with your deliverables, your hearings and the deadlines on your cases, companies and marks, so a crunch shows before it arrives. Click a day to see what falls on it.
- **Deadlines** — overdue and the next fortnight's deadlines on your cases, companies and marks.
- **This week** — the week's calendar, with a **Mine** / **Firm** switch.
- **My time** — hours by weekday this week and this month, with the weekdays you haven't logged marked (holidays and your leave aside).
- **Recent files** — documents received on your matters, newest first, with tabs **New** and **Read**. When your firm has installed Document analysis, each file shows a short AI summary that appears a few minutes after it arrives. Files carry claim-style action buttons (**Internal Discussion**, **Prepare Response**, **Prepare Status Report**) — the first person to act on a file locks that action for everyone else, so two lawyers don't both draft a response. If you claim one by mistake, **Undo** releases the claim, but anything you already created from it (a meeting, a filing) stays and must be deleted separately.
- **All deliverables** — grouped by status, with one tab for what is with you and one for everything you draft, review or hold (folded until you open it).

**Customize** (top right) opens **Your widgets**: switch each one on or off, drag it (or use the arrows) to reorder, and choose **Main** or **Side** for where it sits on a wide screen. **Done** saves it; **Reset to default** goes back to your role's board. Needs attention stays first. A board you have saved is left exactly as you set it.

**A section that couldn't load says so.** If one widget's data fails to load, it reads "Couldn't load" rather than showing an empty list that would look like "no hearings today", and a count that couldn't be read shows a dash, not zero. Reload to try again.

The dashboard snapshot refreshes roughly every 30 seconds. If you just changed something elsewhere and the dashboard hasn't caught up, it will on your next navigation.

### Confirmations and alerts

When an action needs a second thought — deleting something, revoking a portal invitation, discarding unsaved edits — Lumilex asks in its own dialog, not the browser's. **Cancel**, **Escape**, or a click outside the dialog backs out (except while the action is already running). Successes and failures show as a short toast in the corner of the screen.

### Notifications

The bell in the header collects everything that needs your attention.

![The notification dropdown showing the For you, FYI, and All tabs](images/common/notifications.png)

- Every notification is either **action** (something for you to do: an assignment, a deadline, a mention, a hearing) or **FYI** (something to know: a status change, a client upload).
- The red badge on the bell counts **unread action items only**. FYI items arrive silently.
- The dropdown has three tabs: **For you** (action), **FYI**, and **All**. Notifications about the same matter or deliverable collapse into one row with a counter; click to expand. Clicking an item marks it read and takes you to the thing itself.
- **Mark all read** clears the lot. There is no bulk undo for this.

**Muting.** Hover a notification group and click the bell-off icon ("Mute — stop notifying me about this") to silence a specific matter or deliverable. Muting:

1. removes that entity's existing notifications from your bell (**these do not come back if you unmute**),
2. stops all future notifications about it, in-app and push.

Your muted items are listed in Settings → **Notifications** under **Muted items**, each with an **Unmute** button.

**Push notifications.** When your firm has installed Push notifications, browser push is still **off by default** for you. Turn it on in Settings → **Notifications** → "Browser push notifications" — your browser will ask permission, and a **Send test push** button appears so you can confirm it works. Chat direct messages and @mentions also push.

**The morning briefer.** Every weekday at 6:00 AM, Lumilex emails you a digest: your deliverable deadlines due today and tomorrow, your hearings and meetings today and tomorrow, and your unread notification count. If there is nothing to report — none of those, and no unread notifications — no email is sent. Opt out in Settings → **Notifications** ("Daily email briefer").

**Deadline reminders.** At 5:45 AM daily, the system creates in-app reminders for deliverables due today or tomorrow (sent to whoever currently holds the item, plus its drafters), and for hearings and meetings today or tomorrow (sent to their attendees). Work that is already filed or sent out, acknowledged, or archived gets no reminder. Yesterday's leftover reminders are cleaned up so you don't see "due tomorrow" and "due today" stacked for the same item.

**App notices.** If you ask a partner to install an app, you are told when it is approved or declined; partners are told of each request, and of an app from outside that now asks for more (in a firm with no active partner, the lawyers are).

### Chat

Chat is available everywhere — the **Chat** button in the header opens a panel (or, on a phone and in the Liaison area, the full page) and shows your unread count; `/chat` is the full-page version.

![The chat page showing the channel list and a matter channel conversation](images/common/chat.png)

- **Channels.** Every matter automatically has its own channel, grouped under **Active Matters** (and **Inactive Matters**, collapsed, for matters no longer ongoing). You can also have **Direct Messages** and standing group **Channels**. Unread channels gather under **Unread** at the top, with @mentions first. The **+** button starts a new direct message.
- **Messages** are plain text with **@mentions**, emoji reactions, file attachments, and *entity references* — a live card for a deliverable, task, hearing, meeting, filing or file, embedded in the message. Small initials under a message show who has read it. Click an attachment to open it in a new tab; the link it opens expires after an hour, so click the attachment again rather than reusing an old tab. You can **Unsend** your own messages. There are no threaded replies in chat.
- While you're in the app, incoming messages show a brief toast. Push notifications (if you enabled them) fire for **every message in a DM**, but only for **@mentions** in matter and group channels — so channel chatter doesn't buzz your phone unless someone names you.
- Each channel has message search and a members list.

There is no mute button on a channel. If chat push is too much, turn off **Chat mentions & DMs** in Settings → **Notifications**, which stops chat push altogether.

### Comments and reactions

Deliverables, tasks, meetings, hearings and files have a comment thread on their pages.

- Comments support rich text, **@mentions** (which notify the mentioned person), and threaded replies. You can edit or delete your own comments.
- Quick reactions are available on comments and on deliverable versions: 👍 ❤️ 🎉 👀 🔥 💯 ✅ 👏.
- On deliverables, the comments live inside the **Version History** timeline together with submissions and workflow actions, so the whole story of a document reads top to bottom in one place.

### Files

**Uploading.** File uploads happen in two steps under the hood — the file goes to storage first, then the record is committed only after the system verifies the file actually landed. If your network hiccups you'll see a retry toast ("Network hiccup uploading … — retrying"); if you navigate away mid-upload the commit still completes. The practical upshot: if a file appears in a list, it is really there.

**Versions.** On deliverables, every submission is a numbered version (v1, v2, …). Within a version you can replace or add files; files you didn't touch show as "carried over". Finalized and filed versions are highlighted in the history.

**Previewing and downloading.** Click a file to preview PDFs, images, and Word documents in the browser. Downloads always save with the correct filename.

**"Needs re-upload" badge.** A small number of very old attachments, brought over from an earlier system, were never moved into storage. These show a **Needs re-upload** badge and cannot be opened — the fix is to find the original and upload it again.

**SharePoint copies.** When your firm has installed SharePoint, finalized deliverables and incoming files are automatically mirrored to the firm's own SharePoint, filed under `Client/Matter/Finalized` and `Client/Matter/Incoming/{Origin}` respectively. This happens on its own, usually within minutes. SharePoint is a best-effort mirror — the copy inside Lumilex is always the authoritative one, and an occasional missing SharePoint copy is a sync lag, not data loss.

### Search and Library

**Global search** lives in the header of the Dashboard and Finance areas — click it or press **Ctrl/Cmd + K** there. (The Admin and Liaison headers have none; **More** has a **Find a page** box.)

![The global search palette in navigate mode](images/common/global-search.png)

It has two modes, with a toggle that remembers your choice:

- **Navigate** — fast typeahead across matters, clients, deliverables, tasks, meetings, hearings, filings, and files. Use it to jump somewhere. After the records it lists the app's **Pages** whose name or purpose matches what you typed ("cash flow", "leave") — only those your role and firm have.
- **Search** — finds documents. Results that contain the words you typed come first, marked **Exact**; meaning-based matches follow with a match score when your firm has installed Search. Use it to *find* something ("position paper arguing prescription in an ejectment case", or a party name). Long, question-style queries automatically suggest this mode.

**Search** (`/dashboard/search`) is the full-page version, with two source tabs. It appears once your firm has installed the Search app.

![The Search page with the Firm documents and Jurisprudence tabs](images/common/knowledge-search.png)

- **Firm documents** — search over everything the firm has indexed (matter briefs, pleadings, memos, client letters, status reports, hearings, meetings, files, Library pages, and the codes and Rules of Court), filterable by category, document type, and matter. Two kinds of result appear together: **Exact matches** first — documents that contain the words you typed (a party name, a docket number, a phrase; put a phrase in quotes to require it word for word) — then meaning-based matches grouped by category. The **Type** filter uses the same vocabulary as the Files page (Order / Writ, Pleading, Affidavit, Letter, …); pick one and results without a known type drop out. Results follow your access: incoming files and the codes and Rules of Court are firm-wide, a Library page appears only when it is published and you can open it, and drafts, hearings, meetings, and briefs from matters you are not on don't appear — the same as elsewhere in the app. The **Matter** filter lists only matters you can open. New documents become searchable within minutes of being uploaded (their AI analysis finishes first, then the index updates).
- **Jurisprudence** — searches Philippine Supreme Court decisions and Republic Acts through juris.ph, by facts, issue, or doctrine. This is an external free service: when it's down, the tab simply returns nothing rather than erroring. When Lumilex checks a citation against juris.ph elsewhere in the app, three results are possible: *found* (verified, with a link), *not found* (juris.ph answered and the citation isn't there — double-check it), or *no answer* (the service was unreachable — the citation is unchecked, not wrong).

**Library** (`/dashboard/library`) is different from search: it's what the firm has written down and reviewed. One list, up to three sections:

- **Firm handbook** — guides, policies, references, and announcements, written by lawyers and partners in the rich-text editor. Lawyers, partners, and admins write and publish them (**New page**); every save keeps the previous version on record, and only partners and admins can delete one. A page can be limited to certain roles.
- **From our matters** — doctrine, template clauses, playbooks, and court and counsel profiles the system distilled from closed matters, every claim cited. This section appears only when your firm has installed Search. Partners and admins review, edit, and publish these pages; a page the system drafted cannot be published until it cites its sources.
- **Codes & Rules of Court** — the law itself, each read whole on one page: the **Labor Code** (the DOLE 2022 edition, as amended and renumbered), the **Revised Corporation Code** (Republic Act No. 11232, from the signed copy), and one page for each book of the Rules — the 2019 Rules of Civil Procedure (Rules 1–71), the Revised Rules of Criminal Procedure (Rules 110–127), and the 2019 Rules on Evidence (Rules 128–133). A **Contents** rail lists the divisions (books, titles, chapters, rules); the box at the top goes to an article or section by its number, or finds words in the text. Click a provision to open its panel: **Copy link** to that provision, a link to the source, and, for a code, its **History** — each amendment, insertion, renumbering, or repeal with the law and section that made it, the earlier text where the source gives it, and **What changed** between two versions. A code's provisions carry a mark when they were amended or inserted, and a page says how many have been **reviewed against the source**: a partner or admin who has checked a provision against the official text clicks **Mark reviewed**, and the review is kept on record with their name and the date. These pages are read-only; nobody edits the law by hand. A citation like "Rule 41, Sec. 3" in a deadline's legal basis opens the book at that section.

Every page has the same life: **Draft → Published**, and only published pages reach everyone. The **Needs review** filter (with a count) shows partners and admins what is waiting; lawyers see it for handbook drafts too. The Library has one home for every role: admins and finance open it from the Dashboard (avatar menu → **Go to Dashboard**), or find it under **More** or in search; the old `/admin/library` address opens it.

The codes and the Rules of Court are loaded into each firm's Library by whoever runs your Lumilex; the Apps page shows each as **Imported** or **Not imported**. If your Library has no **Codes & Rules of Court** tab, they have not been loaded for your firm yet — ask an administrator. In Search they appear under **Codes & Rules**, with an article or section as the result, and the result opens the page at that provision.

### The client portal

When your firm has installed the Client Portal, clients get their own, much simpler view of their engagement at `/portal`. Knowing what they see helps you decide what to upload and finalize.

**How clients sign in:** by email link only. They enter their address on the portal sign-in page, receive a magic link, and click it — no passwords. Only addresses the firm has invited can get a link.

![The client portal landing page listing the client's matters](images/common/portal-landing.png)

**What a client sees:**

- **Matters** — their matters with status, case number, court, and outcome; summary stats (active matters, concluded, favorable results); search and grouping by case type or court level.
![A matter inside the client portal, with its tabbed timeline, files, and requests](images/common/portal-matter.png)

- Inside a matter: a **Timeline** of hearings, filings, meetings, and status reports; **Files** the firm has shared plus their own uploads; **Requests** — documents the firm has asked them to provide, with due dates and a **Fulfill** upload button; their **Schedule** of upcoming hearings and meetings; **Status reports**; **Completed deliverables** (finalized work product); and **Evidence** (marked exhibits) when any exist. There is also an **"Ask about your case"** tab, an AI chat scoped to their matter, which answers only when your firm has installed Portal chat.
- **Companies** and **Trademarks** — tabs that appear only when the firm has chosen to show the client at least one of their companies or marks (see below).
- **Billing** — outstanding balance, deposit on hand, and every invoice with its payment history and a downloadable PDF.
- **Completed deliverables and status reports show only the copy you tagged "Filed version".** A later draft or a working Word file on the same deliverable stays on the firm side; a finished deliverable with no filed version shows without a document. On the timeline, an External deliverable reads **Filed**; a For Client one reads **Sent**.
- **Never shown to clients:** **Internal** deliverables, whatever their status; any work still in progress, and files linked to it until it is finished; meetings of the **Internal Discussion** type; meeting notes; and the AI matter brief your team sees on the matter page — anywhere in the portal, its downloads, or its AI chat. Record anything a client should not read as an Internal deliverable or an Internal Discussion.
- A **cancelled** hearing stays on the client's schedule, marked cancelled, but is never shown as what's coming up next.
- A **"Your legal team"** card with lawyer photos. The photo comes from the separate "Client portal headshot" in your Settings — if you haven't uploaded one, clients see your initials.

**Companies and marks in the portal.** A company or trademark the firm looks after appears in the portal only when the team has switched it on (the **Client portal** switch on the company's or mark's page — off by default) **and** one of that client's matters covers it. Only a lawyer on its team, the client's relationship partner, a partner or an admin may switch it, and switching it on first shows exactly what the client will see and needs an active portal user at the client — see the [lawyer guide](lawyer.md#what-the-client-sees-of-a-company-or-mark). The client then sees:

- **Companies** — each company's standing (**Waiting on you**, **Something due soon**, **On track**, **In progress**), where it is in its life (**Being registered → Getting set up → In good standing**), progress on its incorporation, registrations, corporate records and annual filings, **What's ahead** with dates, anything **Waiting on you** (open document requests, with **Send documents**), the **Company documents** the firm has shared, and their team.
- **Trademarks** — each mark's image, status in plain words (**Preparing the application**, **Ready to file**, **Under examination**, **Responding to the examiner**, **Registered**), its filing and registration dates, how long it is registered until, and **What's ahead** — the declarations and renewals that keep it registered. A country designated through the Madrid Protocol reads **Madrid ·** *country*, in its own words — **Responding to the refusal**, **Protected**, **Protected since**, **In force until**, **IR No.** — and never names the local agent.

**A client is never told something is late.** An item past its due date shows to the client as *in progress*, without its date, at the top of what's ahead — the team chases it; the client is not alarmed by it. Clients never see the company's TIN, ID copies, addresses, a person's files, the team's notes or billing instructions, or the team's own summaries. A company document reaches the client only after someone clicks **Share** on it in the company's **Documents** tab; a person's ID or file can never be shared. See the [lawyer guide](lawyer.md#what-the-client-sees-of-a-company-or-mark).

**Clients can upload** documents (up to 20 files / 200 MB per send). When they do, the firm side gets an FYI notification, and the file lands in the matter's files.

**What the firm controls:** portal accounts are invited, resent, and revoked from the client's page (see the [admin guide](admin.md#portal-users) and [lawyer guide](lawyer.md#client-portal-management-partner)). **Revoking access cannot be undone** — the account is deleted and the person would need a fresh invitation. Resending an invitation invalidates the previous link.

**Previewing as a client:** partners and admins can open any client's portal read-only via **Portal previews** on All Clients (`/dashboard/clients/portal-previews`), or **Preview portal** on the client's page — including its Companies and Trademarks pages. A banner marks preview mode, and anything that would act on the client's behalf (the AI chat, uploads, invoice downloads) is disabled.

### Settings

Click your picture in the header and choose **My Settings** (`/dashboard/settings`; liaison staff have their own at `/liaison/settings`, also in their sidebar). Settings has four tabs — **Profile**, **Notifications**, **Calendar feed** and **Security** — and the tab is part of the address (`?tab=notifications`), so you can bookmark or share a link to one.

![The Settings page showing profile and notification preferences](images/common/settings.png)

**Profile**

- Your photo (with cropping), and your **Nickname**, used in your dashboard greeting and email notifications.
- **Client portal headshot** — the separate photo clients see; your internal profile photo is never shown to clients.
- **Appearance** — Light / Dark / System.

**Notifications** — the full set of toggles. Defaults: everything on **except** "Status changes on deliverables I'm drafting or reviewing" (opt in if you want to be pinged when an item you're watching moves without coming to you) and "Browser push notifications" (opt in per device). The toggles cover deadline reminders, hearing alerts, new assignments, meeting reminders, the daily email briefer, deliverable transfer emails, meeting and hearing invite emails, and **Chat mentions & DMs** (chat push). The browser push toggle shows only when your firm has installed Push notifications. Your **Muted items** list is here too, once you have muted something.

**Calendar feed** — put your Lumilex schedule in the calendar app you already use. **Create my feed link** generates a personal web address (nothing is created until you click it); **Copy** it, then subscribe (the card's **How to subscribe** says the same):

- *Outlook*: Calendar → Add calendar → Subscribe from web → paste the link.
- *Google Calendar*: Other calendars → **+** → From URL → paste the link.
- *Apple Calendar*: File → New Calendar Subscription → paste the link.

The feed carries the hearings and meetings you are an attendee of and the due dates of the deliverables currently with you, from 90 days back to a year ahead. It is one-way: entries appear in your calendar but editing them there changes nothing in Lumilex.

⚠️ **Treat the link like a password.** Anyone who has it can read your hearings, matter names, and clients without signing in. Don't forward it or post it anywhere shared. **Replace link** issues a new one and immediately kills the old — do that if it gets out, and re-subscribe afterwards on every device. **Turn off** removes the feed entirely. Once your calendar app has fetched the feed, the card says when it last did (**Last fetched …**).

Lumilex does not store your link in readable form. It keeps a fingerprint it recognises the link by, and a locked copy that only your own Settings page opens to show it to you. A link you subscribed to before this changed keeps working as it is. If the card says your link **can't be shown any more** (it happens after your firm's Lumilex is moved or re-keyed), your calendar keeps updating from the old link; choose **Replace link** to get one you can copy again, and re-subscribe with it.

> Your calendar app decides how often it re-checks the feed, and most check every few hours rather than immediately. A hearing moved this morning may not show up in Outlook until later in the day — Lumilex itself is always current.

**Security**

- **Change Password** — current password, new password (minimum 6 characters), confirm.
- **Account Info** — **Member since**, your start date at the firm.

**Sign out** is in the same avatar menu as My Settings.

### Apps you connect for yourself

Some apps from outside your firm (Connected apps) act as each person who connects them, rather than as an account of their own. Once a partner has installed one for the firm, you can **connect it for yourself** from the app: it sends you to your Lumilex, which shows the app's name, the address it comes from (in bold), that nobody who runs your Lumilex has reviewed it, what it will see, where it sends what it reads, and that it acts **as you**. Tick *I let this app act as me…* and **Connect for myself**; **Cancel** sends you back with nothing shared.

- **It sees only what you can see**, within what the firm approved for it — never more than you could open yourself, and nothing once you leave the firm.
- **Ending it.** Apps → the app → **Your own connection** → **Disconnect from me**. It stops acting as you at once; to use it again, connect it again from the app. Removing the app for the firm ends everyone's connections.
- **Liaison officers and the chief liaison officer** can't connect apps for themselves: the app pages where a connection is ended aren't open to them, so the request is refused before anything is shared.
- If the page says the app **can't be connected**, nothing was shared and you were not sent anywhere.

### App panels and actions

An app from outside your firm that a partner installed may add to the page of a matter, client, deliverable, company, mark or case:

- a **panel** — its own page in a box under the record, headed with the panel's title and "*the app* · **From \<its address\>**";
- an **action** — a button under **From your apps**, named "*what it does* · *the app*", which opens the app in a new tab.

**"From \<address\>" means outside software.** What is inside the box is the app's, not Lumilex's: Lumilex draws only the heading around it, and the app can't change the page around the box. Treat anything it asks you to type the way you would on any other website.

- **What the app learns.** When the panel opens, or you choose an action, the app is told which record you have open and can read that one record — **as you**, so only what you can already see, never more. It can't change anything, can't read other records through it, and the access ends five minutes later (the panel quietly asks again while you stay on the page). A record you can't open is never shown to it.
- **Actions are recorded.** Each time you choose one, the firm's audit log notes who chose which action on which record. Opening a panel is not logged.
- **Opening a panel is not connecting the app for yourself** ([above](#apps-you-connect-for-yourself)). Nothing carries on acting as you once you leave the page.
- **When it disappears.** Removing the app takes its panels and actions off every page at once. A panel also goes when the firm no longer lets the app read that kind of record.

### Suggestions from apps

When your firm has installed Connected apps, an outside app may **suggest** work on your matters — a task, or a deadline chain counted from a date — on **Suggestions** (`/dashboard/suggestions`, in the Dashboard sidebar under Calendar, with a count of what is waiting). Each is marked **Suggested by an outside app**, with the address it comes from. Nothing happens until someone chooses **Accept** or **Edit and accept**, and accepting creates it **as you**, only where you could have created it yourself; **Dismiss** asks why. You see suggestions for the matters you can open. The [lawyer guide](lawyer.md#suggestions-from-apps) has the detail.

### What happens on its own

Lumilex does a lot without anyone clicking. If a field fills itself in, one of these is why. Full detail on the AI features lives in the [lawyer guide](lawyer.md); this table is the master schedule.

| What | When | What you notice |
|---|---|---|
| File AI analysis (Document analysis) | within minutes of upload/receipt | A summary and extracted details appear on every document |
| Search indexing (Search) | minutes after analysis completes | New documents become findable by meaning in Search |
| Text of scanned documents | right after an incoming file's analysis | The document's text is read — by the parser, or by the AI when the PDF is a scan — so **Exact matches** can find the words in it |
| Deadline reminders | 5:45 AM daily | Bell reminders for items due today/tomorrow |
| Email briefer | 6:00 AM weekdays | Your morning digest email (skipped if there is nothing to report) |
| Matter briefs refresh (Document analysis) | 6:00 AM daily | Briefs flagged stale by new activity are regenerated |
| Matter health scores | every 6 hours | Risk tier and score update; every live matter re-checked at least daily |
| SLA rules | 7:00 AM daily | Deliverables breaking one of the firm's SLA rules are flagged, and notified or rerouted as the rule says; a breach that no longer holds is closed. Breaches show in the SLA box on My Matters |
| Matter auto-archive | 10:00 AM daily | Ongoing matters idle for 60 days flip to Archived; any new work flips them back automatically |
| Recurring firm expenses | 1:00 AM daily | Monthly/quarterly/annual operating-expense templates materialize (finance) |
| Draft cleanup | daily | Drafting Studio outputs never saved to a matter are deleted after 30 days |
| SharePoint mirroring (SharePoint) | minutes after finalize/receipt | Copies appear in the firm's SharePoint folders |
| Issuances gathered (Issuances) | 5:00 AM daily | New circulars and issuances from government agencies appear on Issuances |
| Company and mark status | every 5 minutes | The Corporations and Trademarks lists, the trademark Deadlines page, the client page and the client portal catch up with what was recorded ("Updating N companies…" while they do) |
| Corporate filings roll forward | nightly, about 3:00 AM | Each registered company gets its next GIS, AFS and income tax return deliverables, and its business permit renewal task — only for the filings ticked under **Filings we handle** on the company |
| Calendar feed refresh | whenever your calendar app checks, usually every few hours | Schedule changes reach Outlook / Google / Apple Calendar |
| Webhooks to your firm's own systems | within about a minute of the change | An internal app your firm approved is told that a task was created, a deliverable was filed, an invoice was sent and so on — only for the events a partner approved, and only about records that app could read anyway. Nothing about the record itself is sent beyond its id and which fields changed (the old and new value only for a status); a record the app can't read is never mentioned to it. The same holds for a connected app from outside the firm |
| Connected apps' descriptions re-read | daily, about 2:30 AM | If an app from outside now asks for more, it keeps exactly what was approved and the partners (in a firm with none, the lawyers) are notified to approve the change; if it asks for less, its access shrinks on its own |
| App catalogs re-read | daily, about 2:00 AM | The catalogs your Lumilex trusts are checked for new apps and content packs. If one revokes a version of an app your firm runs, that app may be suspended overnight: its access stops, the partners (in a firm with none, the lawyers) are notified, and it can only be removed until its maker publishes a fixed version |

### Shared workflow maps

Two of the six end-to-end chains in these guides are shared by every role. The others live in the role guides: [matter lifecycle and work product](lawyer.md#how-a-matter-flows-through-the-firm) in the lawyer guide, [time to money](finance.md#the-money-pipeline) in the finance guide, and the [errand loop](liaison.md#the-errand-loop) in the liaison guide.

#### How a document flows through the system

Steps 2–5 happen only for the apps your firm has installed (Document analysis, Search, the Assistant, SharePoint); without them the document is simply stored, and still found by its name.

1. A document enters Lumilex — uploaded by a lawyer, or sent by a client through the portal.
2. It is stored, and within minutes an AI analysis appears: a summary, the parties, dates, deadlines, and any case citations (checked against juris.ph).
3. The analysis makes the document searchable — Search by meaning and the matter's "Ask AI" chat can now find it.
4. The matter's brief is flagged stale and refreshes at a 6:00 AM run, usually the next one (up to 20 matters each morning, the longest-waiting first), to reflect the new document.
5. A copy lands in SharePoint under the client and matter folder.

```mermaid
flowchart LR
    U[Lawyer upload] --> S[Stored in matter]
    P[Client portal upload] --> S
    S --> AN["AI analysis<br/>(minutes)"]
    AN --> IX["Searchable<br/>(semantic search, matter chat)"]
    AN --> MB["Matter brief refresh<br/>(6:00 AM)"]
    S --> SP["SharePoint mirror<br/>(best-effort copy)"]
```

#### How communication reaches you

1. Events across the app (assignments, mentions, status changes, deadlines, uploads) create notifications, tiered into "For you" vs "FYI".
2. The bell badge carries them inside the app; push (if enabled) and the 6:00 AM briefer email carry the important ones to you outside it.
3. Your schedule reaches your own calendar app through the [calendar feed](#settings) you subscribe to once.

Lumilex does not read your firm's mailbox. Email arrives in your mail app as it always did; what Lumilex sends *out* — billing statements, payment follow-ups, trademark and company reports, your briefer — it sends itself.

```mermaid
flowchart LR
    APP["In-app events:<br/>assignments, mentions, deadlines, uploads"] --> N["Notifications<br/>(action vs FYI)"]
    N --> BELL[Bell badge]
    N --> PUSH["Web push<br/>(if enabled)"]
    N --> BRF["6:00 AM briefer email"]
    SCH["Your hearings, meetings,<br/>deadlines"] --> FEED["Calendar feed"]
    FEED --> EXT["Outlook / Google /<br/>Apple Calendar"]
```

---

_Last verified against commit `3e5117a9` on 2026-12-03._
