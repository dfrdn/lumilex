# Connected apps: OAuth

An app made outside a firm connects to that firm's Lumilex as a **connected app**. It publishes a [manifest](manifest.md) at an https address on its own host, sends a partner to the firm's Lumilex to approve it, and then holds OAuth tokens that act as the firm's account for the app — or, per person, as that person.

`GET /.well-known/lumilex.json` on any instance gives the addresses below (`authorize_url`, `token_url`, `revocation_url`, `issuer`, `api_base`).

## What you need

- A manifest, served as `application/json` from `https://<your host>/…` on port 443, at most 64 KB. Lumilex fetches it from that host only, never follows a redirect, and refuses a host that resolves to a private address.
- An Ed25519 key pair. The public half goes in the manifest's `jwks`; the private half stays on your server. Every call to the token endpoint is signed with it.
- An exact redirect URI, listed in the manifest, on your host or under it.

The firm needs **Connected apps** installed: whoever runs its Lumilex makes it available, and a partner (or, in a firm with no active partner, a lawyer) installs it on the firm's Apps page.

## 1. Send a person to authorize

Redirect the person's browser to `authorize_url` with:

| Parameter | Value |
|---|---|
| `response_type` | `code` |
| `client_id` | your manifest's `id` |
| `manifest_url` | where your manifest is |
| `redirect_uri` | one of the manifest's `redirectUris`, byte for byte |
| `scope` | space-separated, at most what the manifest declares (omit for all of it) |
| `state` | an unguessable value you check on return |
| `code_challenge` | `BASE64URL(SHA256(code_verifier))` |
| `code_challenge_method` | `S256` — nothing else is accepted |
| `grant` | `install` (the firm's own account; the default) or `user` (the person's own grant) |

The firm is the signed-in person's; nothing in the request can name another. What happens next:

- **Not installed yet**: a partner (or, in a firm with no active partner, a lawyer) reads the consent screen and installs it. An admin's approval becomes a request for a partner — no code is issued, and nothing about your request is kept: once a partner approves, send the person through authorize again.
- **Installed**: a partner (or, in a firm with no active partner, a lawyer) connects it again with one click, with no new consent. With `grant=user`, a person who can open the firm's Apps pages — a lawyer, partner, office administrator or finance staff member, not a liaison — connects it for themselves, within what the firm granted, when your `principal` is `delegate` or `both`. `grant=user` before the firm has installed the app is refused.
- **Anything wrong** — a redirect not listed exactly, a missing or `plain` PKCE challenge, a `client_id` that is not the manifest's, scopes beyond the manifest, an invalid or unreachable manifest, a manifest whose digest is not the one a trusted [catalog](catalog.md) lists, a version a catalog revoked, or an install by manifest address on an instance that installs only from its catalogs — is shown on Lumilex's own page. **Lumilex never redirects to an address it has not matched**, so you will not get an error redirect for these.

On success the browser is sent (303) to `redirect_uri?code=…&state=…&iss=…`. Check `state`, and check that `iss` is the instance you sent the person to (RFC 9207). If the person cancels, you get `error=access_denied` with the same `state` and `iss`.

## 2. Exchange the code

`POST token_url`, form-encoded:

```
grant_type=authorization_code
&code=lmx_code_…
&redirect_uri=<the same redirect_uri>
&code_verifier=<the verifier>
&client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
&client_assertion=<a signed JWT, below>
```

The **client assertion** is a compact JWS, `alg: EdDSA`, with your key's `kid` in the header and:

| Claim | Value |
|---|---|
| `iss`, `sub` | your `client_id` |
| `aud` | the exact `token_url` |
| `iat`, `exp` | now, and at most 5 minutes later |
| `jti` | unique per assertion — each is accepted once |

Only `EdDSA` is accepted: `none`, HMAC and every other algorithm are refused. The keys are the ones in the manifest a partner approved; publish new ones in the manifest and they are taken on the next daily check.

A good exchange answers:

```json
{ "access_token": "lmx_at_…", "token_type": "Bearer", "expires_in": 3600,
  "refresh_token": "lmx_rt_…", "scope": "matters:read tasks:read",
  "installation": { "id": "…", "api_base": "https://…/api/v1" } }
```

A code lives 10 minutes and works once. **Presenting a code twice revokes every token it led to.** Errors are RFC 6749's: `invalid_grant` (the code or refresh token, its redirect or its verifier), `invalid_client` (the assertion, 401), `unsupported_grant_type`, and `rate_limited` (429, with `Retry-After`). The token endpoint allows 60 requests a minute per address, and 120 a minute per installation, spent only once your client assertion has been checked ([rate limits](rate-limits.md#the-token-endpoint)). Responses are `Cache-Control: no-store`.

## 3. Call the API

Send `Authorization: Bearer lmx_at_…` to `/api/v1` exactly as an internal app sends a key ([authentication](authentication.md), [errors](errors.md)). An access token lasts an hour. It is accepted only by `/api/v1`: anywhere else it is not a session and is refused.

## 4. Refresh

```
grant_type=refresh_token&refresh_token=lmx_rt_…&client_assertion_type=…&client_assertion=…
```

A refresh token lasts 30 days and is used once: each refresh returns a new access token **and a new refresh token**. Using a spent refresh token again revokes the whole family — every token since the code — on the assumption someone else has a copy. The scopes are at most what the firm grants now.

## 5. Revoke

`POST revocation_url` with `token=<access or refresh token>` and a client assertion (RFC 7009). It always answers 200, and is never rate limited. Revoking a refresh token revokes its family.

## Panels

A panel or action trades the context the page hands it for a five-minute, read-only token held to one record, with `grant_type=urn:ietf:params:oauth:grant-type:token-exchange` at the same `token_url`, authenticated the same way ([panels](panels.md#trading-it-for-a-token)).

## When access ends

- A partner removes the app: every token stops at once, and so does every person's own connection. Your endpoints are sent `app.uninstalled` once ([events](events.md#lifecycle-events)).
- A partner approves a manifest that changes whom you act as: the kind you no longer offer stops at once — your own account's tokens when you become `delegate`, every person's connection when you become `service`.
- A person disconnects it from themselves: their tokens stop at once.
- A person you act for leaves the firm: their grant sees nothing from the next call.
- You publish a manifest asking for more: you keep what was approved, your endpoints are sent `app.reconsent_required`, and calls needing a new scope are `scope_not_granted` (403, with `consent_url`) until a partner approves the change and you get new tokens. Asking for less applies at once. Going back to the approved manifest withdraws the request.
- Whoever runs the instance blocks your app, or Connected apps: every call is `app_suspended`. If they stop making Connected apps available to the firm, every call is `app_not_installed`.
- A catalog the instance trusts revokes the version you run: the instance suspends your app on its next daily run, if its operator lets revocations suspend, and your endpoints are sent `app.suspended` ([catalogs](catalog.md)).

## Webhooks

The manifest's `webhookHosts` and `events` are what a partner approves you to receive; register the endpoint itself with `POST /api/v1/webhook-endpoints` (scope `webhooks:manage`), which returns that endpoint's signing secret once ([webhooks](webhooks.md)). Deliveries are checked against what your app's own account can read, so an app with `principal: "delegate"` receives none.
