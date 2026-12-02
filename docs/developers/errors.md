# Errors

Every error is `application/problem+json` (RFC 9457):

```json
{
  "type": "https://lumilex.co/docs/api/errors#scope_missing",
  "title": "This key was not given the scope this call needs",
  "status": 403,
  "code": "scope_missing",
  "required_scope": "tasks:write",
  "request_id": "6c0e…"
}
```

Branch on `code`, never on `title`. Quote `request_id` (also the `X-Request-Id` header) when asking for help.

| Code | Status | What to do |
|---|---|---|
| `token_malformed` | 401 | Send `Authorization: Bearer` with a key (`lmx_key_…`) or an access token (`lmx_at_…`). It is mistyped, truncated or missing. |
| `token_invalid` | 401 | No such key or access token on this instance. A code or refresh token is never accepted as a bearer. |
| `token_expired` | 401 | Make a new key, or refresh the access token ([OAuth](oauth.md#4-refresh)). |
| `token_revoked` | 401 | Revoked, its app removed, or the account it acts as gone (a person who left the firm, or a kind of account the app no longer offers). Stop calling with it. |
| `scope_missing` | 403 | The key lacks `required_scope`. Make a key with it. |
| `scope_not_granted` | 403 | The firm narrowed the app. A partner approves the scope again at `consent_url`. |
| `record_out_of_scope` | 403 | A panel's token reaches only the record it was opened beside, read-only ([panels](panels.md)). Ask the page for a context for the other record. |
| `app_suspended` | 403 | The app is suspended (a catalog revoked its version), or whoever runs this Lumilex blocked it, the Developer API or Connected apps. |
| `agent_not_permitted` | 403 | Filing a suggestion: the agent is not one your approved manifest declares, the firm has paused it or switched it off, or the call is not from the app's own account. See [agents](agents.md). |
| `app_not_installed` | 404 | What the app rides on is not installed in the firm — the Developer API for an internal app, Connected apps for a connected one — or the practice area this call reaches is not. |
| `not_found` | 404 | No such record, or none this app may see. The two are deliberately the same answer. |
| `validation_failed` | 400 | `errors` lists JSON pointers into the query or body, with what is wrong. |
| `webhook_not_allowed` | 422 | The endpoint's URL or events are outside what the firm approved for this app. `errors` names each (`/url`, `/events`). A new host or event needs a partner — see [webhooks](webhooks.md). |
| `rate_limited` | 429 | Wait `Retry-After` seconds. A suggestion refused for the firm's daily ceiling carries no `Retry-After`: file again after midnight, Manila time. See [rate limits](rate-limits.md). |
| `idempotency_conflict` | 409 | This `Idempotency-Key` was used for a different request. |
| `idempotency_in_progress` | 409 | A request with this `Idempotency-Key` is still running. Wait `Retry-After` seconds and send it again. |
| `misdirected_host` | 421 | This key or token belongs to a firm served at another address. Call that address, or the instance's own. |
| `internal_error` | 500 | Retry later; report the `request_id` if it persists. |

**Retrying writes.** Send an `Idempotency-Key` header (any string up to 200 characters, unique per intended write) on `POST` and `PATCH`. A retry with the same key and the same body returns the first answer (`Idempotent-Replayed: true`) without writing again. A retry that arrives while the first request is still running gets `idempotency_in_progress` rather than a second write. When the first request failed on our side (a 5xx), nothing is kept against the key, so the same key may be retried.
