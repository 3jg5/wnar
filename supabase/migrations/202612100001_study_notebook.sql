-- WNAR per-PDF notebook entries.
-- Apply after 202612090001_study_workspace.sql in Supabase SQL Editor.
create table if not exists public.study_notebook_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  study_file_id uuid not null references public.study_files(id) on delete cascade,
  page_number integer check (page_number is null or page_number >= 1),
  title text not null check (char_length(trim(title)) between 1 and 160),
  content text not null check (char_length(trim(content)) between 1 and 12000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists study_notebook_entries_owner_idx
  on public.study_notebook_entries (user_id, study_file_id, updated_at desc);
drop trigger if exists study_notebook_entries_updated_at on public.study_notebook_entries;
create trigger study_notebook_entries_updated_at
before update on public.study_notebook_entries
for each row execute function public.set_study_updated_at();
alter table public.study_notebook_entries enable row level security;
drop policy if exists "Students manage own notebook entries" on public.study_notebook_entries;
create policy "Students manage own notebook entries"
on public.study_notebook_entries
for all
to authenticated
using (user_id = auth.uid() and exists (select 1 from public.study_files f where f.id = study_file_id and f.user_id = auth.uid()))
with check (user_id = auth.uid() and exists (select 1 from public.study_files f where f.id = study_file_id and f.user_id = auth.uid()));
grant select, insert, update, delete on public.study_notebook_entries to authenticated;
