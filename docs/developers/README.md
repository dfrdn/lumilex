# The Lumilex API

A firm's own software reads and updates its Lumilex records through `/api/v1`, as an **internal app** a partner approved, with **API keys** — or, for software made outside the firm, as a **connected app** a partner installed from its manifest, with OAuth tokens. Every call runs as the app's own account, under the same access rules as a person at the access level the partner chose — or, for a connected app a person connected for themselves, as that person — narrowed to the scopes the app was given. In a firm with no active partner, a lawyer approves in the partner's place.

- [Quickstart](quickstart.md) — a local instance, an internal app and a first call
- [Authentication](authentication.md) — keys and tokens, what they look like, scopes, rotation and revocation
- [Errors](errors.md) — problem+json and every code
- [Paging](paging.md) — cursors, `limit` and `updated_since`
- [Rate limits](rate-limits.md) — the per-minute ceilings and their headers, the token endpoint's, and the daily ceiling on suggestions
- [Webhooks](webhooks.md) — endpoints, signatures, retries, the delivery log and the pull feed
- [Events](events.md) — every event, the scope it needs and what its payload says
- [Building an app](building-an-app.md) — what an app needs, approval, keys, calls and events, start to finish
- [Examples](examples.md) — working apps in this repository, starting with the hearing notifier
- [Connected apps: OAuth](oauth.md) — an app from outside the firm: authorize with PKCE, a signed client assertion, tokens, refresh and revocation
- [The manifest](manifest.md) — what a connected app says about itself, and how a change to it is handled
- [Panels and actions](panels.md) — a connected app on a record's page: the frame, the signed context, and the read-only token it trades for
- [Agents and suggestions](agents.md) — software that suggests tasks and deadline chains on its own initiative, for a person to accept or dismiss
- [Catalogs](catalog.md) — signed lists of apps and content packs an instance trusts: the format, signing, Verified and revocation

The contract is the OpenAPI document every instance serves at `/api/v1/openapi.json` (in this repository, `public/api/v1/openapi.json`). `GET /.well-known/lumilex.json` says where an instance's API is, and `/.well-known/lumilex/jwks.json` holds the keys its panel contexts are signed with.

Versioning: nothing is removed from v1 — no operation, field, enum value or status. A change that would remove one is a v2.
