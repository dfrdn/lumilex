# Security

Lumilex holds law firms' client records, so we take reports seriously.

## Reporting a problem

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/dfrdn/lumilex/security/advisories/new),
not in a public issue or pull request. Include what you found, how to reproduce
it, and what someone could do with it.

We will acknowledge your report, keep you told of progress, and credit you when
the fix is released, unless you would rather not be named.

## Testing

Test against your own local instance (`npm run setup:local`). Don't test
against the public demo at demo.lumilex.co beyond ordinary use, and never
against an instance that holds a real firm's data. Test apps, webhooks and
catalogs with your own fixtures (`docs/developers/quickstart.md` sets up an
internal app on a local instance), never against someone else's app or server.

## Scope

The things that matter most:

- one firm reading or changing another firm's records, files or settings;
- a client in the portal seeing anything beyond what the portal shows them;
- a signed-in person reaching a page, record or action their role doesn't allow;
- firm content reaching an AI provider or other third party without the firm's
  consent switch;
- credentials, tokens or secrets exposed;
- an API key or OAuth token reading or writing beyond its firm, its scopes or
  the access level a partner chose, or still working after it was revoked;
- a flaw in the OAuth flow (authorization, PKCE, client assertion, refresh)
  that issues a token nobody approved;
- an app installed, widened or re-consented without a partner's approval
  (or, in a firm with no active partner, a lawyer's);
- a webhook or other outbound request that reaches a private network address
  or a host the firm did not approve, or a webhook signature that can be
  forged;
- a panel's frame, its signed context or the token it trades for reading more
  than the one record a person has open, or writing anything;
- an agent changing a record instead of filing a suggestion for a person to
  accept;
- an instance accepting a catalog whose signature, sequence or expiry should
  have refused it, installing a version whose digest differs from its listing,
  or keeping an installation active after a trusted catalog revoked its
  version.

## Reported elsewhere

- **The Lumilex catalog** — its listings, publisher checks and signing — lives
  in its own repository, [dfrdn/lumilex-apps](https://github.com/dfrdn/lumilex-apps),
  and problems with it are reported there. Nothing is signed or served at
  apps.lumilex.co until that repository's setup is finished. How an instance
  checks a catalog is in scope here.
- **A third-party app** is its publisher's code. Report a problem in it to its
  publisher; an app's catalog page shows the publisher's security contact
  when the catalog lists one. How Lumilex limits what an app can reach is in
  scope here.
