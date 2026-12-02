# Agents and suggestions

An **agent** is software of yours that notices something on its own — a court order on a docket, a date in a document — and wants the firm to act on it. In Lumilex an agent never acts. It files a **suggestion**: a task or a deadline chain on one matter, with your reasoning and evidence. A person in the firm accepts it, edits and accepts it, or dismisses it on the **Suggestions** page. Accepting creates the record **as that person**, with exactly what they could create themselves.

## Declaring agents

Agents belong to a [connected app](oauth.md). Declare them in the [manifest](manifest.md):

```json
"principal": "service",
"serviceRole": "admin",
"scopes": [
  { "scope": "matters:read", "why": "To know which matter an order belongs to." },
  { "scope": "proposals:write", "why": "To suggest the follow-ups an order calls for." }
],
"agents": [
  { "key": "docket-watcher", "name": "Docket watcher",
    "description": "Reads new court orders and suggests what follows.",
    "proposes": ["task", "deadline_chain"] }
]
```

The rules a manifest with agents is held to:

- **No write scope but `proposals:write`.** An app with agents may hold read scopes, `proposals:write` and `webhooks:manage`, and nothing else: no `tasks:write`, no `deliverables:write`. A manifest that asks for both is refused before a partner sees it. `proposals:write` is only for an app with agents.
- **It files as its own account**: `principal` is `service` or `both`. A person's own grant, and a panel's token, never file.
- **Each agent is part of what a partner approves.** The consent screen names each agent and the kinds it suggests, and an agent files only those kinds. A new agent, or a new kind for an existing one, is a widening: you keep what was approved until a partner approves the change. Dropping an agent or a kind is a narrowing and applies at once; renaming one or rewording its description changes nothing.

On install each agent is registered for the firm at **May suggest**. A partner or an office administrator (in a firm with no active partner, a lawyer) can pause it or switch it off on your app's page in Lumilex; removing the app switches them all off and lets every suggestion still waiting lapse.

## Filing a suggestion

`POST /api/v1/proposals` with an access token holding `proposals:write`:

```json
{
  "kind": "task",
  "agent": "docket-watcher",
  "matter_id": "matter-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  "payload": { "name": "File the reply to the comment", "due_date": "2026-12-15",
               "assignee_ids": ["person-8a2b4c6d-1e3f-4a5b-8c7d-9e0f1a2b3c4d"] },
  "reasoning": "The court's order of 1 December gives ten days to reply to the comment.",
  "confidence": 0.86,
  "evidence": [{ "label": "Order dated 1 December 2026", "url": "https://docket.example/orders/4821" }],
  "dedupe_key": "order-4821-reply",
  "expires_at": "2026-12-11T00:00:00+08:00"
}
```

| `kind` | `payload` | Accepting creates |
|---|---|---|
| `task` | `name`, optional `due_date` (YYYY-MM-DD) and `assignee_ids` — the fields of `POST /api/v1/tasks`, less the matter | a task on the matter |
| `deadline_chain` | `rule_set_id` (one of the firm's rule sets), `trigger_date`, optional `trigger_label` | the rule set's deadlines and hearings, counted from the trigger date |

The answer is `201` with the suggestion (see `fileProposal` in the [OpenAPI document](../../public/api/v1/openapi.json), served by every instance at `/api/v1/openapi.json`). What can go wrong:

| Status | `code` | Why |
|---|---|---|
| 403 | `agent_not_permitted` | Not an agent your approved manifest declares, a `kind` the approved manifest does not list for it, the firm paused it or switched it off, or the call is not from your app's own account |
| 404 | `not_found` | A matter your account cannot read — the same answer as one that does not exist, on purpose |
| 400 | `validation_failed` | The payload is not valid for its kind (a date must be a real calendar day: `2026-02-30` is refused), a rule set the firm does not have, an `expires_at` already past |
| 429 | `rate_limited` | The firm's daily ceiling per installation: 200 suggestions a day (the day in Manila) unless whoever runs its Lumilex set another, from 1 to 5000. No `Retry-After`: file again after midnight, Manila time ([rate limits](rate-limits.md#suggestions)) |
| 403 | `scope_missing` | The token lacks `proposals:write` |

**Send a `dedupe_key`.** It is your own name for what the suggestion is about. The same key again files nothing new and answers `200` with the first suggestion and `"deduplicated": true` — so a retry, or a second sighting of the same order, never puts the same thing in front of a lawyer twice. Without a key, the same deadline chain for the same matter and trigger date is still filed once by your app while it waits; another app's suggestion never stands in for yours.

Your account reads matters under its own access level, like any other call: an agent that should see every matter of the firm needs `serviceRole: "admin"`.

## What becomes of it

`GET /api/v1/proposals?status=pending|confirmed|dismissed` lists your app's own suggestions in the order they were filed, keyset-paged. Each says its `status`, whether a pending one has lapsed (`is_expired`), `dismiss_reason` (`already_handled`, `not_applicable`, `incorrect`) and, once accepted, what was `created`. `payload` is always the one you filed, even when the person edited it before accepting. It never says who decided.

To poll for decisions, pass `updated_since`: a suggestion's `updated_at` moves when it is decided or lapses, so `?updated_since=<your last poll>` returns only those.

Subscribe a [webhook](webhooks.md) endpoint and you are also sent **`proposal.decided`** when a person decides one of yours — a [directed event](events.md#directed-events), sent to your endpoints whatever events they asked for, and to no other app:

```json
{ "type": "proposal.decided", "actor": { "type": "human" },
  "data": { "object": "proposal", "id": "1842", "matter_id": "matter-…",
            "changed": { "status": { "from": "pending", "to": "confirmed" } } } }
```

## What the person sees

The Suggestions page groups suggestions by matter and shows, for each: **Suggested by an outside app**, your app's name and host, the agent's name, your reasoning and confidence, your evidence links (https only, opened with no referrer), and a preview of exactly what Accept would create. Everything you send is shown as text, attributed to you — never as markup.

A person may **accept** it, **edit and accept** it (the task's name and due date, or the chain's trigger date — never the matter), or **dismiss** it with a reason. Only people who can open the matter see it. Accepting acts as them: a lawyer who could not start a deadline chain on the matter's page cannot by accepting one, and gets the same refusal.

## Every filing is on the record

Each filing is a run of your agent in the firm's ledger and a row in its audit log, as the agent — never as a person. Each decision is in the audit log as the person who made it, naming your app and agent. A firm can see what every agent filed and what became of it.
