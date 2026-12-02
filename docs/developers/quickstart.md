# Quickstart

Against a local instance (`npm run setup:local`, see [docs/self-hosting.md](../self-hosting.md)).

1. **Entitle the firm.** On `/platform`, open the firm and, under **Features & credentials**, switch on **Entitled** for `api_access` (in the Integrations group). That makes the Developer API available; it does not install it.
2. **Install it.** Sign in as a partner (or, in a firm with no active partner, a lawyer), open **Apps → Developer API** and **Install**. An office administrator can only ask a partner to.
3. **Create an internal app.** On the Developer API's page, **New internal app**. Give it a name, tick `matters:read` and `tasks:read`, choose **Admin** access, say where the data goes, and **Install**.
4. **Make a key.** On the app's page, **Keys → New key**. Copy it: it is shown once.
5. **Call the API.**

```sh
export LUMILEX_KEY='lmx_key_…'
curl -s -H "Authorization: Bearer $LUMILEX_KEY" http://localhost:3000/api/v1/me
curl -s -H "Authorization: Bearer $LUMILEX_KEY" 'http://localhost:3000/api/v1/matters?limit=20'
```

`/me` answers with the app, the installation, the key's prefix and expiry, the scopes this key may use now, and the account it acts as.

To create a task (needs `tasks:write`):

```sh
curl -s -X POST -H "Authorization: Bearer $LUMILEX_KEY" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 6f1c2f0e-create-hearing-prep' \
  -d '{"name":"Prepare exhibits","matter_id":"matter-…","due_date":"2026-12-15"}' \
  http://localhost:3000/api/v1/tasks
```

Uploading a document is two calls: `POST /api/v1/files/uploads` returns an `upload_url` to `PUT` the bytes to and a `storage_path`; then `POST /api/v1/files/uploads/{id}/complete` with the same `matter_id`, `name` and `storage_path` makes it a file on the matter. Both need `files:write`.

What a key can reach is decided twice: by its scopes, and by the access level of the app's account. An app's account is on no matter's team, so a **Lawyer** app reads no matter at all; choose **Admin** (or **Finance**, for billing) when it reads matters.
