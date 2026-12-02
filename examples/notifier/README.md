# Hearing notifier — an example app

A small outside service built on the Lumilex public API and webhooks, and nothing else. When a hearing is set or moved, or a deliverable is filed, Lumilex sends it a signed event; it reads that hearing or deliverable back through `/api/v1` and posts one line to a team chat.

It is here to show the shape of an app, not to be deployed as part of Lumilex: it has its own `package.json`, no runtime dependencies, and is left out of the app's build, type check and lint. Its tests run in the repository's `npm test`, on the same Standard Webhooks vectors Lumilex signs with.

This is **not** a chat integration coming back into Lumilex. Lumilex knows nothing about the chat: it sends events to a URL a partner approved, and this service, which the firm runs, decides what to do with them.

## What it needs

- Node 22.6 or later (it runs its TypeScript directly with `--experimental-strip-types`).
- An **internal app** in your firm's Lumilex with these scopes: `calendar:read`, `deliverables:read`, `matters:read` and `webhooks:manage`; the events `hearing.scheduled`, `hearing.rescheduled` and `deliverable.filed`; and, as its webhook host, the host your service is reached at.
- A public HTTPS address for the service. Lumilex delivers only to `https://` on port 443, to a name that resolves to a public address — never to `localhost`. On your own machine, put a tunnel in front of it.
- A chat that takes a bot message by HTTP `POST`. A Telegram bot is the example below.

## Running it against a local Lumilex

