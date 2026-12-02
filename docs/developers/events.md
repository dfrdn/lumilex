# Events

Every event an app can be told about, by [webhook](webhooks.md) or through the pull feed (`GET /api/v1/events`). This table is the catalog in `lib/events/catalog.ts`; a test in the repository fails when the two disagree. `GET /api/v1/event-types` returns the same list for your app, with whether it may receive each.

An app receives an event only when a partner approved it for that event, it holds the event's scope, and it can read the record the event is about.

| Event | When | `data.object` | Scope | `data.changed` may name |
|---|---|---|---|---|
| `matter.created` | A matter was opened | `matter` | `matters:read` | — |
| `matter.status_changed` | A matter’s status changed | `matter` | `matters:read` | `status` |
| `client.created` | A client was added | `client` | `clients:read` | — |
| `deliverable.created` | A deliverable was started | `deliverable` | `deliverables:read` | — |
| `deliverable.status_changed` | A deliverable moved to another status | `deliverable` | `deliverables:read` | `status` |
| `deliverable.assigned` | Who a deliverable is with changed | `deliverable` | `deliverables:read` | `currently_with_ids` |
| `deliverable.filed` | A deliverable was filed, sent out or acknowledged | `deliverable` | `deliverables:read` | `status` |
| `task.created` | A task was created | `task` | `tasks:read` | — |
| `task.assigned` | Who a task is assigned to changed | `task` | `tasks:read` | `assignee_ids` |
| `task.completed` | A task was marked done | `task` | `tasks:read` | `status` |
| `hearing.scheduled` | A hearing was set | `hearing` | `calendar:read` | — |
| `hearing.rescheduled` | A hearing’s date or time changed | `hearing` | `calendar:read` | `date` |
| `hearing.cancelled` | A hearing was cancelled | `hearing` | `calendar:read` | `status` |
| `meeting.scheduled` | A meeting was set | `meeting` | `calendar:read` | — |
| `time_entry.created` | Time was recorded | `time_entry` | `time:read` | — |
| `invoice.sent` | An invoice was sent | `invoice` | `invoices:read` | `status` |
| `payment.recorded` | A payment was recorded against an invoice | `payment` | `invoices:read` | — |
| `file.uploaded` | A file was added | `file` | `files:read` | — |
| `subject.status_changed` | A company’s or mark’s stored status changed | `subject` | `subjects:read` | `lifecycle_status`, `phase`, `health` |

`ping` is what the test button and `POST /api/v1/webhook-endpoints/{id}/test` send; it cannot be subscribed to.

## Lifecycle events

Three events are about your app itself. They go only to your installation's endpoints that are switched on, whatever events those endpoints asked for, and to no other app; they are never in the pull feed. `data.object` is `installation` and `data.id` its id.

| Event | When |
|---|---|
| `app.reconsent_required` | Your manifest now asks for more than a partner approved. You keep the old grant until a partner approves the change; a call needing a new scope is `scope_not_granted` with the `consent_url`. |
| `app.uninstalled` | The firm removed your app. Sent once, as its access is stopped, and not retried: your tokens no longer work by the time it arrives. |
| `app.suspended` | A catalog the instance trusts revoked the version your app runs, and the instance suspended it. Sent once, not retried. Every token gets 403 `app_suspended` from then on, until the firm removes the app; publish a fixed version and ask the catalog to list it. |

## Directed events

One event answers something your app did. Like a lifecycle event it goes only to your installation's endpoints that are switched on, whatever events those endpoints asked for, and to no other app; it is never in the pull feed and cannot be subscribed to.

| Event | When | `data.object` | `data.changed` may name |
|---|---|---|---|
| `proposal.decided` | A person accepted or dismissed a suggestion one of your [agents](agents.md) filed | `proposal` | `status` |

`data.id` is the suggestion's id, `data.matter_id` its matter, and `changed.status` goes from `pending` to `confirmed` or `dismissed`. The actor is `human`, and nothing says which person decided. To see what accepting created, or why it was dismissed, read the suggestion with `GET /api/v1/proposals`.

## The payload

```json
{
  "id": "evt_…",
  "type": "task.completed",
  "version": 1,
  "occurred_at": "2026-12-01T02:15:00.000Z",
  "installation": { "id": "…" },
  "actor": { "type": "human" },
  "data": {
    "object": "task",
    "id": "task-…",
    "matter_id": "matter-…",
    "changed": { "status": { "from": "In progress", "to": "Done" } }
  }
}
```

- `data.changed` names the fields that changed. A status carries `from` and `to`; any other field carries `{}` — it changed, and nothing more is said.
- `data.parent` names the record this one belongs to, where there is one: a `payment.recorded` event's invoice (`{ "object": "invoice", "id": "3107" }`).
- `actor.type` is `human`, `app`, `agent` or `system`. It never names the person.
- Nothing else is in an event: no names, notes, amounts or text. Read the record through the API for the rest.
- `version` is 1. A change that removes or renames a field is a new version, announced first.
