# Contributing rule sets and the law

Lumilex carries three kinds of content that are the same for every firm: the
**deadline rule sets** (the periods that run from a triggering event), the
**codes** (the Labor Code, the Revised Corporation Code) and the **Rules of
Court**. Each lives in a file under `data/`, and every firm gets it through
`npm run content:import`. This page is for the lawyers who propose content and
the maintainers who turn a proposal into a file.

## For lawyers: open an issue

You never edit a file. Open an issue on the repository and pick the form that
fits:

| Form | When |
|---|---|
| **New rule set** | A rule of procedure Lumilex has no rule set for |
| **Rule set correction** | A period, legal basis or deadline in an existing rule set is wrong |
| **Provision correction** | The text or history of an article, section or rule is wrong |
| **New code** | A code or statute the Library should carry |

The forms ask plain questions — what starts the clock; each deadline, its
number of days, whether calendar or working days, which deadline it runs
after, and the rule that says so; where the signed copy or official edition
is; who checked it, and when.

**The source must be the signed copy or an official edition.** A website's
HTML alone is not enough: the copies of the Revised Corporation Code online
carry dozens of typos and dropped lines against the signed law. Each form asks
you to confirm this.

Nothing you write is published until a maintainer has checked it against the
source you name, and your name is recorded in the file as a contributor and,
if you checked it, as its checker.

## For maintainers: from an issue to a file

No automation turns an issue into a commit. A person reads each one.

1. Draft the file from the issue's body:

   ```bash
   gh issue view 123 --json body -q .body > /tmp/issue.md
   npx tsx scripts/content-from-issue.ts /tmp/issue.md > data/rule-sets/<id>.json
   ```

   Anything the issue left unclear is written `TODO: …` (a check with no date
   or no kind of source reads `TODO`), and the check refuses any value that
   still says TODO. The draft never fills in a check for the person who made
   it.
2. Settle every `TODO` against the source the issue names. Add the
   contributor (`contributors`) and who checked it (`checkedBy`: name, date,
   `signed copy` or `official edition`). For a change to an existing set, bump
   `version`.
3. If the change adds, removes or renames a rule set or a code (or edits an
   `app` block), regenerate the Apps-page catalogue and the published schemas
   first: `npm run content:check -- --write`. The catalogue lists every rule
   set by id, so without this the check fails on a new set.
4. Check it, and see the chain it computes:

   ```bash
   npm run content:check
   npm run content:preview -- data/rule-sets/<id>.json --trigger 2026-12-01
   ```

5. Commit, and open a pull request that closes the issue.

Once merged, each instance's operator runs `npm run content:import -- <firm>`
for each firm. It is idempotent: what is unchanged is left alone, a firm's own
rule set of the same id is never touched, and nothing the files no longer
carry is deleted — it is listed instead.

## The files

Each file is checked by a strict schema (plain text only, every string
bounded) published at `public/schemas/`. Name it in `$schema` and an editor
checks it as you type.

### `data/rule-sets/<id>.json` (`lumilex.rule-set/1`)

```json
{
  "$schema": "../../public/schemas/rule-set.v1.json",
  "format": "lumilex.rule-set/1",
  "id": "litigation_adverse_judgment",
  "version": "1",
  "name": "Receipt of Adverse Judgment",
  "triggerEventLabel": "Date of receipt of judgment or final order",
  "applicableMatterTypes": ["Litigation"],
  "sources": [{ "instrument": "A.M. No. 19-10-20-SC", "title": "2019 Amendments to the 1997 Rules of Civil Procedure", "url": "https://…" }],
  "contributors": [{ "name": "…", "github": "…" }],
  "checkedBy": [{ "name": "…", "on": "2026-11-20", "against": "signed copy" }],
  "deadlines": [
    {
      "id": "notice_of_appeal",
      "label": "File Notice of Appeal",
      "legalBasis": "Rule 41, Sec. 3, 2019 Amended Rules",
      "daysFromTrigger": 15,
      "calendarType": "calendar",
      "entityType": "deliverable",
      "isReglementary": true,
      "notes": "15 calendar days from notice of judgment."
    }
  ]
}
```

What the check holds beyond the shape: the id matches the filename; deadline
ids are unique; `dependsOn` names a deadline listed earlier in the same set
(with a "did you mean" when it is close to one), and no deadlines run from
each other in a circle; a period is 1–3650 days; a hearing names its
`hearingType`; a reglementary deadline names its `legalBasis`; the set names
at least one source and one checker, and no check is dated after today; and no
value anywhere in the file still says `TODO`. The eleven sets moved from
Lumilex's old built-in list carry `"carriedOverFrom": "RULE_SETS constants"`
and an empty `checkedBy` until a lawyer checks them: no other set may say so,
and the marker goes when the first checker is added.

### `data/codes/<code>.json` (`lumilex.code/1`)

`scripts/parse-legal-code.ts` writes the provisions; the head of the file is
written by hand and kept by every re-parse. Its `meta` block — title, the
citation's short title, instrument, unit (`article` or `section`), edition and
source — and its `app` block (id, name and one line for the Apps page) are
what register the code: adding a code is adding its file, and no code changes.
A re-parse is checked word for word against the committed file before it is
imported. An earlier wording that is not known is `null`, and is never filled
from memory; the latest wording of every provision must be present.

### `data/rules-of-court/sections.json` (`lumilex.rules-of-court/1`)

The Rules of Civil and Criminal Procedure and the Rules on Evidence, as
`scripts/parse-rules-of-court.ts` extracts them from the Supreme Court's
publications: one entry per rule, one per section.
