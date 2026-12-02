# Webhooks

Lumilex tells your system when something happens in the firm — a task created, a deliverable filed, an invoice sent — by sending it a signed `POST`. Or your system asks, through the [pull feed](#the-pull-feed). Both carry the same events, and both only about what a partner approved for your app.

## What a partner approves

Webhooks are part of an app's consent, like its scopes — an internal app's approval, or a connected app's [manifest](manifest.md) (`webhookHosts`, `events`):

- **The hosts it may send to** (`hooks.yourfirm.example`; subdomains are included). An endpoint's URL must be `https://` on one of them, on the standard port, with no user name or password in it, and never an IP address. The instance's own address and any firm's address are refused even when listed.
- **The events it may receive**, each needing its read scope (`task.created` needs `tasks:read`; see [events](events.md)).

Asking for a new host or event is a widening, which a partner approves (for a connected app, by approving the changed manifest). An endpoint asking for more answers `422 webhook_not_allowed`, with `errors` naming each problem.

## Endpoints

With the `webhooks:manage` scope:

| Call | What it does |
|---|---|
| `GET /api/v1/event-types` | Every event, its scope, and whether this app may receive it (`available`) |
| `POST /api/v1/webhook-endpoints` | Add one: `{ url, events, description? }`. The response carries `secret` — **shown once** |
| `GET /api/v1/webhook-endpoints` | This app's endpoints (never their secrets) |
| `PATCH /api/v1/webhook-endpoints/{id}` | Change `url`, `events`, `description`, or `active` |
| `DELETE /api/v1/webhook-endpoints/{id}` | Remove it, and its delivery log |
| `POST /api/v1/webhook-endpoints/{id}/rotate` | A new secret. `{ "overlap": true }` (the default) keeps the old one signing for 24 hours |
| `POST /api/v1/webhook-endpoints/{id}/test` | Send a `ping` now, once; answers with the delivery |
| `GET /api/v1/webhook-endpoints/{id}/deliveries` | The delivery log, newest first, paged — only what your app could be told about (below) |
| `POST /api/v1/webhook-deliveries/{id}/redeliver` | Queue one again from its first attempt |

The firm's partners and office administrators (in a firm with no active partner, its lawyers) see the same endpoints on the app's page in Lumilex, and can switch them off or remove them. They can add one for an internal app; a connected app registers its own.

## A delivery

```http
POST /lumilex HTTP/1.1
Host: hooks.yourfirm.example
Content-Type: application/json
User-Agent: Lumilex-Webhooks/1
webhook-id: msg_5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c
webhook-timestamp: 1796171700
webhook-signature: v1,…

{"id":"evt_6a7b8c9d-…","type":"deliverable.filed","version":1,"occurred_at":"2026-12-01T02:15:00.000Z",
 "installation":{"id":"1b2c3d4e-…"},"actor":{"type":"human"},
 "data":{"object":"deliverable","id":"deliverable-0e1f…","matter_id":"matter-1a2b…",
         "changed":{"status":{"from":"Pre-finalized","to":"Filed or Sent out"}}}}
```

The body says *what* happened and to *which* record — ids, which fields changed, from/to for statuses — and never names, notes or amounts. `actor.type` is `human`, `app`, `agent` or `system`; it never says who. Read the record through the API if you need more; that read is under your app's own access like any other.

Answer with any `2xx` within 10 seconds — the whole response, not just its first byte. Anything else — a `3xx` included: redirects are not followed — is a failure. The body of your answer is read up to 64 KB and thrown away; only the status counts.

## Verifying the signature

Deliveries are signed the [Standard Webhooks](https://www.standardwebhooks.com/) way, so any of its libraries verifies them:

1. Take the secret after `whsec_` and base64-decode it: that is the HMAC key.
2. Sign `${webhook-id}.${webhook-timestamp}.${body}` — the raw body, byte for byte, before any JSON parsing — with HMAC-SHA256, and base64 the result.
3. `webhook-signature` is a space-separated list of `v1,<signature>`. Accept the delivery if yours equals any of them (compare in constant time). During a rotation there are two: one per live secret.
4. Refuse a `webhook-timestamp` more than 5 minutes from your clock: that is what stops a captured delivery being replayed.

`lib/webhooks/vectors.json` in the Lumilex repository holds the published test vector; check your verifier against it.

## Retries and order

- A failed delivery is retried after 1 minute, 5 minutes, 30 minutes, 2 hours, 6 hours, 12 hours, 24 hours and 24 hours — nine attempts over about three days — then it is `dead`. `redeliver` sends it again from the start.
- **Deduplicate on `webhook-id`.** It is the same on every retry and every redelivery, and a retry can arrive after a later event.
- **Deliveries are not ordered.** Use `occurred_at`, or read the record's current state, rather than the order they arrive in.
- An endpoint that has been failing for three days — counted from its first failure since its last success — or for fifty sending rounds in a row is switched off, and the firm's partners are told. A round counts once however many deliveries it carried, so a burst sent while your receiver is briefly down is one failure, not fifty. `consecutive_failures` is that count of rounds. `PATCH { "active": true }` turns it back on and starts the count afresh.
- While an endpoint is switched off, its queued deliveries wait: switching it back on resumes them where they were. New events are not queued for it while it is off.
- A test `ping` is tried once, never retried, and counts for nothing toward switching an endpoint off.

## Delivery statuses

| Status | Meaning |
|---|---|
| `pending` | Waiting for its next attempt (sent within about a minute) |
| `delivering` | Being sent now |
| `succeeded` | Your endpoint answered `2xx` |
| `failed` | Failed; `next_attempt_at` says when it is tried again |
| `dead` | Every attempt failed (for a `ping`, its one attempt) |
| `filtered` | Not sent: your app could not read the record, or is no longer approved for the event. Nothing left Lumilex |
| `blocked_target` | Not sent: the endpoint's address is no longer one the firm approved for your app, or its host resolved to a private network address, which Lumilex never connects to. `last_error` says which |

`filtered` is deliberate. An app is only told about records it could read through the API: an app at Lawyer access is on no matter's team, so it is never told that a matter's task exists. The delivery log follows the same rule: it lists your pings and the events your key's scopes cover about records your app can read, so a page may hold fewer than `limit` rows.

## The pull feed

`GET /api/v1/events` lists the same events, oldest first, for the types your app was approved for and whose scope your key holds, never from before the app was installed, and only about records it can read. `?type=` narrows to one type. Page with `cursor` until `next_cursor` is null; a page may hold fewer than `limit` events, because ones about records your app cannot read are left out. Events are kept for 30 days.

Events are only recorded while some app of the firm is approved for them, so the feed starts when your app was approved for its events, not before.
