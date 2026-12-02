# Rate limits

Calls to `/api/v1` are counted per minute in the firm's database, so every server behind an instance spends from the same count:

| Ceiling | Default |
|---|---|
| per key or access token | 600 |
| per firm, all its apps' keys and tokens together | 3,000 |
| document downloads per key or token (`/files/{id}/content`) | 60 |

Whoever runs your Lumilex can change them per firm on `/platform`.

Every answer that spends a call carries:

- `RateLimit-Limit` — the ceiling that applies to this route for this key
- `RateLimit-Remaining` — calls left this minute
- `RateLimit-Reset` — seconds until the minute ends

Past a ceiling the call is refused with `429 rate_limited` and a `Retry-After` header (seconds). Wait that long; retrying sooner is refused again.

The calls an internal app made over the last week, and how many were refused or failed, are charted per hour on its page in Lumilex.

## The token endpoint

A connected app's calls to `token_url` ([OAuth](oauth.md)) have two ceilings of their own:

- **60 a minute per address**, checked before the code, refresh token or client assertion is looked at. It is counted by each server separately.
- **120 a minute per installation**, counted in the firm's database like the API's. It is spent only after your client assertion has been checked, so someone holding a leaked code or refresh token without your private key cannot use up your budget.

A panel's token exchange is held by the per-address ceiling only. Past either ceiling the answer is OAuth's `rate_limited` (429), with the same headers and `Retry-After`. `revocation_url` is never rate limited.

## Suggestions

An app's [agents](agents.md) may file at most 200 suggestions a day per installation, the day counted in Manila, unless whoever runs the firm's Lumilex set the firm another ceiling, from 1 to 5,000. Past it, `POST /api/v1/proposals` answers `429 rate_limited` without a `Retry-After`: the count starts again at midnight, Manila time. Each filing also spends one call against the per-minute ceilings above.
