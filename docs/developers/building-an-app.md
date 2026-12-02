# Building an app

An app is software outside Lumilex that works with a firm's records through the [public API](README.md) and its [webhooks](webhooks.md). This page follows an **internal app**: the firm's own software, approved by a partner, calling with a key. A **connected app**, made outside the firm, uses the same API, the same scopes and the same events; only how it is approved and how it gets a token differ ([OAuth](oauth.md), [the manifest](manifest.md)).

This page is the shape of one, start to finish. [Examples](examples.md) has a working one to read.

## 1. Decide what it needs, and nothing more

Write down the records it reads, the ones it changes, and the events it reacts to. Each becomes a scope a partner has to approve, and the consent screen shows them in plain words ([authentication](authentication.md)). Ask for the read scope as well as the write: `tasks:write` does not let an app read tasks.

Pick the access level its account runs at:

- **Lawyer** — the firm-wide records every lawyer sees, and no matter: an app's account is on no matter's team. Lumilex only sends an app events about records it can read, so a Lawyer app is told nothing about a matter, its tasks or its deliverables.
- **Finance** — invoices, payments and time records, and every matter.
- **Admin** — every matter and the firm's records, but not partner-only data.

An app is never a partner, and never a particular person.

## 2. Get approved

A partner — or, in a firm with no active partner, a lawyer — installs the internal app on the Developer API's page, in their own name. An office administrator can fill in the same form and ask; a partner approves or declines. The approval states where the data goes ("Our own systems at …"), and the hosts webhooks may be sent to and the events are part of it. Asking later for a new scope, host or event is a change a partner approves again; taking one away needs no approval.

## 3. Hold the key like a password

The key is shown once. Keep it in a secret manager, give each environment its own, and rotate on a schedule ([authentication](authentication.md)). Never put it in a URL, a log or a client-side bundle: anyone holding it reads what the app reads.

## 4. Call the API

- Send `Authorization: Bearer lmx_key_…` and nothing else; cookies are ignored.
- Expect [problem+json errors](errors.md) and act on `code`, not on the message. Log `request_id` when asking for help.
- [Page](paging.md) every list with `cursor` until `next_cursor` is null, and use `updated_since` to sync only what changed.
- Send an `Idempotency-Key` with every write you might retry.
- Stay inside the [rate limits](rate-limits.md); on `429`, wait `Retry-After` seconds.
- `not_found` means "not there, or not within your access" — the API never says which.

Creating or changing a task is one function inside Lumilex, whether a person does it on the Tasks page or an app calls `POST /api/v1/tasks`, so a task an app makes is a task like any other — except that the audit log names the app, not a person. A person has one extra rule an app does not: a lawyer reads the tasks on matters whose team they are on, plus any task assigned to them, and may update a task assigned to them on a matter they are not on. What an app reads is decided by its access level alone: a Lawyer-level app reads no matter's tasks, and a Finance- or Admin-level app reads every task, tasks with no matter included.

## 5. React to events

Register an endpoint with `webhooks:manage` (or have a partner or office administrator add one on the app's page), and keep its secret like the key. Then, for every delivery:

1. Verify the signature over the **raw** body, and refuse a timestamp more than five minutes off ([webhooks](webhooks.md#verifying-the-signature)).
2. Deduplicate on `webhook-id`: the same delivery can arrive twice.
3. Read the record through the API if you need more than its id — the event carries ids and what changed, never names or amounts.
4. Answer `2xx` only once you have done what the event is for, within 10 seconds. Anything else is retried, for about three days.

If your service is down for a while, `GET /api/v1/events` lists what you missed.

## 6. Keep it honest

- Log event types and ids, never payloads or records.
- Send what you read only where the partner was told it goes.
- When the firm narrows your scopes or removes your app, your calls start failing at once (`scope_not_granted`, `token_revoked`): handle that by stopping, not by retrying.
