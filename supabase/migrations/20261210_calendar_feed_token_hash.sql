-- ── Calendar feed tokens: a hash to look up, a sealed copy to show ─────
--
-- `calendar_feed_tokens.token` held the feed credential in plaintext, unlike
-- the API's tokens, which are stored as sha256. A copy of the table — a
-- backup, a log line, a stray SELECT — was a copy of every subscriber's
-- calendar. After this migration the table holds no usable token:
--
--   * `token_hash`: hex sha256 of the token, unique. The unauthenticated feed
--     route looks a request up by it and by nothing else.
--   * `token_sealed`: the token sealed under INTEGRATION_CREDS_KEY
--     (`sealSecretBag({ token })`, lib/firm/secrets.ts), so the person's own
--     Settings page can show their link again. The key is not in the
--     database, so this column cannot be filled here: the first time
--     `GET /api/me/calendar-feed` reads a row that still has `token`, it seals
--     it, writes `token_sealed` and nulls `token` in one update.
--
-- Every existing feed URL keeps working: the hash is computed from the stored
-- token exactly as lib/calendar/feed-token.ts computes it from the URL.
--
-- The hash is kept by a trigger, not by the backfill alone, because code from
-- before this migration still runs against it — the demo builds main against
-- the test instance — and writes `token` only. A plaintext insert gets its
-- hash and passes NOT NULL; a plaintext rotation moves the hash with it, so
-- the old URL stops resolving, and drops the sealed copy of the token it
-- replaced. The backfill runs through the same trigger, so the expression a
-- migrated row is hashed with is the one in this function and nowhere else.
--
-- `token` is dropped by a later migration, once every instance has run the
-- lazy fill. Until then a row holds the plaintext or the sealed copy, never
-- both.

alter table public.calendar_feed_tokens add column if not exists token_hash text;
alter table public.calendar_feed_tokens add column if not exists token_sealed text;

create or replace function public.calendar_feed_tokens_hash_token()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.token is not null then
    new.token_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(new.token, 'UTF8')), 'hex');
    -- A new plaintext supersedes the sealed copy of the token it replaced,
    -- unless the same statement wrote a sealed copy too (the CHECK refuses that).
    if tg_op = 'UPDATE' and new.token_sealed is not distinct from old.token_sealed then
      new.token_sealed := null;
    end if;
  end if;
  return new;
end
$$;

revoke execute on function public.calendar_feed_tokens_hash_token() from public, anon, authenticated, service_role;

drop trigger if exists calendar_feed_tokens_hash_token on public.calendar_feed_tokens;
create trigger calendar_feed_tokens_hash_token
  before insert or update of token on public.calendar_feed_tokens
  for each row execute function public.calendar_feed_tokens_hash_token();

update public.calendar_feed_tokens
   set token = token
 where token_hash is null
   and token is not null;

alter table public.calendar_feed_tokens alter column token drop not null;
alter table public.calendar_feed_tokens alter column token_hash set not null;

create unique index if not exists calendar_feed_tokens_token_hash_key
  on public.calendar_feed_tokens (token_hash);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'calendar_feed_tokens_token_hash_hex') then
    alter table public.calendar_feed_tokens
      add constraint calendar_feed_tokens_token_hash_hex check (token_hash ~ '^[0-9a-f]{64}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'calendar_feed_tokens_plaintext_or_sealed') then
    alter table public.calendar_feed_tokens
      add constraint calendar_feed_tokens_plaintext_or_sealed check (token is null or token_sealed is null);
  end if;
end
$$;

-- Deny-by-default already (RLS on, no policy); no API role holds a grant
-- either, as on the other credential tables.
revoke all on table public.calendar_feed_tokens from anon, authenticated;
