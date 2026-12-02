# Contributing to Lumilex

Thank you for helping. Lumilex is practice management for Philippine law
firms, and it gets better when the people who practise, and the people who
build for them, improve it together.

## Ways to help

- **Report a bug or ask for something.** Open an issue. Say what you did, what
  you expected and what happened.
- **Legal content.** Deadline rule sets, codes and corrections to a provision
  are some of the most useful contributions, and you don't need to write code.
  Open an issue with the form that fits (new rule set, rule set correction,
  provision correction, new code) and name the signed copy or official edition
  it comes from. [docs/contributing-content.md](docs/contributing-content.md)
  says what happens next.
- **Code and documentation.** Pull requests are welcome. For anything large,
  open an issue first so we can agree on the approach. A change to how the
  system is shaped starts as an RFC in [docs/rfcs/](docs/rfcs/).

## Never include client information

Issues, pull requests, screenshots and test data must not contain a real
client's name, a case title, a person's details, a TIN or anything else a firm
owes confidentiality over. Use invented names. The public demo's firm, Lumilex
& Partners, is fictional and is a safe source for screenshots.

## How this repository works

This repository is published as release snapshots: each release is one
commit, made from the maintainers' working tree. So an accepted pull request is
not merged here directly. A maintainer applies it to the working tree, it ships
in the next release, and the pull request is closed with a link to that
release. You are credited in the release commit with a `Co-authored-by` line.

## Setting up

[README.md](README.md#getting-started) gets you a local instance with
`npm run setup:local`. [docs/self-hosting.md](docs/self-hosting.md) covers the
rest.

[CLAUDE.md](CLAUDE.md) is the editing contract: how firm separation, row-level
security, storage, the AI gate, migrations and the rest are meant to work, and
why. Read the sections your change touches before you start. Most of its rules
exist because something broke without them.

## Before you open a pull request

`npm run verify` runs every check below and stops at the first failure.

- `npm run verify:types` and `npm run verify:test` must pass.
- The static audits (`verify:service-role`, `verify:firm-id`, `verify:ai-gate`,
  `verify:route-auth`, `verify:person-shaped`, `verify:status-literal`,
  `verify:content`, `verify:api`, `verify:app-gate`, `verify:outbound`,
  `verify:core-boundary`, and `verify:cron`, which runs with `--static-only`)
  read files only and must pass too. `verify:api` fails when
  `public/api/v1/openapi.json` is stale (regenerate it with
  `npm run api:openapi`), and `verify:content` when a file generated from
  `data/` is (`npm run content:check -- --write`). `verify:brand` skips
  without the maintainers' untracked term list; a maintainer runs it.
- The probes (`verify:rls`, `verify:storage`, `verify:platform`,
  `verify:apps`) need a database: run them against your local stack when your
  change touches the database, storage, `/platform`, apps or the API. Part of
  `verify:storage` and `verify:platform`, and all of `verify:apps`'s live
  checks, also need the dev server running. For `verify:apps` start it as
  `PROBE_MANIFEST_ORIGIN=http://127.0.0.1:54390 npm run dev`; `verify:apps`
  fails without it. If you can't run them, say so in the pull request and a
  maintainer will.
- A change people would notice updates the user guides in
  [docs/guides/](docs/guides/) in the same pull request.

## Sign your commits (DCO)

Lumilex uses the [Developer Certificate of Origin](https://developercertificate.org/).
By adding a `Signed-off-by` line to a commit, you certify that you wrote the
change, or otherwise have the right to submit it under this project's licence.
It is a statement, not an agreement to sign: you keep the copyright in your
work.

Add the line with `-s`:

```bash
git commit -s -m "Describe the change"
```

It uses the name and email in your git config:

```
Signed-off-by: Your Name <you@example.com>
```

A check on every pull request looks for the line on each commit. If you forgot
it:

```bash
git rebase --signoff main
```

```bash
git push --force-with-lease
```

## Licence

Lumilex is licensed under the [GNU AGPL v3](LICENSE) (`AGPL-3.0-only`), and
your contribution is licensed under the same terms. That includes the example
apps in [examples/](examples/). Legal texts such as the
Rules of Court and the codes are public government works. Take them from the
signed copy or an official edition, never from a website's text alone.

## Security

Please don't report security problems in a public issue. See
[SECURITY.md](SECURITY.md).
