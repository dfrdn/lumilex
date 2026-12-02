# Authentication

An internal app calls with an API key. A connected app calls with an OAuth access token instead (`lmx_at_…`, the same shape with another tag); how it gets one is in [OAuth](oauth.md), and everything below about scopes and the app's account holds for it too.

Every call carries one key or token:

```
Authorization: Bearer lmx_key_<43 characters><6 characters>
```

- **The format** is `lmx_key_` then 43 base62 characters (256 random bits) then a 6-character CRC-32 checksum of everything before it. A mistyped or truncated key is refused (`token_malformed`) without the server looking anything up. The `lmx_` prefix is meant for secret scanners: a key committed to a repository can be found by its shape, and its checksum verified, before anyone uses it. Treat one like a password.
- **Shown once.** Lumilex stores only a hash of the key and its first 16 characters, which is how keys are told apart on the app's page. A lost key cannot be recovered: make a new one.
- **Expiry.** Every key expires, 1 to 366 days after it is made (90 by default). An expired key is refused with `token_expired`.
- **Rotation.** **Rotate** on the app's page makes a new key and either revokes the old one at once or keeps it working for 24 hours, so a running system can switch without an outage.
- **Revocation** is immediate (`token_revoked`). Removing the app revokes every key it has. If whoever runs the instance stops making the Developer API available to the firm, every internal app's calls answer `app_not_installed` (`app_suspended` when they block it).
- **Cookies are ignored** on `/api/v1`: a browser session is not a key, and a key is not a session. A key sent to any other Lumilex route is refused.
- **One firm per key.** A key belongs to the firm whose partner approved its app. Sent to an address that serves another firm, it is refused with `misdirected_host` (421). The instance's own address works for every firm's keys.

What a key may do:

1. **Its scopes**, chosen when it is made, within what the app was granted. A call outside them is `scope_missing`.
2. **The app's grant**. A partner or an office administrator can narrow it at any time; widening it needs a partner's approval. In a firm with no active partner, a lawyer does both. A key's scope the grant no longer covers is `scope_not_granted`, with a `consent_url` where a partner can approve it again.
3. **The app's account**: a service account at **Lawyer**, **Finance** or **Admin** access. Every row it reads or writes is decided by the same access rules as a person at that level. It is never a partner, and it is on no matter's team, so a **Lawyer** account reads no matter: choose **Finance** or **Admin** for an app that reads matters. A connected app's token issued for a person acts as that person instead ([OAuth](oauth.md)).

| Scope | What it reaches |
|---|---|
| `clients:read` | client names, codes and contacts |
| `matters:read` | matters, their team and status |
| `subjects:read` | companies, marks and cases, with their stored status — never TIN, ID numbers or addresses |
| `deliverables:read` | deliverables: status, assignee, due dates |
| `tasks:read`, `tasks:write` | tasks; create and change them |
| `calendar:read` | hearings, meetings and deadlines |
| `files:read` | file details only |
| `files:content` | the documents themselves; each download is recorded |
| `files:write` | upload documents to matters |
| `time:read` | time records |
| `invoices:read` | invoices and payments |
| `people:read` | staff names, roles and emails — never salaries |
| `webhooks:manage` | the app's own [webhook](webhooks.md) endpoints |
| `proposals:write` | file [suggestions](agents.md) for a person to accept or dismiss — only a connected app with agents |

`matters:write`, `deliverables:write` and `library:read` can be granted already, but no v1 endpoint uses them yet. `settings`, `audit` and `expenses` are never granted to an app. `write` does not include `read`: an app that changes tasks and reads them asks for both. `files:content` includes `files:read`.

Everything an app writes, and every document it downloads, is in the firm's audit log under the app's name with *(app)* after it, with the key that did it.
