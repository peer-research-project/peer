-- Reader notes (highlights, sticky notes, drafts), one row per note, against
-- the account that wrote them, so a signed-in reader finds them on every device.
-- Additive and idempotent: it creates one table and touches nothing else.
--
-- `revision` is the concurrency check. A device writes "revision 7 becomes 8"
-- (`update … where revision = 7`); when another device wrote first no row
-- matches, and the client merges the two before it tries again. So a write
-- never replaces words the writer has not seen.
--
-- `payload` null is a deleted note. The row stays, without its words, so a
-- device that was away learns of the delete instead of bringing the note back.

create table if not exists public.reader_notes (
  user_id    uuid not null references auth.users(id) on delete cascade,
  note_id    text not null check (char_length(note_id) between 1 and 1000),
  revision   bigint not null default 1 check (revision > 0),
  payload    jsonb check (payload is null or jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (user_id, note_id)
);

alter table public.reader_notes enable row level security;

-- No delete for the browser roles: a delete is a write of a null payload.
revoke all on public.reader_notes from public, anon, authenticated;
grant select, insert, update on public.reader_notes to authenticated;
grant select, insert, update, delete on public.reader_notes to service_role;

drop policy if exists "users read own notes"   on public.reader_notes;
drop policy if exists "users insert own notes" on public.reader_notes;
drop policy if exists "users update own notes" on public.reader_notes;

create policy "users read own notes"
  on public.reader_notes for select to authenticated using (auth.uid() = user_id);
create policy "users insert own notes"
  on public.reader_notes for insert to authenticated with check (auth.uid() = user_id);
create policy "users update own notes"
  on public.reader_notes for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
