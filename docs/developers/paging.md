# Paging

Every list answers `{ "data": [...], "next_cursor": "…" | null }`.

- `limit`: 1 to 200, default 50. Anything else is `validation_failed`.
- `cursor`: the `next_cursor` of the page before. Opaque; don't build one. `null` means the last page.
- `updated_since`: an ISO 8601 date or time. Only records changed at or after it — use the time of your last full sync. The people list, the pull feed (`/events`) and an endpoint's delivery log don't take it.

```sh
cursor=''
while :; do
  page=$(curl -s -H "Authorization: Bearer $LUMILEX_KEY" "http://localhost:3000/api/v1/tasks?limit=200&cursor=$cursor")
  # … use .data …
  cursor=$(echo "$page" | jq -r '.next_cursor // empty')
  [ -z "$cursor" ] && break
done
```

Pages are keyset-paged on one unique key per list, so a record created while you walk never shifts or repeats the ones after it, and every page is a fixed cost however far in you are.

`/calendar-items` is the exception: it takes a `from` and `to` day (Manila), at most 31 days apart, and answers the whole window in one page. `/event-types` and `/webhook-endpoints` are one page too.
