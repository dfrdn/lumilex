# The connected-app manifest

A connected app describes itself in one JSON document, served from `https://<your host>/…`. The JSON Schema is `/schemas/app-manifest.v1.json` on every instance (in this repository, `public/schemas/app-manifest.v1.json`); the rules below that a schema cannot hold are checked against the address the manifest was fetched from. A firm's **Connected apps** page has a **Check** box that runs every rule on a manifest address and lists each problem with its JSON pointer.

[`examples/notifier/manifest.json`](../../examples/notifier/manifest.json) is a complete one.

## Fields

The table is generated from the schema Lumilex enforces, so its limits are the real ones.

<!-- generated: manifest fields (npm run content:check -- --write) -->
| Field | | Shape | Rule |
|---|---|---|---|
| `manifestVersion` | required | `1` |  |
| `id` | required | text, at most 120 characters | Your manifest host reversed, then one name: a manifest on `notifier.example.com` has an id `com.example.notifier.<name>`. `co.lumilex.` and `internal.` are reserved. |
| `version` | required | text, at most 40 characters | A semantic version such as `1.2.0`. |
| `name` | required | text, at most 60 characters |  |
| `publisher` | required | { `name`: text, at most 80 characters; `url`: an https address (at most 2000 characters); `email`: an email address (at most 200 characters) } |  |
| `description` | required | text, at most 500 characters |  |
| `homepage` | required | an https address (at most 2000 characters) |  |
| `privacyPolicy` | required | an https address (at most 2000 characters) |  |
| `support` | required | an https address (at most 2000 characters) |  |
| `icon` | required | { `png_base64`: text, at most 65540 characters } | A square PNG of 64–256 pixels, at most 48 KB once decoded, embedded as base64. The firm keeps its own copy; no viewer's browser ever asks your server for it. No SVG, no URL. |
| `redirectUris` | required | a list of 1–5 items, each an https address (at most 2000 characters) | Each an exact https address on your manifest host or under it: no fragment, no wildcard, no port, no IP address, never the Lumilex instance's own address or a firm's. Each listed once. |
| `jwks` | required | { `keys`: a list of 1–3 items, each { `kty`: `"OKP"`; `crv`: `"Ed25519"`; `x`: text; `kid`: text, at most 64 characters; `use`?: `"sig"`; `alg`?: `"EdDSA"` } } | Ed25519 public keys (`kty: "OKP"`, `crv: "Ed25519"`), each with its own `kid`. A key with a private part (`d`) is refused. |
| `principal` | required | one of `service`, `delegate`, `both` | `service` acts as an account of its own, `delegate` only as each person who connects it, `both` either. |
| `serviceRole` | optional | one of `lawyer`, `finance`, `admin` | The access level of the app's own account. Required unless `principal` is `delegate`, and absent then. Never a partner. |
| `scopes` | required | a list of 1–30 items, each { `scope`: text, at most 40 characters; `why`: text, at most 200 characters } | Each [scope](authentication.md) once, with why you need it. `settings`, `audit` and `expenses` are never granted. `proposals:write` only with `agents`, and then nothing else but reads and `webhooks:manage`. |
| `disclosures` | required | a list of at most 10 items, each { `id`: text, at most 60 characters; `to`: text, at most 120 characters; `what`: text, at most 500 characters; `purpose`: text, at most 300 characters; `retention`: text, at most 200 characters; `location`: text, at most 120 characters } | Where what you read goes, each with its own `id`. At least one if you read anything. |
| `webhookHosts` | optional | a list of at most 5 items, each text, at most 253 characters | Lowercase host names events may be sent to: your manifest host or under it, never the instance's or a firm's. Required when you receive events. |
| `events` | optional | a list of at most 30 items, each text, at most 60 characters | [Events](events.md) you receive, each needing its read scope, with `webhooks:manage` and `webhookHosts`. Not with `principal: "delegate"`. |
| `panels` | optional | a list of at most 10 items, each { `id`: text, at most 40 characters; `location`: one of `matter`, `client`, `deliverable`, `subject:corporation`, `subject:trademark`, `subject:case`; `title`: text, at most 40 characters; `url`: an https address (at most 2000 characters); `height`: integer } | [Panels](panels.md): your page in a frame on a record's page. Each with its own `id`, a `location` (`matter`, `client`, `deliverable`, `subject:corporation`, `subject:trademark`, `subject:case`) whose read scope you hold, a `title`, an exact https `url` on your manifest host or under it, and a `height` of 120–1200 pixels. |
| `actions` | optional | a list of at most 10 items, each { `id`: text, at most 40 characters; `location`: one of `matter`, `client`, `deliverable`, `subject:corporation`, `subject:trademark`, `subject:case`; `label`: text, at most 40 characters; `url`: an https address (at most 2000 characters) } | [Actions](panels.md#actions): an entry on a record's page that opens your page in a new tab, posting it a context. The same `id`, `location` and `url` rules as panels, with a `label`. |
| `agents` | optional | a list of at most 5 items, each { `key`: text, at most 40 characters; `name`: text, at most 60 characters; `description`: text, at most 300 characters; `proposes`: a list of 1–2 items, each one of `task`, `deadline_chain` } | [Agents](agents.md): software of yours that files suggestions a person accepts or dismisses. Each with its own kebab-case `key`, a `name`, a `description` and the kinds it `proposes`. Needs `proposals:write` and `principal` `service` or `both`, and then only read scopes and `webhooks:manage` beside it. |
<!-- /generated -->

Nothing else is accepted: an unknown field is an error.

## What the partner sees

The consent screen shows your name, **your manifest's host in bold**, whether a catalog the instance trusts has reviewed this exact version (**Verified**) or not (**Not reviewed**, see [catalogs](catalog.md)), each scope with your `why`, each disclosure as a card, who you act as, and your redirect and webhook addresses. The partner's approval is of exactly that document: if it changes between their reading it and confirming, they are shown the new one.

## Changing it

Lumilex fetches each installed app's manifest once a day.

- **New keys, a new version, new wording**: taken as they are.
- **Less** (a scope, address, event or disclosure removed): applied at once, and existing tokens lose the removed scopes.
- **More** (a new scope, address, event or recipient, a different access level or principal): held. You keep what was approved, and the firm's partners are asked to approve the change.
- **Unreadable** for 14 days: the partners are told once. Nothing is taken away for it.

Keep the manifest at the address it was installed from: authorize checks `manifest_url` against it.
