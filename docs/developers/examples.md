# Examples

Working apps in the Lumilex repository, under [`examples/`](../../examples/). Each is a separate service with its own `package.json`, built only on the public API and webhooks; none is part of what a firm's instance deploys. For now they are under the repository's licence, AGPL-3.0, like the rest of Lumilex.

## Hearing notifier

[`examples/notifier`](../../examples/notifier/README.md) posts one line to a team chat when a hearing is set or moved, or a deliverable is filed.

- **Scopes:** `calendar:read`, `deliverables:read`, `matters:read`, `webhooks:manage`.
- **Events:** `hearing.scheduled`, `hearing.rescheduled`, `deliverable.filed`.
- **What it shows:** verifying a Standard Webhooks signature by hand and deduplicating on `webhook-id`; answering `2xx` only once the work is done, so a failure is retried; reading the record an event names, under the app's own access; a small client with problem+json errors and cursor paging; keeping the key and the secret in the environment and out of every log.
- **Running it:** against `npm run setup:local`, with a tunnel in front of it, as its README describes. Its verifier is tested in the repository's `npm test`, on the same published vectors Lumilex signs with.
- **As a connected app:** its `manifest.json` describes the same service in the [manifest format](manifest.md) connected apps are installed from ([OAuth](oauth.md)).
