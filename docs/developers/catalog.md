# Catalogs

A **catalog** is a signed list of connected apps and content packs. Whoever runs a Lumilex instance chooses which catalogs it trusts; the firms on it browse them under **Apps → Catalog** and install from them. A catalog is optional: an instance with none still installs apps by their manifest address, if its operator allows that.

The JSON Schema is `/schemas/catalog.v1.json` on every instance (in this repository, `public/schemas/catalog.v1.json`).

## The format

```json
{
  "format": "lumilex.catalog/1",
  "issued_at": "2026-12-08T00:00:00Z",
  "expires_at": "2026-12-15T00:00:00Z",
  "sequence": 42,
  "publishers": [
    { "id": "acme", "name": "Acme", "verified_domain": "acme.example", "security_contact": "security@acme.example" }
  ],
  "apps": [
    {
      "id": "example.acme.hearing-notifier", "kind": "connected", "publisher": "acme",
      "name": "Hearing notifier", "summary": "Posts tomorrow's hearings to your team chat.", "categories": ["integrations"],
      "install_url": "https://acme.example/lumilex/install",
      "versions": [{ "version": "1.2.0", "manifest_url": "https://acme.example/lumilex.json", "sha256": "…" }],
      "verified": { "by": "Lumilex", "on": "2026-11-20", "expires": "2027-11-20", "review": "security-review-v1", "manifest_sha256": "…" }
    },
    {
      "id": "example.lawyer.nlrc-2026", "kind": "content", "publisher": "lawyer",
      "name": "NLRC deadlines 2026", "summary": "Appeal and reconsideration periods under the NLRC rules.", "categories": ["deadlines"],
      "content": { "format": "lumilex.rule-set/1", "url": "https://lawyer.example/nlrc-2026.json", "sha256": "…" }
    }
  ],
  "revoked": [{ "app": "example.acme.hearing-notifier", "versions": ["1.1.0"], "reason": "Sent more than it disclosed.", "on": "2026-12-01" }]
}
```

- `sha256` values are 64 lowercase hex characters: the digest of the exact bytes served at that address.
- A publisher's `verified_domain` is present only once its maintainers have proved it controls that domain. **An app's id must begin with that domain reversed** (`acme.example` → `example.acme.`), and a connected app's id must also be its manifest host reversed and then one name, the rule its [manifest](manifest.md) is held to. `install_url` is on the app's own host.
- `revoked[].versions` lists versions, or `"*"` for every version.
- A content pack's address serves a JSON array of [rule set files](../../public/schemas/rule-set.v1.json) (`lumilex.rule-set/1`), each checked against a source by someone it names.

Anything else — an unknown field, a listing whose publisher is not listed, an id that does not match its domain — refuses the whole catalog.

## Signing

Next to `catalog.json` serve `catalog.json.sig`:

```json
{ "kid": "2026-1", "sig": "<base64 Ed25519 signature over the exact bytes of catalog.json>" }
```

An instance keeps a catalog only when:

1. the signature verifies with the key of that `kid` among the keys its operator pinned (one to five);
2. its `sequence` is higher than the last one it accepted (serving the same catalog again is fine; serving an older one is refused as a rollback);
3. `expires_at` is in the future and **at most 14 days away**, so a catalog must be re-signed at least every two weeks; a catalog that stops being re-signed stops being offered;
4. `issued_at` is not in the future.

A refused catalog leaves the last good copy in place, and the operator sees why on `/platform/apps`. To rotate a key, have operators pin the new `kid` (Keys, on the catalog's row on `/platform/apps`) before you sign with it, and tell them when the old one can be unpinned.

`scripts/catalog-sign.ts` in this repository makes a key (`keygen <kid> <file>`, printing the public half to pin) and signs a catalog (`sign <catalog.json> <key> <kid>`, after checking it against the schema).

## What installing from a catalog does

- **A connected app.** The firm's **Install** sends the person to your `install_url` with `?lumilex=<the firm's Lumilex address>`. Read that instance's `/.well-known/lumilex.json` and start [authorization](oauth.md) there with the `manifest_url` of a version you listed. The instance fetches the manifest and refuses it unless its sha256 is the one the catalog lists (`manifest_mismatch`) — so publish a new version, with a new digest, through the catalog before you change what that address serves.
- **Verified** shows only when a review covers exactly the manifest being installed and has not expired, and the publisher proved its domain. Anything else shows **Not reviewed**. A firm's partner still reads and approves what the app may see either way.
- **A revoked version** cannot be installed, and an installed one is suspended on the instance's next daily run if its operator lets revocations suspend: every token gets 403 `app_suspended`, and your endpoints are sent [`app.suspended`](events.md#lifecycle-events).
- **A content pack.** A partner reads who made it, who checked it and against what, and which of your sets it updates, then adds it: its rule sets become the firm's, marked as yours — by your `verified_domain` when you have one, otherwise by your publisher id in that catalog, so a publisher of the same id in another catalog is someone else. A later version of your pack updates your sets; a pack that would replace a set the firm made, or one from another publisher, is refused whole. A pack you revoke with `"versions": ["*"]` can no longer be added.

## The Lumilex catalog

`/platform/apps` offers the Lumilex catalog in one step: it fills in `https://apps.lumilex.co/catalog.json`, and the operator still pastes the signing key its maintainers publish. Its listings, publisher checks and signing live in their own repository, [github.com/dfrdn/lumilex-apps](https://github.com/dfrdn/lumilex-apps). Nothing is signed or served at `apps.lumilex.co` until that repository's maintainer completes its setup, so until then no instance can trust it.

## Running your own

An operator can trust any catalog: a firm network's own list of approved internal tools, a regional bar's content packs. Publish the two files on an https host you control, pin your key on `/platform/apps`, and re-sign with a higher `sequence` at least every 14 days. See [self-hosting](../self-hosting.md#catalogs).
