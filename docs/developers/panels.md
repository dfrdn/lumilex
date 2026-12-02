# Panels and actions

A connected app can show itself on a record's page in Lumilex: a **panel**, your own page in a frame under the record, or an **action**, an entry that opens your page in a new tab. Both are declared in the [manifest](manifest.md) a partner approves. Neither gives your app anything by being shown: what it learns comes from a short-lived **context** for the record a person has open, which you trade for a token that reads only that record, as that person.

## Where they go

| `location` | The page | The scope you need |
|---|---|---|
| `matter` | a matter | `matters:read` |
| `client` | a client | `clients:read` |
| `deliverable` | a deliverable | `deliverables:read` |
| `subject:corporation` | a company | `subjects:read` |
| `subject:trademark` | a mark | `subjects:read` |
| `subject:case` | a case | `subjects:read` |

```json
"panels": [
  { "id": "hearings", "location": "matter", "title": "Upcoming hearings",
    "url": "https://panels.notifier.example.com/matter", "height": 320 }
],
"actions": [
  { "id": "post", "location": "matter", "label": "Post to chat",
    "url": "https://notifier.example.com/actions/post" }
]
```

Every `url` is an exact https address on your manifest host or under it (no port, no fragment, never the instance's own address). The hosts of your panels and actions are part of what a partner approves; your panels' hosts are the only origins a record page lets frame (an action opens in a new tab, so its host is never framed). **A panel or action on a kind of record you were not approved for is a widening**: you keep what was approved until a partner approves the change, as for a new scope.

A panel shows only while the firm grants the scope of its location. A partner sees each panel and action listed on the consent screen.

## The frame

Your page loads in `<iframe sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" allow="">`, under chrome Lumilex draws: the panel's title, your app's name and **From \<your host\>**. You cannot navigate the page around you, and nothing you draw can reach outside the frame. Set your own `frame-ancestors` to the Lumilex instances you serve.

Load the SDK, under 2 KB, from the instance. It is served with no session, like the manifest schema, so your cross-site request for it works:

```html
<script src="https://<instance>/sdk/lumilex-panel.js"></script>
<script>
  Lumilex.ready(async ({ token, origin }) => {
    // token: a context for the record on screen. Trade it (below) on your server.
    const res = await fetch('/api/lumilex/context', { method: 'POST', body: token });
    // …render, then:
    Lumilex.resize(document.body.scrollHeight);
  });
</script>
```

- `Lumilex.ready(callback)` tells the page you are ready; it answers with a context, posted to your exact origin. Call it again for a fresh one when the last has expired.
- `Lumilex.resize(height)` asks for a height between 120 and 1200 pixels.
- `Lumilex.toast(message, tone)` shows a short notice under your app's name; `tone` is `info`, `success` or `error`.

The page accepts these three messages only from your frame's own window and your panel's exact origin, and ignores anything else.

## The context

A compact JWS, `alg: EdDSA`, signed by the instance — never by you, so a context you hold proves the instance made it. Check it against `jwks_url` from `GET /.well-known/lumilex.json` (`/.well-known/lumilex/jwks.json`), which lists the current key and, during a rotation, the previous one.

| Claim | Value |
|---|---|
| `iss` | the instance's origin |
| `aud` | your app's id |
| `sub` | a pseudonym for the person viewing: the same for them every time within this installation, unrelated to anything outside it. Use it to keep their settings; it is not their identity |
| `rec` | the record: `{ "type": "matter" \| "client" \| "deliverable" \| "subject", "id": "…" }`, with `matter_id` for a deliverable on a matter and `subject_type` (`corporation`, `trademark`, `case`) for a subject |
| `purpose` | `panel` or `action` |
| `ins` | your installation's id |
| `vw` | sealed for the instance. Pass it through; you cannot read it |
| `jti`, `iat`, `exp` | unique, now, and five minutes later |

A context is made only for a record the person can open. Lumilex never makes one for a record they cannot see.

## Trading it for a token

On your server, `POST token_url` (RFC 8693), form-encoded, with a [client assertion](oauth.md#2-exchange-the-code):

```
grant_type=urn:ietf:params:oauth:grant-type:token-exchange
&subject_token=<the context>
&subject_token_type=urn:ietf:params:oauth:token-type:jwt
&client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
&client_assertion=<your assertion>
```

```json
{ "access_token": "lmx_at_…", "issued_token_type": "urn:ietf:params:oauth:token-type:access_token",
  "token_type": "Bearer", "expires_in": 300, "scope": "matters:read tasks:read",
  "record": { "type": "matter", "id": "…" },
  "installation": { "id": "…", "api_base": "https://…/api/v1" } }
```

The token:

- **acts as the person viewing**, whatever your app's `principal` — never as your app's own account. They see what they could already open, and nothing once they leave the firm;
- holds only the **read** scopes of what the firm granted you (`*:read` and `files:content`). Any write is refused;
- reaches **only the record**: a deliverable on a matter opens that matter. Calls answer `record_out_of_scope` (403) for anything else — another record, a list not filtered to it (`GET /deliverables?matter_id=<the matter>` is; `GET /deliverables` is not), and endpoints that reach no single record (`/people`, `/events`, `/calendar-items`). `/me`, `/meta` and `/event-types` work;
- lasts **five minutes**, with no refresh token. Ask the page for a new context.

| Record | What the token reads |
|---|---|
| a matter (or a deliverable on one) | `GET /matters/{id}`; `GET /deliverables`, `/tasks`, `/files`, `/time-entries` with `matter_id`; one deliverable, task or file of it, and a file's content |
| a client | `GET /clients/{id}`; `GET /matters` and `/invoices` with `client_id`; one matter or invoice of it |
| a subject | `GET /subjects/{id}` |
| a deliverable with no matter | `GET /deliverables/{id}` |

Each context is used once. The exchange is held by the token endpoint's per-address [rate limit](rate-limits.md#the-token-endpoint). Errors:

| Error | Status | Meaning |
|---|---|---|
| `invalid_token` | 401 | The context was not signed by this instance, or was altered |
| `invalid_client` | 401 | Your assertion failed — or the context was made for another app |
| `invalid_grant` | 400 | Already used, expired, your app no longer installed, or the person no longer at the firm |
| `invalid_request` | 400 | A missing or different `subject_token_type` |

## Actions

A person chooses **\<label\> · \<your app\>** on the record's page. Lumilex makes a context with `purpose: action` — recorded in the firm's audit log — and opens your `url` in a new tab by **POSTing** a form with one field, `lumilex_context`. The context is never in a URL, so it is in no history, log or `Referer`, and your tab has no handle on the Lumilex one. Trade it exactly as a panel's.

## When it stops

Removing your app removes its panels and actions from the next page load, and every token it holds stops at once. A firm narrowing your grant past a location's scope hides that placement.