1. **Start Lumilex locally** with `npm run setup:local` and `npm run dev` ([docs/self-hosting.md](../../docs/self-hosting.md)).
2. **Open a tunnel** to port 8787 (any tunnel that gives you an `https://` name), and note its host, say `quiet-river.tunnel.example`.
3. **Create the internal app.** Follow [docs/developers/quickstart.md](../../docs/developers/quickstart.md): install the Developer API, then **New internal app**. Tick the four scopes above, choose **Lawyer** access (it then sees only what a lawyer not on a matter's team would; choose **Admin** if it should announce every hearing in the firm), add the tunnel's host as a webhook host and the three events, and say where the data goes: "A team chat, through our notifier service".
4. **Make a key** on the app's page. It is shown once.
5. **Register the endpoint** with that key:

   ```sh
   curl -s -X POST -H "Authorization: Bearer $LUMILEX_KEY" -H 'Content-Type: application/json' \
     -d '{"url":"https://quiet-river.tunnel.example/webhooks","events":["hearing.scheduled","hearing.rescheduled","deliverable.filed"]}' \
     http://localhost:3000/api/v1/webhook-endpoints
   ```

   The answer carries `secret` (`whsec_…`), shown once.
6. **Configure and start it.** Copy `.env.example` to `.env`, fill it in, then:

   ```sh
   node --env-file=.env --experimental-strip-types src/server.ts
   ```

7. **Try it.** `POST /api/v1/webhook-endpoints/{id}/test` sends a `ping` (which it acknowledges and ignores); set a hearing in Lumilex to see a line arrive.

## Running it as a connected app

The same service can be installed the way an app from outside a firm is: from its manifest, by a partner, through OAuth (docs/developers/oauth.md). Leave `LUMILEX_KEY` unset and it runs that way ([`src/connect.ts`](src/connect.ts)).

1. **Start Lumilex locally** (`npm run setup:local`, `npm run dev`). The firm needs **Connected apps**: an operator turns it on for the firm on `/platform`, and a partner installs it from Apps.
2. **Open a tunnel** to port 8787, as above. Lumilex fetches the manifest from it, so the name must resolve to a public address.
3. **Make the signing key**: `node --experimental-strip-types src/setup-key.ts .notifier-key.json`. The private half stays in that file (mode 600); the public half goes into the manifest.
4. **Configure and start it.** In `.env`, leave `LUMILEX_KEY` and `WEBHOOK_SECRET` empty and set `PUBLIC_URL=https://<the tunnel's host>`, `SIGNING_KEY_FILE=.notifier-key.json` and the chat settings, then start it as above. It serves its manifest at `/lumilex.json`: [`manifest.json`](manifest.json), moved onto your host (its id becomes your host reversed, `….hearing-notifier`), with your key.
5. **Install it.** As a partner, open `https://<the tunnel's host>/connect`. It sends you to Lumilex's consent page (PKCE S256, a fresh state); **Install** sends you back to `/oauth/callback`, which checks the state and the issuer, exchanges the code with its verifier and a signed assertion, keeps the tokens in `STATE_DIR`, and registers its endpoint, keeping the secret it is given.
6. **Try it** as above. The access token lasts an hour; the service refreshes it a minute early, and each refresh token is used once and replaced.

`npm run verify:apps` installs this service end to end on the local stack: it serves the manifest the service would serve, installs it as a partner through the consent page, and exchanges, calls, registers and refreshes with the code in `src/connect.ts`.

For a Telegram bot, make one with BotFather, add it to the group, and set `CHAT_API_URL=https://api.telegram.org/bot{token}/sendMessage`, `CHAT_TOKEN` to the bot's token and `CHAT_ID` to the group's id.

## How it works

- [`src/verify.ts`](src/verify.ts) checks every delivery: the HMAC over `webhook-id.webhook-timestamp.body` with the endpoint's secret (or the previous one, during a rotation), and a timestamp within five minutes. It remembers the delivery ids it has handled, because Lumilex retries under the same `webhook-id` and may deliver one twice; each retry carries a fresh timestamp, so the five-minute check does not stop a duplicate, and an id is kept for as long as a delivery can be retried (about three days).
- [`src/server.ts`](src/server.ts) reads a hearing from the month ahead, then the month just past, and answers `401` to anything unsigned, `200` once the line is posted, and `503` when Lumilex or the chat could not be reached, so Lumilex retries. A record the API answers `404` for is skipped: it is gone, or no longer within the app's access.
- [`src/lumilex.ts`](src/lumilex.ts) is the whole API client: a bearer key, problem+json errors with their `request_id`, and cursor paging.
- [`src/lines.ts`](src/lines.ts) writes the line. Dates are Manila's.
- [`manifest.json`](manifest.json) describes the same service as a connected app, in the manifest format connected apps use (docs/developers/manifest.md), and passes its checks. Its host and key are placeholders: the running service serves it on its own host with the key `src/setup-key.ts` made.
- [`src/connect.ts`](src/connect.ts) is everything a connected app does to be installed: the manifest it serves, the authorize redirect with PKCE, the callback's checks, the `private_key_jwt` assertion, the code exchange and the rotating refresh.

## Keeping it safe

- **The signing key and the tokens are credentials too.** `.notifier-key.json` and `STATE_DIR` are written mode 600; keep them out of the repository. A key that may have leaked is replaced by making a new one: the manifest carries the new public key, and Lumilex takes it on its next daily check.
- **The key is a credential to your firm's records.** Keep it in a secret manager, never in the repository or a log, and give it only the scopes above.
- **Rotate the key and the signing secret** on a schedule, and at once if either may have leaked. A key is revoked on the app's page in Lumilex and stops working on the next call; rotating the endpoint's secret keeps the old one signing for a day, which is what `WEBHOOK_SECRET_PREVIOUS` is for.
- **Never log payloads.** This service logs the event type and the delivery id and nothing else — a chat failure is logged as `chat answered <status>` or `chat unreachable`, never as the error itself, because the chat URL carries the bot token; the line it posts is the only copy of anything it read, and it goes where the partner who approved the app was told it would.
- **What it reads is what the app's access allows.** A Lawyer-level app is never told about a hearing on a matter it could not open, and cannot read one either.

## Licence

This example is part of the Lumilex repository and is distributed under its licence ([AGPL-3.0](../../LICENSE)). The copyright holder has kept it AGPL for now; a permissive licence for examples may follow.
